/**
 * `errorLog` (#2341, ADR 0043) — log-API:t över felloggen. Administratörer,
 * Claude (MCP) och AVA:s kommandoverktyg läser byråns fel (`list`, `summary`);
 * klienterna rapporterar sina egna (`report`), med ett tak per användare.
 *
 * Porten (`ctx.errorLog`) finns bara i server-first. Utan den (demo,
 * webbläsarens egen router) svarar varje procedur NOT_IMPLEMENTED, som
 * synkuppföljningen. `errorLog` är serverdata och köas aldrig (ADR 0037).
 */

import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ERROR_LOG_SOURCES, ERROR_REPORT_LEVELS, errorReportSchema } from "@/lib/shared/observability/error-report";
import { createHourlyLimit } from "../hourly-limit";
import { acceptReport, listErrors, summarizeDay, yesterday } from "../observability/error-log-service";
import type { ErrorLogStore } from "../observability/error-log-store";
import { adminProcedure, orgProcedure, router } from "../trpc";

const limit = createHourlyLimit();

/** Nollställ rapporttaket (tester). */
export function resetErrorReportLimit(): void {
  limit.reset();
}

function requireErrorLog(store: ErrorLogStore | undefined): ErrorLogStore {
  if (!store) {
    throw new TRPCError({ code: "NOT_IMPLEMENTED", message: "Felloggen är inte tillgänglig i denna backend." });
  }
  return store;
}

export const errorLogRouter = router({
  /** Byråns fel i en period (svenska dagar, båda med), nyast först — bara för admin. */
  list: adminProcedure
    .input(z.object({
      from: z.iso.date(),
      to: z.iso.date(),
      event: z.string().max(64).optional(),
      code: z.string().max(64).optional(),
      level: z.enum(ERROR_REPORT_LEVELS).optional(),
      source: z.enum(ERROR_LOG_SOURCES).optional(),
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(100).default(50),
    }))
    .query(({ ctx, input }) => listErrors(requireErrorLog(ctx.errorLog), ctx.orgId, input)),

  /** Ett dygns fel grupperade (standard: i går, svensk tid) och nattens text — bara för admin. */
  summary: adminProcedure
    .input(z.object({ day: z.iso.date().optional() }).optional())
    .query(({ ctx, input }) => summarizeDay(requireErrorLog(ctx.errorLog), ctx.orgId, input?.day ?? yesterday(new Date()))),

  /** Klientens egna fel (webbläsaren, AVA Helper, Outlook-tillägget). Högst 60 per användare och timme. */
  report: orgProcedure
    .input(errorReportSchema)
    .mutation(({ ctx, input }) => acceptReport(
      requireErrorLog(ctx.errorLog), limit, { organizationId: ctx.orgId, userId: ctx.user.id }, input.entries, new Date(),
    )),
});
