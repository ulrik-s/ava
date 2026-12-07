/**
 * "Fel på fakturan?" (#2260) — serversidan av regeln i
 * `@/lib/shared/billing/invoice-redo`: makulera ett obokfört utkast, eller
 * kreditera och göra om en utställd faktura. Båda vägarna släpper fakturans
 * poster i samma transaktion (`releaseInvoicePosts`), så att tidsposterna och
 * utläggen kommer tillbaka under Fakturera och kan faktureras igen.
 *
 * Fakturan raderas aldrig och numret återanvänds aldrig: den makulerade finns
 * kvar som CANCELLED, den krediterade får en kreditnota som hänvisar till den.
 *
 * En faktura ur en kostnadsräkning (#2359) görs om på samma sätt, men beslutet
 * står inte fast: kostnadsräkningen går tillbaka till Beslutad, så att beslutet
 * kan rättas och fakturan skapas igen ur det.
 */

import { TRPCError } from "@trpc/server";
import { creditForRedoNote, invoiceVoidedNote } from "@/lib/shared/billing/billing-notes";
import { redoFactsOf, redoOption, type RedoFacts, type RedoOption } from "@/lib/shared/billing/invoice-redo";
import { assertInvoiceTransition } from "@/lib/shared/billing/invoice-state-machine";
import { applyKrAction, krStateOf } from "@/lib/shared/billing/kostnadsrakning-flow";
import { ledgerRefOf } from "@/lib/shared/ledger-ref";
import type { BillingRun, Invoice } from "@/lib/shared/schemas/billing";
import type { InvoiceId, OrganizationId } from "@/lib/shared/schemas/ids";
import type { InvoiceFull } from "../repositories/invoice-repository";
import type { Repositories } from "../repositories/repositories";
import { creditInvoice, type CreditInput, type CreditResult } from "./credit-invoice";
import { gatherInvoiceLedger } from "./invoice-ledger";
import { logMatterNote, type NoteCtx } from "./matter-note";

/** Det tjänsten behöver ur anropet: byrån, användaren (anteckningen) och det köade anropet. */
export type RedoCtx = NoteCtx & { orgId: OrganizationId };

/** Körningar som skapade fakturan och släpps med den: acontots och slutfakturans egna. */
function isReleasableRun(run: BillingRun): boolean {
  return (run.type === "ACCONTO" || run.type === "FINAL") && run.status !== "VOIDED";
}

/** Kostnadsräkningar som fakturan skapades ur (#2359); de går tillbaka till Beslutad. */
function isKostnadsrakningRun(run: BillingRun): boolean {
  return run.type === "KOSTNADSRAKNING" && run.status !== "VOIDED";
}

/**
 * Kostnadsräkningen går tillbaka till Beslutad (#2359, `GOR_OM_FAKTURA`): utan
 * faktura, väntande på en ny, och med yrkandet som belopp som före fakturan.
 * Beslutet (dömt belopp, prutning, slutgiltigt) står kvar och kan rättas.
 */
export async function returnKostnadsrakning(repos: Repositories, run: BillingRun): Promise<void> {
  const next = applyKrAction(krStateOf(run), "GOR_OM_FAKTURA");
  await repos.billingRuns.update(run.id, {
    kostnadsrakningStatus: next.status, beslutSlutgiltigt: next.slutgiltigt,
    status: "PENDING_VERDICT", invoiceId: null, amountOre: run.workValueOreAtRun,
  });
}

/** Prutningen enligt dom på fakturan mjukraderas, så att nästa faktura inte får två (#2359). */
async function removePrutning(repos: Repositories, invoiceId: InvoiceId): Promise<void> {
  const prutningar = (await repos.expenses.listByInvoice(invoiceId)).filter((e) => e.kind === "PRUTNING");
  for (const e of prutningar) await repos.expenses.softDelete(e.id);
}

/**
 * Släpp allt fakturan låste (#2260), inne i anroparens transaktion:
 *   - körningen som skapade fakturan annulleras (VOIDED). Ärendets fas räknas
 *     då om (en slutfaktura till försäkringen slutreglerar inte längre), ett
 *     aconto räknas inte längre som tidigare aconto, och slutfakturans
 *     avdragna aconton (`deductedBillingRunIds`) erbjuds igen,
 *   - en kostnadsräkning annulleras inte (#2359): den går tillbaka till
 *     Beslutad, fakturans prutning tas bort och posterna förblir frysta till den,
 *   - tidsposter och utlägg: kopplingen till fakturan (`invoiceId`) och
 *     frysningen som en annullerad körning satte (`frozenAt`, `frozenByBillingRunId`).
 */
export async function releaseInvoicePosts(repos: Repositories, invoiceId: InvoiceId): Promise<void> {
  const all = await repos.billingRuns.listByInvoice(invoiceId);
  const runs = all.filter(isReleasableRun);
  const krRuns = all.filter(isKostnadsrakningRun);
  for (const run of runs) await repos.billingRuns.update(run.id, { status: "VOIDED" });
  for (const run of krRuns) await returnKostnadsrakning(repos, run);
  if (krRuns.length > 0) await removePrutning(repos, invoiceId);
  const release = { invoiceId, billingRunIds: runs.map((r) => r.id) };
  await repos.timeEntries.releaseInvoice(release);
  await repos.expenses.releaseInvoice(release);
}

/**
 * Regelns fakta för fakturan, med serverns egna avräkning och verifikat.
 * Fakturans ursprung (t.ex. en kostnadsräkning) läses ur `getByIdFull`
 * (`billingRuns`) av `redoFactsOf`, precis som i dialogen (#2357).
 */
export async function redoFactsFor(repos: Repositories, orgId: OrganizationId, invoiceId: InvoiceId): Promise<{ inv: InvoiceFull; facts: RedoFacts }> {
  const inv = await repos.invoices.getByIdFull(invoiceId, orgId);
  if (!inv) throw new TRPCError({ code: "NOT_FOUND" });
  const { paid, writtenOff } = await gatherInvoiceLedger(repos, orgId, inv);
  return { inv, facts: redoFactsOf(inv, { ledgerRef: ledgerRefOf(inv), paidOre: paid, writtenOffOre: writtenOff }) };
}

/** Regelns svar för en faktura som görs om ensam. */
async function redoOptionFor(repos: Repositories, orgId: OrganizationId, invoiceId: InvoiceId): Promise<{ inv: Invoice; option: RedoOption }> {
  const { inv, facts } = await redoFactsFor(repos, orgId, invoiceId);
  return { inv, option: redoOption(facts) };
}

/** Kasta regelns skäl, eller skälet att fakturan ska gå den andra vägen. */
function assertOption(option: RedoOption, wanted: "void" | "credit"): void {
  if (option.kind === wanted) return;
  const message = option.kind === "blocked" ? option.reason
    : wanted === "void"
      ? "Fakturan är skickad eller bokförd och kan inte makuleras. Den krediteras och görs om."
      : "Fakturan är ett obokfört utkast. Den makuleras i stället för att krediteras.";
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

/**
 * Makulera ett obokfört utkast (#2260): status CANCELLED, numret kvar, posterna
 * och körningen släpps och ärendet får anteckningen "Faktura … makulerad".
 * Inget bokförs: en annullerad faktura är inte utställd (`isIssued`).
 */
export async function voidDraftInvoice(repos: Repositories, ctx: RedoCtx, invoiceId: InvoiceId): Promise<Invoice> {
  const { inv, option } = await redoOptionFor(repos, ctx.orgId, invoiceId);
  assertOption(option, "void");
  return voidAndRelease(repos, ctx, inv);
}

/**
 * Makulera fakturan och släpp dess poster, med anteckningen. Regeln är redan
 * prövad av anroparen (en ensam faktura här, slutregleringens par i #2360).
 */
export async function voidAndRelease(repos: Repositories, ctx: RedoCtx, inv: Invoice): Promise<Invoice> {
  assertInvoiceTransition(inv.status, "CANCELLED");
  await releaseInvoicePosts(repos, inv.id);
  const updated = await repos.invoices.update(inv.id, { status: "CANCELLED" });
  await logMatterNote(repos, ctx, inv.matterId, invoiceVoidedNote(inv.invoiceNumber));
  return updated;
}

/**
 * Kreditera och gör om (#2260): full kreditnota som hänvisar till originalet
 * (som `createCredit`), originalet CANCELLED, och originalets poster släpps i
 * samma transaktion så att den nya fakturan kan skapas direkt.
 */
export async function creditAndRedoInvoice(repos: Repositories, ctx: RedoCtx, input: CreditInput): Promise<CreditResult> {
  const { option } = await redoOptionFor(repos, ctx.orgId, input.invoiceId);
  assertOption(option, "credit");
  return creditAndRelease(repos, ctx, input);
}

/**
 * Kreditera fakturan och släpp dess poster, med anteckningen. Regeln är redan
 * prövad av anroparen (en ensam faktura här, slutregleringens par i #2360).
 */
export async function creditAndRelease(repos: Repositories, ctx: RedoCtx, input: CreditInput): Promise<CreditResult> {
  const result = await creditInvoice(repos, ctx, input);
  await releaseInvoicePosts(repos, result.original.id);
  await logMatterNote(repos, ctx, result.original.matterId,
    creditForRedoNote(result.credit.invoiceNumber, result.credit.amount, result.original.invoiceNumber));
  return result;
}
