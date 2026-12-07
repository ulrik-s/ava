/**
 * "Fel på fakturan?" → Gör om slutregleringen (#2360). Betalarens och
 * klientens faktura ur samma kostnadsräkning (`krBillingRunId`, #2358) görs om
 * tillsammans, i anroparens transaktion:
 *   1. paret är de levande körningarna med samma `krBillingRunId`,
 *   2. varje faktura makuleras eller krediteras enligt sin egen regel
 *      (`settlementRedoOption`); båda blir CANCELLED,
 *   3. `releaseInvoicePosts` annullerar FINAL-körningarna. Posterna förblir
 *      låsta till kostnadsräkningen; bara kopplingen till fakturorna tas bort,
 *   4. byråns prutningspost (PRUTNING, ej debiterbar, fryst till
 *      kostnadsräkningen) mjukraderas,
 *   5. kostnadsräkningen går tillbaka till Beslutad (`GOR_OM_FAKTURA`, #2359).
 * Blockeras en faktura händer ingenting: regeln prövas innan något skrivs.
 *
 * Avdragsraderna raderas inte (de är den gamla klientfakturans
 * specifikation). Acontona erbjuds igen eftersom ett avdrag på en annullerad
 * slutfaktura inte gäller (`isLiveDeduction`, `listDeductibleAccontos`).
 */

import { TRPCError } from "@trpc/server";
import {
  settlementKrIdOf, settlementRedoOption,
  type SettlementPartFacts, type SettlementRedoOption, type SettlementRedoPart,
} from "@/lib/shared/billing/invoice-redo";
import type { Invoice } from "@/lib/shared/schemas/billing";
import { asId, type BillingRunId, type InvoiceId, type MatterId, type OrganizationId } from "@/lib/shared/schemas/ids";
import { newRowId } from "../queued-call";
import type { Repositories } from "../repositories/repositories";
import {
  creditAndRelease, redoFactsFor, returnKostnadsrakning, voidAndRelease, type RedoCtx,
} from "./redo-invoice";

/** Slutregleringens par för fakturan: kostnadsräkningen och fakturornas id. */
interface SettlementPair {
  krRunId: BillingRunId;
  invoiceIds: InvoiceId[];
}

/** Fakturorna som de levande slutregleringskörningarna ur kostnadsräkningen pekar på. */
async function pairInvoiceIds(
  repos: Repositories, orgId: OrganizationId, matterId: MatterId, krRunId: string,
): Promise<InvoiceId[]> {
  const runs = await repos.billingRuns.listForOrg(orgId, matterId);
  const ids = runs
    .filter((r) => r.type === "FINAL" && r.status !== "VOIDED" && r.krBillingRunId === krRunId)
    .flatMap((r) => (r.invoiceId ? [r.invoiceId] : []));
  return [...new Set(ids)];
}

/** Paret för fakturan, eller `null` när fakturan inte är en kopplad slutreglering. */
async function settlementPairOf(repos: Repositories, orgId: OrganizationId, invoiceId: InvoiceId): Promise<SettlementPair | null> {
  const inv = await repos.invoices.getByIdFull(invoiceId, orgId);
  if (!inv) throw new TRPCError({ code: "NOT_FOUND" });
  const krRunId = settlementKrIdOf(inv);
  if (krRunId === null) return null;
  const invoiceIds = await pairInvoiceIds(repos, orgId, inv.matterId, krRunId);
  return { krRunId: asId<"BillingRunId">(krRunId), invoiceIds };
}

/** Regelns fakta för var och en av parets fakturor. */
async function partFacts(repos: Repositories, orgId: OrganizationId, ids: readonly InvoiceId[]): Promise<SettlementPartFacts[]> {
  const parts: SettlementPartFacts[] = [];
  for (const id of ids) {
    const { inv, facts } = await redoFactsFor(repos, orgId, id);
    parts.push({ invoiceId: inv.id, invoiceNumber: inv.invoiceNumber ?? "(utan nummer)", facts });
  }
  return parts;
}

/**
 * Regelns svar för slutregleringens par (#2360), samma som dialogen visar.
 * `null` när fakturan inte hör till en kopplad slutreglering: då gäller
 * regeln för en ensam faktura (`redoOption`).
 */
export async function settlementRedoOptionFor(
  repos: Repositories, orgId: OrganizationId, invoiceId: InvoiceId,
): Promise<{ pair: SettlementPair; option: SettlementRedoOption } | null> {
  const pair = await settlementPairOf(repos, orgId, invoiceId);
  if (pair === null) return null;
  return { pair, option: settlementRedoOption(await partFacts(repos, orgId, pair.invoiceIds), invoiceId) };
}

/** Indata: fakturan i paret som dialogen öppnades från, och anledningen på kreditfakturorna. */
export interface RedoSettlementInput {
  invoiceId: InvoiceId;
  notes?: string | undefined;
}

/** Fakturorna som makulerades och kreditnotorna som skapades. */
export interface RedoSettlementResult {
  voided: Invoice[];
  credits: Invoice[];
}

/** Makulera en del (`voidAndRelease`). */
async function voidPart(repos: Repositories, ctx: RedoCtx, invoiceId: InvoiceId): Promise<Invoice> {
  return voidAndRelease(repos, ctx, (await redoFactsFor(repos, ctx.orgId, invoiceId)).inv);
}

/** Kreditera en del (`creditAndRelease`), med kreditnotans id ur anropet. */
async function creditPart(repos: Repositories, ctx: RedoCtx, invoiceId: InvoiceId, notes: string | undefined): Promise<Invoice> {
  const id = asId<"InvoiceId">(newRowId(ctx, `settlementCredit:${invoiceId}`));
  return (await creditAndRelease(repos, ctx, { id, invoiceId, notes })).credit;
}

/** Byråns prutningspost, fryst till kostnadsräkningen vid slutregleringen (#2358), mjukraderas. */
async function removeFirmLoss(repos: Repositories, krRunId: BillingRunId): Promise<void> {
  const posts = await repos.expenses.listByBillingRun(krRunId);
  for (const e of posts.filter((p) => p.kind === "PRUTNING" && !p.billable)) await repos.expenses.softDelete(e.id);
}

/** Paret och dess delar, eller beskedet varför det inte kan göras om. */
function assertSettlement(
  found: { pair: SettlementPair; option: SettlementRedoOption } | null,
): { pair: SettlementPair; parts: SettlementRedoPart[] } {
  if (found === null) throw badRequest("Fakturan hör inte till en slutreglering som kan göras om här.");
  const { option } = found;
  if (option.kind === "blocked") throw badRequest(option.reason);
  return { pair: found.pair, parts: option.parts };
}

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message });
}

/**
 * Gör om slutregleringen (#2360) inne i anroparens transaktion. Regeln prövas
 * för båda fakturorna först; blockeras en händer ingenting.
 */
export async function redoSettlement(repos: Repositories, ctx: RedoCtx, input: RedoSettlementInput): Promise<RedoSettlementResult> {
  const { pair, parts } = assertSettlement(await settlementRedoOptionFor(repos, ctx.orgId, input.invoiceId));
  const result: RedoSettlementResult = { voided: [], credits: [] };
  for (const part of parts) {
    if (part.way === "void") result.voided.push(await voidPart(repos, ctx, part.invoiceId));
    else result.credits.push(await creditPart(repos, ctx, part.invoiceId, input.notes));
  }
  await returnSettlementKr(repos, ctx.orgId, pair.krRunId);
  return result;
}

/** Kostnadsräkningen tillbaka till Beslutad och byråns prutningspost bort. */
async function returnSettlementKr(repos: Repositories, orgId: OrganizationId, krRunId: BillingRunId): Promise<void> {
  const kr = await repos.billingRuns.getByIdInOrg(krRunId, orgId);
  if (!kr) throw new TRPCError({ code: "NOT_FOUND", message: "Kostnadsräkningen finns inte." });
  await removeFirmLoss(repos, krRunId);
  await returnKostnadsrakning(repos, kr);
}
