/**
 * Slutregleringens körningar pekar på kostnadsräkningen de fakturerar (#2358).
 *
 * Framåt: `settleCoverage` sätter `krBillingRunId` på betalarens och klientens
 * FINAL-körning, och byråns prutningspost i rättshjälp fryses till
 * kostnadsräkningen. Bakåt: uppstartsfyllningen kopplar en äldre slutreglering
 * (samma rader utan kopplingen) och lämnar det som inte går att avgöra.
 *
 * Körs mot en riktig in-memory-store genom hela routern, så repo-reglerna är med.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { backfillSettlementKrLinks } from "@/lib/server/jobs/settlement-kr-link-backfill";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import type { Repositories } from "@/lib/server/repositories/repositories";
import { appRouter } from "@/lib/server/routers/_app";
import type { BillingRun, Expense } from "@/lib/shared/schemas/billing";
import { asId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-1");
const PRINCIPAL: Principal = { id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "ADMIN", organizationId: ORG };
const MATTER = asId<"MatterId">("m-1");
const NOW = new Date("2026-10-15T12:00:00.000Z");
const FIRM_LOSS = "Prutning — byrån bär (rättshjälp)";

type Method = "RATTSHJALP" | "RATTSSKYDD";

/** Ett ärende med två arbetsposter; routern och repona över samma store. */
function setup(method: Method) {
  const base = { organizationId: "org-1", userId: "u-1", matterId: MATTER, billable: true, hourlyRate: 250_000, kind: "ARBETE" };
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0042", title: "Mål", status: "ACTIVE",
      paymentMethod: method, isTaxeArende: false, taxaLevel: 1, clientShareBips: 1000, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [
      { ...base, id: "te-1", date: new Date("2026-09-01T10:00:00.000Z"), minutes: 120, description: "Inläsning" },
      { ...base, id: "te-2", date: new Date("2026-10-01T10:00:00.000Z"), minutes: 90, description: "Möte" },
    ],
    expenses: [],
  }, async () => { /* writable: noop write-back */ });
  const caller = appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL }));
  return { caller, repos: buildInMemoryRepositories(ds) };
}

type Caller = ReturnType<typeof setup>["caller"];

/** Kostnadsräkning på båda posterna, beslutad till hälften (byrån bär resten), slutreglerad. */
async function settledKr(caller: Caller) {
  const { run } = await caller.billingRun.createKostnadsrakning({
    matterId: MATTER, timeEntryIds: [asId<"TimeEntryId">("te-1"), asId<"TimeEntryId">("te-2")], expenseIds: [],
  });
  await caller.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: Math.round(run.workValueOreAtRun / 2) });
  const settled = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: run.id });
  return { kr: run, settled };
}

async function runsOf(repos: Repositories): Promise<BillingRun[]> {
  return repos.billingRuns.listForOrg(ORG, MATTER);
}

async function firmLosses(repos: Repositories): Promise<Expense[]> {
  const { expenses } = await repos.expenses.listForOrg(ORG, { matterId: MATTER, page: 1, pageSize: 100 });
  return expenses.filter((e) => e.description === FIRM_LOSS);
}

/** Gör slutregleringen till den äldre formen: ingen koppling, prutningsposten ofryst. */
async function asLegacy(repos: Repositories): Promise<void> {
  for (const r of await runsOf(repos)) if (r.krBillingRunId) await repos.billingRuns.update(r.id, { krBillingRunId: null });
  for (const e of await firmLosses(repos)) await repos.expenses.update(e.id, { frozenAt: null, frozenByBillingRunId: null });
}

beforeEach(() => { vi.setSystemTime(NOW); });
afterEach(() => { vi.setSystemTime(); });

describe("settleCoverage kopplar körningarna till kostnadsräkningen (#2358)", () => {
  it("rättshjälp: båda FINAL-körningarna pekar på kostnadsräkningen, och byråns prutningspost är fryst till den", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr, settled } = await settledKr(caller);
    expect(settled.clientRun.krBillingRunId).toBe(kr.id);
    expect(settled.payerRun.krBillingRunId).toBe(kr.id);
    const [loss] = await firmLosses(repos);
    expect(loss).toMatchObject({ frozenByBillingRunId: kr.id, kind: "PRUTNING", billable: false });
    expect(new Date(loss?.frozenAt ?? 0).getTime()).toBe(new Date(loss?.date ?? 1).getTime());
    // Beloppen: domstolens beslut delas mellan klient och betalare, som förut.
    expect(settled.payerInvoice.amount + settled.clientInvoice.amount).toBe(Math.round(kr.workValueOreAtRun / 2));
  });

  it("rättsskydd utan kostnadsräkning: ingen koppling", async () => {
    const { caller, repos } = setup("RATTSSKYDD");
    const settled = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "FORSAKRING" });
    expect(settled.clientRun.krBillingRunId).toBeNull();
    expect(settled.payerRun.krBillingRunId).toBeNull();
    expect((await runsOf(repos)).every((r) => r.krBillingRunId == null)).toBe(true);
  });
});

describe("uppstartsfyllningen kopplar äldre slutregleringar (#2358)", () => {
  it("kopplar båda körningarna och prutningsposten; en andra körning ändrar ingenting", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr, settled } = await settledKr(caller);
    await asLegacy(repos);
    const errors: string[] = [];
    expect(await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m))).toEqual({ linked: 1, skipped: 0, failed: 0 });
    expect(errors).toEqual([]);
    const byId = new Map((await runsOf(repos)).map((r) => [r.id, r]));
    expect(byId.get(settled.clientRun.id)?.krBillingRunId).toBe(kr.id);
    expect(byId.get(settled.payerRun.id)?.krBillingRunId).toBe(kr.id);
    expect((await firmLosses(repos))[0]?.frozenByBillingRunId).toBe(kr.id);

    expect(await backfillSettlementKrLinks(repos, [ORG], () => {})).toEqual({ linked: 0, skipped: 0, failed: 0 });
  });

  it("två klientkörningar med samma tid: kostnadsräkningens referens loggas och inget ändras", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr, settled } = await settledKr(caller);
    await asLegacy(repos);
    await repos.billingRuns.create({ ...settled.clientRun, id: asId<"BillingRunId">("run-dubblett"), krBillingRunId: null });
    const errors: string[] = [];
    expect(await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m))).toEqual({ linked: 0, skipped: 1, failed: 0 });
    expect(errors).toEqual([`kostnadsräkning ${kr.reference ?? ""} lämnas: 2 klientkörningar`]);
    expect((await runsOf(repos)).every((r) => r.krBillingRunId == null)).toBe(true);
    expect((await firmLosses(repos))[0]?.frozenByBillingRunId).toBeNull();
  });

  it("betalarens körning utan periodTo, eller ingen betalarkörning: lämnas", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { settled } = await settledKr(caller);
    await asLegacy(repos);
    await repos.billingRuns.update(settled.payerRun.id, { periodTo: null });
    const errors: string[] = [];
    await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m));
    await repos.billingRuns.update(settled.payerRun.id, { invoiceId: null });
    await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m));
    expect(errors.map((m) => m.replace(/^.*lämnas: /, ""))).toEqual(["betalarkörningen saknar periodTo", "0 betalarkörningar"]);
  });

  it("två prutningsposter med samma datum: lämnas", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    await settledKr(caller);
    await asLegacy(repos);
    const [loss] = await firmLosses(repos);
    if (!loss) throw new Error("prutningsposten saknas");
    await repos.expenses.create({ ...loss, id: asId<"ExpenseId">("ex-dubblett") });
    const errors: string[] = [];
    expect(await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m))).toMatchObject({ linked: 0, skipped: 1 });
    expect(errors[0]).toMatch(/lämnas: 2 prutningsposter$/);
  });

  it("utan prutningspost (inget som byrån bär) kopplas körningarna ändå", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr } = await settledKr(caller);
    await asLegacy(repos);
    for (const e of await firmLosses(repos)) await repos.expenses.softDelete(e.id);
    expect(await backfillSettlementKrLinks(repos, [ORG], () => {})).toEqual({ linked: 1, skipped: 0, failed: 0 });
    expect((await runsOf(repos)).filter((r) => r.krBillingRunId === kr.id)).toHaveLength(2);
  });

  it("ett annat betalsätt hoppas över tyst, och ett fel räknas och loggas", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr } = await settledKr(caller);
    await asLegacy(repos);
    await repos.matters.update(MATTER, { paymentMethod: "OFFENTLIGT_UPPDRAG" });
    expect(await backfillSettlementKrLinks(repos, [ORG], () => {})).toEqual({ linked: 0, skipped: 0, failed: 0 });

    await repos.matters.update(MATTER, { paymentMethod: "RATTSHJALP" });
    const broken: Repositories = { ...repos, transaction: () => Promise.reject(new Error("databasen borta")) };
    const errors: string[] = [];
    expect(await backfillSettlementKrLinks(broken, [ORG], (m) => errors.push(m))).toEqual({ linked: 0, skipped: 0, failed: 1 });
    expect(errors).toEqual([`kostnadsräkning ${kr.reference ?? ""}: Error: databasen borta`]);
  });

  it("en byrå som inte går att läsa räknas som fel; nästa byrå körs ändå", async () => {
    const { repos } = setup("RATTSHJALP");
    const broken: Repositories = {
      ...repos,
      billingRuns: { ...repos.billingRuns, listForOrg: () => Promise.reject(new Error("nere")) },
    };
    const errors: string[] = [];
    expect(await backfillSettlementKrLinks(broken, [ORG, ORG], (m) => errors.push(m))).toEqual({ linked: 0, skipped: 0, failed: 2 });
    expect(errors).toEqual(["byrå org-1: Error: nere", "byrå org-1: Error: nere"]);
  });

  it("utan referens loggas kostnadsräkningens id", async () => {
    const { caller, repos } = setup("RATTSHJALP");
    const { kr, settled } = await settledKr(caller);
    await asLegacy(repos);
    await repos.billingRuns.update(kr.id, { reference: null });
    await repos.billingRuns.update(settled.payerRun.id, { periodTo: null });
    const errors: string[] = [];
    await backfillSettlementKrLinks(repos, [ORG], (m) => errors.push(m));
    expect(errors).toEqual([`kostnadsräkning ${kr.id} lämnas: betalarkörningen saknar periodTo`]);
  });
});
