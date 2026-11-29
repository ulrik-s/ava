/**
 * Flera kostnadsräkningar i samma ärende (#1892, ADR 0034).
 *
 * I rättshjälp och offentligt uppdrag kan ett slutreglerat ärende få en ny
 * kostnadsräkning. Beslutet och fakturan fryser bara körningens egna poster, så
 * arbete som inte yrkats står kvar till nästa kostnadsräkning. Slutregleringen
 * drar av ett aconto bara en gång. En ny kostnadsräkning kan också skapas medan en
 * annan väntar på beslut (#2299).
 *
 * Körs mot en riktig in-memory-store genom hela routern, så repo-reglerna är med.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import { asId, type BillingRunId } from "@/lib/shared/schemas/ids";

const PRINCIPAL: Principal = {
  id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "ADMIN", organizationId: asId<"OrganizationId">("org-1"),
};
const MATTER = asId<"MatterId">("m-1");
const NOW = new Date("2026-10-15T12:00:00.000Z");
const HUF = { hufStart: "2026-10-14T09:00:00.000Z", hufEnd: "2026-10-14T10:35:00.000Z" };

type Method = "OFFENTLIGT_UPPDRAG" | "RATTSHJALP";

/** Två arbetsposter i ett ärende med `method`. */
function setup(method: Method) {
  const base = { organizationId: "org-1", userId: "u-1", matterId: MATTER, billable: true, hourlyRate: 250_000, kind: "ARBETE" };
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0042", title: "Mål", status: "ACTIVE",
      paymentMethod: method, isTaxeArende: false, taxaLevel: 1, clientShareBips: method === "RATTSHJALP" ? 1000 : 0, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [
      { ...base, id: "te-1", date: new Date("2026-09-01T10:00:00.000Z"), minutes: 120, description: "Inläsning" },
      { ...base, id: "te-2", date: new Date("2026-10-01T10:00:00.000Z"), minutes: 90, description: "Möte" },
    ],
    expenses: [],
  }, async () => { /* writable: noop write-back */ });
  return appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL }));
}

type Caller = ReturnType<typeof setup>;

async function frozenIds(caller: Caller): Promise<string[]> {
  const { entries } = await caller.timeEntry.list({ matterId: MATTER, pageSize: 100 });
  return entries.filter((e) => e.frozenAt).map((e) => e.id).sort();
}

/** Kostnadsräkning på `te` med fullt bifall registrerat; returnerar körningen. */
async function decidedKr(caller: Caller, method: Method, te: string): Promise<{ id: BillingRunId; awardedOre: number }> {
  const dialog = method === "RATTSHJALP" ? {} : { ...HUF, isTaxeArende: false };
  const { run } = await caller.billingRun.createKostnadsrakning({
    matterId: MATTER, ...dialog, timeEntryIds: [asId<"TimeEntryId">(te)], expenseIds: [],
  });
  await caller.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: run.workValueOreAtRun });
  return { id: run.id, awardedOre: run.workValueOreAtRun };
}

beforeEach(() => { vi.setSystemTime(NOW); });
afterEach(() => { vi.setSystemTime(); });

describe("offentligt uppdrag: beslut och faktura fryser bara körningens poster (#1892)", () => {
  it("ovald tid står kvar ofryst efter fakturan och går att yrka i en andra kostnadsräkning", async () => {
    const caller = setup("OFFENTLIGT_UPPDRAG");
    const first = await decidedKr(caller, "OFFENTLIGT_UPPDRAG", "te-1");
    const { invoice: inv1 } = await caller.billingRun.setVerdict({ billingRunId: first.id });
    expect(inv1.amount).toBe(first.awardedOre);
    expect(await frozenIds(caller)).toEqual(["te-1"]);

    const second = await decidedKr(caller, "OFFENTLIGT_UPPDRAG", "te-2");
    const { invoice: inv2 } = await caller.billingRun.setVerdict({ billingRunId: second.id });
    expect(inv2.amount).toBe(second.awardedOre);
    expect(await frozenIds(caller)).toEqual(["te-1", "te-2"]);
  });
});

describe("rättshjälp: två slutregleringar drar av acontot en gång (#1892)", () => {
  it("aconto, kostnadsräkning, slutreglering, ny kostnadsräkning och ny slutreglering", async () => {
    const caller = setup("RATTSHJALP");
    const { run: acconto } = await caller.billingRun.createAcconto({ matterId: MATTER, clientShareBips: 1000, amountOre: 20_000 });

    const first = await decidedKr(caller, "RATTSHJALP", "te-1");
    const s1 = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL" });
    expect(s1.clientRun.deductedBillingRunIds).toEqual([acconto.id]);
    expect(s1.clientRun.workValueOreAtRun + s1.payerInvoice.amount).toBe(first.awardedOre);
    expect(await frozenIds(caller)).toEqual(["te-1"]);

    const second = await decidedKr(caller, "RATTSHJALP", "te-2");
    // Också ett explicit valt aconto som redan dragits av hoppas över.
    const s2 = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", deductedBillingRunIds: [acconto.id] });
    expect(s2.clientRun.deductedBillingRunIds).toEqual([]);
    expect(s2.clientInvoice.amount).toBe(s2.clientRun.workValueOreAtRun);
    expect(s2.clientRun.workValueOreAtRun + s2.payerInvoice.amount).toBe(second.awardedOre);
    expect(await frozenIds(caller)).toEqual(["te-1", "te-2"]);
  });
});

/** Rättshjälp med två väntande, beslutade kostnadsräkningar: A på te-1, B på te-2 (#2297). */
const KR_A = asId<"BillingRunId">("kr-a");
const KR_B = asId<"BillingRunId">("kr-b");
const AWARD = { [KR_A]: 300_000, [KR_B]: 200_000 };

function setupTwoWaiting() {
  const entry = { organizationId: "org-1", userId: "u-1", matterId: MATTER, billable: true, hourlyRate: 250_000, kind: "ARBETE", invoiceId: null };
  const frozen = (id: BillingRunId) => ({ frozenAt: new Date("2026-10-02T10:00:00.000Z"), frozenByBillingRunId: id });
  const kr = (id: BillingRunId, reference: string) => ({
    id, matterId: MATTER, type: "KOSTNADSRAKNING", recipient: "DOMSTOL", status: "PENDING_VERDICT",
    kostnadsrakningStatus: "BESLUTAD", beslutSlutgiltigt: false, reference, invoiceId: null, deductedBillingRunIds: [],
    workValueOreAtRun: AWARD[id], proposedAmountOre: AWARD[id], amountOre: AWARD[id], awardedOre: AWARD[id],
    periodTo: new Date("2026-10-02T10:00:00.000Z"), createdAt: new Date("2026-10-02T10:00:00.000Z"),
  });
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0042", title: "Mål", status: "ACTIVE",
      paymentMethod: "RATTSHJALP", isTaxeArende: false, taxaLevel: 1, clientShareBips: 1000, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [
      { ...entry, ...frozen(KR_A), id: "te-1", date: new Date("2026-09-01T10:00:00.000Z"), minutes: 120, description: "Inläsning" },
      { ...entry, ...frozen(KR_B), id: "te-2", date: new Date("2026-10-01T10:00:00.000Z"), minutes: 90, description: "Möte" },
    ],
    expenses: [],
    billingRuns: [kr(KR_A, "KR-2026-0001"), kr(KR_B, "KR-2026-0002")],
  }, async () => { /* writable: noop write-back */ });
  return appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL }));
}

async function runById(caller: Caller, id: BillingRunId) {
  const { runs } = await caller.billingRun.list({ matterId: MATTER });
  return runs.find((r) => r.id === id);
}

describe("rättshjälp: slutregleringen gäller en vald kostnadsräkning (#2297)", () => {
  it("den andra slutregleras med sina poster och sitt beslut; den första väntar kvar", async () => {
    const caller = setupTwoWaiting();
    const preview = await caller.billingRun.coverageSplit({ matterId: MATTER, billingRunId: KR_B, awardedOre: AWARD[KR_B] });
    const s = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: KR_B });
    expect(s.clientRun.workValueOreAtRun + s.payerInvoice.amount).toBe(AWARD[KR_B]);
    // Förhandsvisningen räknade på exakt den körning som bokades (#950).
    expect([preview.clientGrossOre, preview.payerGrossOre]).toEqual([s.clientInvoice.amount, s.payerInvoice.amount]);
    expect(await runById(caller, KR_B)).toMatchObject({ status: "SENT", kostnadsrakningStatus: "FAKTURERAD" });
    expect(await runById(caller, KR_A)).toMatchObject({ status: "PENDING_VERDICT", kostnadsrakningStatus: "BESLUTAD" });
    const { entries } = await caller.timeEntry.list({ matterId: MATTER, pageSize: 100 });
    const byId = Object.fromEntries(entries.map((e) => [e.id, e]));
    expect(byId["te-1"]).toMatchObject({ frozenByBillingRunId: KR_A, invoiceId: null });
    expect(byId["te-2"]?.invoiceId).toBe(s.payerInvoice.id);
  });

  it("utan vald körning när flera väntar: BAD_REQUEST, och inget bokas", async () => {
    const caller = setupTwoWaiting();
    const several = { code: "BAD_REQUEST", message: "Flera kostnadsräkningar väntar på beslut. Använd Skapa faktura på kostnadsräkningens kort." };
    await expect(caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL" })).rejects.toMatchObject(several);
    await expect(caller.billingRun.coverageSplit({ matterId: MATTER })).rejects.toMatchObject(several);
    expect((await caller.invoice.list({ matterId: MATTER })).total).toBe(0);
    expect((await runById(caller, KR_B))?.kostnadsrakningStatus).toBe("BESLUTAD");
  });

  it("en vald körning som inte väntar i ärendet avvisas", async () => {
    const caller = setupTwoWaiting();
    await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: KR_B });
    await expect(caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: KR_B }))
      .rejects.toMatchObject({ code: "BAD_REQUEST", message: "Kostnadsräkningen väntar inte på slutreglering i det här ärendet." });
  });
});

/** Fakturan per körning: belopp och de poster som fakturerades på den. */
async function invoicedIds(caller: Caller, invoiceId: string): Promise<string[]> {
  const { entries } = await caller.timeEntry.list({ matterId: MATTER, pageSize: 100 });
  return entries.filter((e) => e.invoiceId === invoiceId).map((e) => e.id);
}

describe("en ny kostnadsräkning medan en annan väntar på beslut (#2299)", () => {
  it("brottmål: KR 2 på senare poster, beslut och faktura på var och en med KR 2 först", async () => {
    const caller = setup("OFFENTLIGT_UPPDRAG");
    const { run: first } = await caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, isTaxeArende: false, timeEntryIds: [asId<"TimeEntryId">("te-1")], expenseIds: [] });
    // Utan urval tar den nya bara det olåsta: te-1 är fryst av den väntande.
    const { run: second } = await caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, isTaxeArende: false });
    expect(await frozenIds(caller)).toEqual(["te-1", "te-2"]);

    await caller.billingRun.recordKostnadsrakningBeslut({ billingRunId: second.id, awardedOre: second.workValueOreAtRun });
    const { invoice: inv2 } = await caller.billingRun.setVerdict({ billingRunId: second.id });
    expect(inv2.amount).toBe(second.workValueOreAtRun);
    expect(await invoicedIds(caller, inv2.id)).toEqual(["te-2"]);
    expect(await runById(caller, first.id)).toMatchObject({ status: "PENDING_VERDICT", kostnadsrakningStatus: "INSKICKAD" });

    await caller.billingRun.recordKostnadsrakningBeslut({ billingRunId: first.id, awardedOre: first.workValueOreAtRun });
    const { invoice: inv1 } = await caller.billingRun.setVerdict({ billingRunId: first.id });
    expect(inv1.amount).toBe(first.workValueOreAtRun);
    expect(await invoicedIds(caller, inv1.id)).toEqual(["te-1"]);
  });

  it("en post som den väntande kostnadsräkningen har fryst kan inte yrkas igen", async () => {
    const caller = setup("OFFENTLIGT_UPPDRAG");
    await decidedKr(caller, "OFFENTLIGT_UPPDRAG", "te-1");
    await expect(decidedKr(caller, "OFFENTLIGT_UPPDRAG", "te-1")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await caller.billingRun.list({ matterId: MATTER })).runs).toHaveLength(1);
  });

  it("rättshjälp: ett aconto och två väntande, den andra slutregleras först och acontot dras av en gång", async () => {
    const caller = setup("RATTSHJALP");
    const { run: acconto } = await caller.billingRun.createAcconto({ matterId: MATTER, clientShareBips: 1000, amountOre: 20_000 });
    const first = await decidedKr(caller, "RATTSHJALP", "te-1");
    const second = await decidedKr(caller, "RATTSHJALP", "te-2");

    const s2 = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: second.id });
    expect(s2.clientRun.deductedBillingRunIds).toEqual([acconto.id]);
    expect(s2.clientRun.workValueOreAtRun + s2.payerInvoice.amount).toBe(second.awardedOre);
    expect(await runById(caller, first.id)).toMatchObject({ status: "PENDING_VERDICT", kostnadsrakningStatus: "BESLUTAD" });

    // Bara en väntar nu: utan körning slutregleras den som förut.
    const s1 = await caller.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL" });
    expect(s1.clientRun.deductedBillingRunIds).toEqual([]);
    expect(s1.clientRun.workValueOreAtRun + s1.payerInvoice.amount).toBe(first.awardedOre);
    expect(await invoicedIds(caller, s1.payerInvoice.id)).toEqual(["te-1"]);
    expect(await invoicedIds(caller, s2.payerInvoice.id)).toEqual(["te-2"]);
  });
});
