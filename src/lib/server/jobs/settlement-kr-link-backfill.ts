/**
 * Uppstartsfyllning (#2358): äldre slutregleringar av en kostnadsräkning i
 * rättshjälp kopplas till kostnadsräkningen.
 *
 * Migration 0066 lade bara till `billing_runs.kr_billing_run_id`. Framöver
 * skriver `settleCoverage` kopplingen själv; här kopplas de slutregleringar som
 * gjordes före den. För varje FAKTURERAD kostnadsräkning i rättshjälp utan
 * egen faktura (`invoiceId`) och utan någon körning som redan pekar på den:
 *   - betalarens körning: FINAL-körningen vars faktura bär poster frysta till
 *     kostnadsräkningen (`linkSettlementInvoices` lägger arbetet på den),
 *   - klientens körning: FINAL/KLIENT-körningen i samma ärende med samma
 *     `periodTo` (`settleCoverage` skriver båda med samma `callTime`),
 *   - byråns prutningspost: det ofrysta, icke-debiterbara PRUTNING-utlägget i
 *     ärendet med samma datum; den fryses till kostnadsräkningen. Den finns
 *     bara när byrån bar en förlust, så ingen träff är också rätt.
 *
 * Blir det inte exakt en betalar- och en klientkörning (eller fler än en
 * prutningspost), eller saknar betalarens körning `periodTo`, loggas
 * kostnadsräkningens referens och ingenting ändras för den. Skrivningarna går
 * genom repona i en transaktion per kostnadsräkning (change_log, ADR 0017).
 * Idempotent: en kopplad kostnadsräkning hoppas över vid nästa start. Loggar
 * bara referenser och antal och skriver inga ärendeanteckningar.
 */

import type { BillingRun, Expense } from "@/lib/shared/schemas/billing";
import type { BillingRunId, InvoiceId, OrganizationId } from "@/lib/shared/schemas/ids";
import type { Repositories } from "../repositories/repositories";

/** Resultatet: kopplade kostnadsräkningar, och de som lämnades eller föll på fel. */
export interface KrLinkBackfillResult {
  linked: number;
  skipped: number;
  failed: number;
}

/** Det som kopplas för en kostnadsräkning. */
interface KrLinkPlan {
  payerRunId: BillingRunId;
  clientRunId: BillingRunId;
  firmLoss: Expense | undefined;
  at: Date;
}

/** En plan, eller skälet att lämna kostnadsräkningen. */
type PlanResult = { ok: true; plan: KrLinkPlan } | { ok: false; reason: string };

/** Millisekunder för en tid som kan vara lagrad som sträng (minnesrepot). */
function ms(v: Date | string | null | undefined): number | null {
  return v == null ? null : new Date(v).getTime();
}

/** Kostnadsräkningar som slutreglerats före kopplingen (status, utan faktura, okopplade). */
function unlinkedSettledKrs(runs: readonly BillingRun[]): BillingRun[] {
  const linked = new Set(runs.map((r) => r.krBillingRunId).filter((id) => id != null));
  return runs.filter((r) => r.type === "KOSTNADSRAKNING" && r.kostnadsrakningStatus === "FAKTURERAD"
    && r.invoiceId == null && !linked.has(r.id));
}

/** Fakturorna som bär poster frysta till kostnadsräkningen. */
async function invoicesWithKrWork(repos: Repositories, krId: BillingRunId): Promise<Set<InvoiceId>> {
  const posts = [...await repos.timeEntries.listByBillingRun(krId), ...await repos.expenses.listByBillingRun(krId)];
  return new Set(posts.flatMap((p) => (p.invoiceId ? [p.invoiceId] : [])));
}

/** Byråns ofrysta prutningsposter i ärendet med slutregleringens datum. */
async function firmLossCandidates(repos: Repositories, kr: BillingRun, at: number): Promise<Expense[]> {
  const unfrozen = await repos.expenses.listUnfrozenForMatter(kr.matterId);
  return unfrozen.filter((e) => e.kind === "PRUTNING" && !e.billable && ms(e.date) === at);
}

/** Räkna fram kopplingen för en kostnadsräkning, eller skälet att lämna den. */
async function planFor(repos: Repositories, kr: BillingRun, runs: readonly BillingRun[]): Promise<PlanResult> {
  const finals = runs.filter((r) => r.matterId === kr.matterId && r.type === "FINAL");
  const invoiceIds = await invoicesWithKrWork(repos, kr.id);
  const payers = finals.filter((r) => r.invoiceId != null && invoiceIds.has(r.invoiceId));
  const payer = payers[0];
  if (payers.length !== 1 || !payer) return { ok: false, reason: `${payers.length} betalarkörningar` };
  const at = ms(payer.periodTo);
  if (at === null) return { ok: false, reason: "betalarkörningen saknar periodTo" };
  const clients = finals.filter((r) => r.recipient === "KLIENT" && ms(r.periodTo) === at);
  const client = clients[0];
  if (clients.length !== 1 || !client) return { ok: false, reason: `${clients.length} klientkörningar` };
  const losses = await firmLossCandidates(repos, kr, at);
  if (losses.length > 1) return { ok: false, reason: `${losses.length} prutningsposter` };
  return { ok: true, plan: { payerRunId: payer.id, clientRunId: client.id, firmLoss: losses[0], at: new Date(at) } };
}

/** Skriv kopplingen i en transaktion. */
async function applyPlan(repos: Repositories, krId: BillingRunId, plan: KrLinkPlan): Promise<void> {
  await repos.transaction(async (tx) => {
    await tx.billingRuns.update(plan.payerRunId, { krBillingRunId: krId });
    await tx.billingRuns.update(plan.clientRunId, { krBillingRunId: krId });
    if (plan.firmLoss) await tx.expenses.update(plan.firmLoss.id, { frozenAt: plan.at, frozenByBillingRunId: krId });
  });
}

/** Kostnadsräkningens referens i loggen (id:t om referensen saknas). */
const krLabel = (kr: BillingRun): string => `kostnadsräkning ${kr.reference ?? kr.id}`;

/** En kostnadsräkning: koppla den, eller logga varför den lämnas. */
async function linkOne(repos: Repositories, orgId: OrganizationId, kr: BillingRun, runs: readonly BillingRun[], onSkip: (m: string) => void): Promise<boolean> {
  const matter = await repos.matters.getByIdInOrg(kr.matterId, orgId);
  if (matter?.paymentMethod !== "RATTSHJALP") return false;
  const result = await planFor(repos, kr, runs);
  if (!result.ok) {
    onSkip(`${krLabel(kr)} lämnas: ${result.reason}`);
    return false;
  }
  await applyPlan(repos, kr.id, result.plan);
  return true;
}

/** En byrå: koppla dess äldre slutregleringar. */
async function backfillOrganization(repos: Repositories, orgId: OrganizationId, result: KrLinkBackfillResult, onError: (m: string) => void): Promise<void> {
  const runs = await repos.billingRuns.listForOrg(orgId);
  for (const kr of unlinkedSettledKrs(runs)) {
    try {
      if (await linkOne(repos, orgId, kr, runs, (m) => { result.skipped++; onError(m); })) result.linked++;
    } catch (err) {
      result.failed++;
      onError(`${krLabel(kr)}: ${String(err)}`);
    }
  }
}

/** Koppla äldre slutregleringar till sina kostnadsräkningar. Kastar aldrig. */
export async function backfillSettlementKrLinks(
  repos: Repositories, organizationIds: readonly OrganizationId[], onError: (message: string) => void,
): Promise<KrLinkBackfillResult> {
  const result: KrLinkBackfillResult = { linked: 0, skipped: 0, failed: 0 };
  for (const orgId of organizationIds) {
    try {
      await backfillOrganization(repos, orgId, result, onError);
    } catch (err) {
      result.failed++;
      onError(`byrå ${orgId}: ${String(err)}`);
    }
  }
  return result;
}
