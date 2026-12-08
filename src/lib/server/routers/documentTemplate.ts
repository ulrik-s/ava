import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { omitUndefined } from "@/lib/shared/omit-undefined";
import { documentEngineKeySchema, type DocumentEngineKey } from "@/lib/shared/schemas/enums";
import {
  asId,
  documentTemplateIdSchema,
  userIdSchema,
} from "@/lib/shared/schemas/ids";
import type { DocumentTemplate } from "@/lib/shared/schemas/misc";
import { assertSetupFieldsAllowed, onBehalfOf } from "../auth/setup-fields";
import type { DocumentTemplateRepository } from "../repositories/document-template-repository";
import { router, adminProcedure, protectedProcedure } from "../trpc";

/** Sorten och standardversionen anges båda eller ingen av dem (#2312). */
const engineFieldsPaired = (i: { engineKey?: unknown; basedOnVersion?: unknown }): boolean =>
  (i.engineKey === undefined) === (i.basedOnVersion === undefined);

/** En mall går bara till layoutspråket, aldrig tillbaka till HTML (#2407). */
const layoutMarkupSchema = z.literal("LAYOUT").optional();

/** En byrå har högst en mall per sort (#2312): en andra ger `CONFLICT`. */
async function assertEngineKeyFree(
  repo: DocumentTemplateRepository, organizationId: string, key: DocumentEngineKey | undefined,
): Promise<void> {
  if (!key) return;
  const existing = await repo.getByEngineKeyInOrg(key, asId<"OrganizationId">(organizationId));
  if (existing) throw new TRPCError({ code: "CONFLICT", message: "Byrån har redan en mall för det här dokumentet." });
}

export const documentTemplateRouter = router({
  // Migrerad till repository-sömmen (ADR 0020).
  list: protectedProcedure.query(({ ctx }) =>
    ctx.repos.documentTemplates.listForOrg(ctx.user.organizationId),
  ),

  getById: protectedProcedure
    .input(z.object({ id: documentTemplateIdSchema }))
    .query(async ({ ctx, input }) => {
      const template = await ctx.repos.documentTemplates.getByIdInOrg(input.id, ctx.user.organizationId);
      if (!template) throw new TRPCError({ code: "NOT_FOUND" });
      return template;
    }),

  /** Byråns mall för ett motordokument, eller `null` (då gäller standardmallen). */
  forEngineKey: protectedProcedure
    .input(z.object({ key: documentEngineKeySchema }))
    .query(({ ctx, input }) =>
      ctx.repos.documentTemplates.getByEngineKeyInOrg(input.key, asId<"OrganizationId">(ctx.user.organizationId)),
    ),

  create: adminProcedure
    .input(
      z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        category: z.string().optional(),
        content: z.string().min(1),
        // Motordokumentets mall (#2312): sorten och standardversionen kopian utgick från.
        engineKey: documentEngineKeySchema.optional(),
        basedOnVersion: z.number().int().positive().optional(),
        // Mallens språk (#2407): ett ärendedokument i layoutspråket, utan sort.
        markup: layoutMarkupSchema,
        // Valfria setup-fält (demo-generator/fixtures, ADR 0003).
        id: documentTemplateIdSchema.optional(),
        createdById: userIdSchema.optional(),
        createdAt: z.string().optional(),
      }).refine(engineFieldsPaired, { message: "engineKey och basedOnVersion anges båda eller ingen av dem" })
    )
    .mutation(async ({ ctx, input }) => {
      // Mallarna blir byråns dokument — bara admin förvaltar dem (#1370).
      // Mallen köas (#1344): skapare och skapad-datum i någon annans namn är
      // setup-fält — aldrig i kön, och direkt bara för ADMIN (#1345).
      assertSetupFieldsAllowed(ctx, { createdById: onBehalfOf(ctx, input.createdById), createdAt: input.createdAt });
      await assertEngineKeyFree(ctx.repos.documentTemplates, ctx.user.organizationId, input.engineKey);
      return ctx.repos.documentTemplates.create({
        ...omitUndefined({
          id: input.id, // undefined → store genererar
          name: input.name,
          description: input.description,
          category: input.category,
          content: input.content,
          engineKey: input.engineKey,
          basedOnVersion: input.basedOnVersion,
          markup: input.markup,
          organizationId: asId<"OrganizationId">(ctx.user.organizationId),
          createdById: input.createdById ?? asId<"UserId">(ctx.user.id),
        }),
        ...(input.createdAt ? { createdAt: new Date(input.createdAt) } : {}),
      } satisfies Partial<DocumentTemplate>);
    }),

  update: adminProcedure
    .input(
      z.object({
        id: documentTemplateIdSchema,
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        category: z.string().optional(),
        content: z.string().min(1).optional(),
        markup: layoutMarkupSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.repos.documentTemplates.getByIdInOrg(input.id, ctx.user.organizationId);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND" });
      const { id, name, description, category, content, markup } = input;
      return ctx.repos.documentTemplates.update(id, omitUndefined({ name, description, category, content, markup }) satisfies Partial<DocumentTemplate>);
    }),

  delete: adminProcedure
    .input(z.object({ id: documentTemplateIdSchema }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.repos.documentTemplates.getByIdInOrg(input.id, ctx.user.organizationId);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND" });
      await ctx.repos.documentTemplates.hardDelete(input.id);
    }),
});
