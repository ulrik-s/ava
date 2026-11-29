/**
 * Vilken kostnadsräkning slutregleringen gäller (#2297): förhandsvisningen
 * `billingRun.coverageSplit` och bokningen `billingRun.settleCoverage` väljer
 * med samma funktion, så att de räknar på exakt samma körning (#950).
 * Domsbeloppet (`resolveAwardedOre`) flyttades hit ur
 * `routers/billingRun/settlement.ts` oförändrat (#2176, routertaket).
 */

import { TRPCError } from "@trpc/server";
import { krCanCreateInvoice } from "@/lib/shared/billing/billing-todo";
import { isActiveKr } from "@/lib/shared/billing/kostnadsrakning-flow";
import type { BillingRunId } from "@/lib/shared/schemas/ids";
import type { BillingRunListRow } from "../repositories/billing-run-repository";

/** Beskedet när den valda körningen inte är en väntande kostnadsräkning i ärendet. */
export const KR_NOT_WAITING_MESSAGE = "Kostnadsräkningen väntar inte på slutreglering i det här ärendet.";

/** Beskedet när ingen körning valts och flera kostnadsräkningar väntar. */
export const SEVERAL_KR_WAITING_MESSAGE =
  "Flera kostnadsräkningar väntar på beslut. Använd Skapa faktura på kostnadsräkningens kort.";

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message });
}

/** Den valda körningen, om den finns bland ärendets körningar och väntar. */
function chosenKr(runs: readonly BillingRunListRow[], billingRunId: BillingRunId): BillingRunListRow {
  const run = runs.find((r) => r.id === billingRunId);
  if (!run || !isActiveKr(run)) throw badRequest(KR_NOT_WAITING_MESSAGE);
  return run;
}

/**
 * Kostnadsräkningen som slutregleras. `runs` är ärendets körningar i byrån
 * (`listForOrg(orgId, matterId)`).
 *   - Med `billingRunId`: den körningen, som ska vara en väntande kostnadsräkning.
 *   - Utan: ingen väntande → `undefined` (det ofrysta arbetet används), en
 *     väntande → den, flera → `BAD_REQUEST`. Servern gissar aldrig.
 */
export function settlementKrRun(
  runs: readonly BillingRunListRow[], billingRunId: BillingRunId | undefined,
): BillingRunListRow | undefined {
  if (billingRunId) return chosenKr(runs, billingRunId);
  const waiting = runs.filter(isActiveKr);
  if (waiting.length > 1) throw badRequest(SEVERAL_KR_WAITING_MESSAGE);
  return waiting[0];
}

/** Domsbeloppet för slutregleringen (#828): finns en kostnadsräkning måste den
 *  vara BESLUTAD (beslutet registrerat) och beloppet läses därifrån; annars
 *  (rättsskydd, ingen KR) används det inmatade beloppet. */
export function resolveAwardedOre(krRun: BillingRunListRow | undefined, inputAwardedOre: number | undefined): number | null {
  if (!krRun) return inputAwardedOre ?? null;
  if (!krCanCreateInvoice(krRun)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Registrera domstolens beslut innan du skapar fakturan." });
  }
  return krRun.awardedOre ?? null;
}
