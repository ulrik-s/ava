/**
 * Gör om slutregleringen (#2360) i billingRun-routern: frågan som dialogen
 * Fel på fakturan? läser parets väg ur, och omgörningen. Logiken bor i
 * tjänsten `billing/redo-settlement`, så att routern håller sig under taket.
 *
 * Exporteras som ett objekt av procedurer som kompositionen i `billingRun.ts`
 * spreadar in (samma form som `settlementProcedures`).
 */
import { z } from "zod";
import type { RedoOption } from "@/lib/shared/billing/invoice-redo";
import { invoiceIdSchema } from "@/lib/shared/schemas/ids";
import { redoSettlement, settlementRedoOptionFor } from "../../billing/redo-settlement";
import { orgProcedure } from "../../trpc";

export const settlementRedoProcedures = {
  /**
   * Slutregleringens par för fakturan (#2360): regelns svar för båda
   * fakturorna, eller `null` när fakturan inte hör till en kopplad slutreglering.
   */
  settlementRedoOption: orgProcedure
    .input(z.object({ invoiceId: invoiceIdSchema }))
    .query(async ({ ctx, input }): Promise<RedoOption | null> =>
      (await settlementRedoOptionFor(ctx.repos, ctx.orgId, input.invoiceId))?.option ?? null),

  /**
   * Gör om slutregleringen (#2360): båda fakturorna makuleras eller krediteras,
   * körningarna annulleras, byråns prutningspost tas bort och kostnadsräkningen
   * går tillbaka till Beslutad. Allt i en transaktion.
   */
  redoSettlement: orgProcedure
    .input(z.object({ invoiceId: invoiceIdSchema, notes: z.string().optional() }))
    .mutation(({ ctx, input }) => ctx.repos.transaction((repos) => redoSettlement(repos, ctx, input))),
};
