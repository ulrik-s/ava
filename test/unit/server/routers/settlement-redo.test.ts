/**
 * Rättshjälp: slutregleringens fakturor ur en kostnadsräkning görs om
 * tillsammans och slutregleras igen (#2360).
 *
 * Aconto → kostnadsräkning → beslut → Slutreglera (dom) → Gör om
 * slutregleringen → Slutreglera (dom) igen. Acontot dras av en gång på den nya
 * klientfakturan, och den gamla klientfakturans specifikation visar fortfarande
 * avdraget. Blockeras en av fakturorna ändras ingenting.
 *
 * Körs mot en riktig in-memory-store genom hela routern, så repo-reglerna är med.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import { appRouter } from "@/lib/server/routers/_app";
import { PAID_REDO_REASON } from "@/lib/shared/billing/invoice-redo";
import { asId, type BillingRunId, type InvoiceId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-1");
const PRINCIPAL: Principal = { id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "ADMIN", organizationId: ORG };
const MATTER = asId<"MatterId">("m-1");
const NOW = new Date("2026-10-15T12:00:00.000Z");
const ACCONTO_ORE = 10_000;

function setup() {
  const base = { organizationId: "org-1", userId: "u-1", matterId: MATTER, billable: true, hourlyRate: 250_000, kind: "ARBETE" };
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0042", title: "Mål", status: "ACTIVE",
      paymentMethod: "RATTSHJALP", isTaxeArende: false, taxaLevel: 1, clientShareBips: 1000, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [
      { ...base, id: "te-1", date: new Date("2026-09-01T10:00:00.000Z"), minutes: 120, description: "Inläsning" },
      { ...base, id: "te-2", date: new Date("2026-10-01T10:00:00.000Z"), minutes: 90, description: "Möte" },
    ],
    expenses: [],
  }, async () => { /* skrivbar: noop write-back */ });
  const c = appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL }));
  return { c, ds, repos: buildInMemoryRepositories(ds) };
}

type Caller = ReturnType<typeof setup>["c"];

/** Skickat aconto, kostnadsräkning beslutad till hälften (byrån bär resten), slutreglerad. */
async function settled(c: Caller) {
  const acconto = await c.billingRun.createAcconto({ matterId: MATTER, clientShareBips: 1000, amountOre: ACCONTO_ORE });
  await c.invoice.setStatus({ invoiceId: acconto.invoice.id, status: "SENT" });
  const { run } = await c.billingRun.createKostnadsrakning({
    matterId: MATTER, timeEntryIds: [asId<"TimeEntryId">("te-1"), asId<"TimeEntryId">("te-2")], expenseIds: [],
  });
  await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: Math.round(run.workValueOreAtRun / 2) });
  const s = await c.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: run.id });
  return { krId: run.id, accontoId: acconto.invoice.id, ...s };
}

/** Byråns levande prutningsposter, direkt ur storen. */
async function firmLosses(ds: DemoDataStore): Promise<number> {
  const rows = await ds.expenses.findMany({ where: { kind: "PRUTNING" } });
  return rows.filter((e) => e.deletedAt == null).length;
}

async function expectUnchanged(c: Caller, krId: BillingRunId, ids: InvoiceId[], status: string[]): Promise<void> {
  for (const [i, id] of ids.entries()) expect((await c.invoice.getById({ id })).status).toBe(status[i]);
  expect(await c.billingRun.byId({ id: krId })).toMatchObject({ kostnadsrakningStatus: "FAKTURERAD" });
}

beforeEach(() => { vi.setSystemTime(NOW); });
afterEach(() => { vi.setSystemTime(); });

describe("gör om slutregleringen (#2360)", () => {
  it("båda utkasten makuleras, och slutregleringen görs igen med acontot avdraget en gång", async () => {
    const { c, ds, repos } = setup();
    const s = await settled(c);
    expect(s.clientInvoice.invoiceType).toBe("FINAL");
    expect(await firmLosses(ds)).toBe(1);

    const option = await c.billingRun.settlementRedoOption({ invoiceId: s.payerInvoice.id });
    expect(option).toEqual({
      kind: "settlement",
      parts: expect.arrayContaining([
        { invoiceId: s.payerInvoice.id, invoiceNumber: s.payerInvoice.invoiceNumber, way: "void" },
        { invoiceId: s.clientInvoice.id, invoiceNumber: s.clientInvoice.invoiceNumber, way: "void" },
      ]),
    });

    const result = await c.billingRun.redoSettlement({ invoiceId: s.clientInvoice.id });
    expect(result.voided.map((i) => i.id).sort()).toEqual([s.payerInvoice.id, s.clientInvoice.id].sort());
    expect(result.credits).toEqual([]);

    // Körningarna annullerade, posterna låsta till kostnadsräkningen, byråns prutning borta.
    for (const id of [s.payerRun.id, s.clientRun.id]) expect((await c.billingRun.byId({ id })).status).toBe("VOIDED");
    expect(await c.billingRun.byId({ id: s.krId })).toMatchObject({
      status: "PENDING_VERDICT", kostnadsrakningStatus: "BESLUTAD", invoiceId: null,
    });
    const posts = await repos.timeEntries.listByBillingRun(s.krId);
    expect(posts.map((t) => [t.frozenByBillingRunId, t.invoiceId ?? null])).toEqual([[s.krId, null], [s.krId, null]]);
    expect(await firmLosses(ds)).toBe(0);

    // Den gamla klientfakturans specifikation visar fortfarande avdraget.
    const old = await c.invoice.getById({ id: s.clientInvoice.id });
    expect(old.accontoDeductions.map((d) => d.accontoInvoiceId)).toEqual([s.accontoId]);

    // Slutreglera (dom) igen: acontot dras av en gång på den nya klientfakturan.
    const again = await c.billingRun.settleCoverage({ matterId: MATTER, payerRecipient: "DOMSTOL", billingRunId: s.krId });
    expect(again.clientRun.deductedBillingRunIds).toHaveLength(1);
    expect(again.clientInvoice.amount).toBe(s.clientInvoice.amount);
    const fresh = await c.invoice.getById({ id: again.clientInvoice.id });
    expect(fresh.accontoDeductions.map((d) => d.accontoInvoiceId)).toEqual([s.accontoId]);
    expect(await firmLosses(ds)).toBe(1);

    // Ett aconto som en giltig slutfaktura har dragit av erbjuds aldrig igen (#1892).
    expect(await repos.invoices.listDeductibleAccontos(MATTER, [s.accontoId])).toEqual([]);
  });

  it("en skickad betalarfaktura krediteras, utkastet makuleras; ärendet får anteckningarna", async () => {
    const { c } = setup();
    const s = await settled(c);
    await c.invoice.setStatus({ invoiceId: s.payerInvoice.id, status: "SENT" });
    const result = await c.billingRun.redoSettlement({ invoiceId: s.payerInvoice.id, notes: "Fel beslut" });
    expect(result.voided.map((i) => i.id)).toEqual([s.clientInvoice.id]);
    expect(result.credits).toHaveLength(1);
    expect(result.credits[0]).toMatchObject({ invoiceType: "CREDIT", creditedInvoiceId: s.payerInvoice.id, notes: "Fel beslut", amount: -s.payerInvoice.amount });
    expect((await c.invoice.getById({ id: s.payerInvoice.id })).status).toBe("CANCELLED");
    const texts = (await c.serviceNote.list({ matterId: MATTER })).map((n) => n.text);
    expect(texts.some((t) => t.includes(`${s.clientInvoice.invoiceNumber ?? ""} makulerad`))).toBe(true);
    expect(texts.some((t) => t.includes("för att göras om"))).toBe(true);
  });

  it("en betald del blockerar paret och ingenting ändras", async () => {
    const { c, ds } = setup();
    const s = await settled(c);
    await c.invoice.setStatus({ invoiceId: s.payerInvoice.id, status: "SENT" });
    await c.invoice.recordPayment({ invoiceId: s.payerInvoice.id, amount: 100, paidAt: NOW.toISOString() });
    const reason = `Faktura ${s.payerInvoice.invoiceNumber ?? ""} i samma slutreglering: ${PAID_REDO_REASON}`;
    expect(await c.billingRun.settlementRedoOption({ invoiceId: s.clientInvoice.id })).toEqual({ kind: "blocked", reason });
    await expect(c.billingRun.redoSettlement({ invoiceId: s.clientInvoice.id })).rejects.toThrow(reason);
    await expectUnchanged(c, s.krId, [s.payerInvoice.id, s.clientInvoice.id], ["SENT", "DRAFT"]);
    expect(await firmLosses(ds)).toBe(1);
  });

  it("utan koppling till en kostnadsräkning: ingen par-väg, och omgörningen nekas", async () => {
    const { c, repos } = setup();
    const s = await settled(c);
    for (const id of [s.payerRun.id, s.clientRun.id]) await repos.billingRuns.update(id, { krBillingRunId: null });
    expect(await c.billingRun.settlementRedoOption({ invoiceId: s.payerInvoice.id })).toBeNull();
    await expect(c.billingRun.redoSettlement({ invoiceId: s.payerInvoice.id })).rejects.toThrow(/hör inte till en slutreglering/);
    await expectUnchanged(c, s.krId, [s.payerInvoice.id], ["DRAFT"]);
  });

  it("en kostnadsräkning som inte finns: omgörningen nekas och ingenting ändras", async () => {
    const { c, repos } = setup();
    const s = await settled(c);
    await repos.billingRuns.softDelete(s.krId);
    await expect(c.billingRun.redoSettlement({ invoiceId: s.payerInvoice.id })).rejects.toThrow(/Kostnadsräkningen finns inte/);
    for (const id of [s.payerInvoice.id, s.clientInvoice.id]) expect((await c.invoice.getById({ id })).status).toBe("DRAFT");
  });

  it("en faktura som inte finns ger NOT_FOUND", async () => {
    const { c } = setup();
    await expect(c.billingRun.settlementRedoOption({ invoiceId: asId<"InvoiceId">("saknas") })).rejects.toThrow();
  });
});
