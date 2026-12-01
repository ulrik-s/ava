/**
 * Offentligt uppdrag: fakturan ur en kostnadsräkning görs om och beslutet
 * rättas (#2359, ADR 0034).
 *
 * Makuleras eller krediteras fakturan går kostnadsräkningen tillbaka till
 * Beslutad: posterna står kvar frysta till den, prutningen enligt dom tas bort
 * och beslutet kan rättas (Rätta beslut) innan Skapa faktura görs igen.
 *
 * Körs mot en riktig in-memory-store genom hela routern, så repo-reglerna är med.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import { asId, type BillingRunId, type InvoiceId } from "@/lib/shared/schemas/ids";

const PRINCIPAL: Principal = {
  id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "ADMIN", organizationId: asId<"OrganizationId">("org-1"),
};
const MATTER = asId<"MatterId">("m-1");
const NOW = new Date("2026-10-15T12:00:00.000Z");
const HUF = { hufStart: "2026-10-14T09:00:00.000Z", hufEnd: "2026-10-14T10:35:00.000Z" };
const PRUTNING = -50_000;

function setup() {
  const base = { organizationId: "org-1", userId: "u-1", matterId: MATTER, billable: true, hourlyRate: 250_000, kind: "ARBETE" };
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0042", title: "Mål", status: "ACTIVE",
      paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: false, taxaLevel: 1, clientShareBips: 0, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [{ ...base, id: "te-1", date: new Date("2026-09-01T10:00:00.000Z"), minutes: 120, description: "Inläsning" }],
    expenses: [],
  }, async () => { /* skrivbar: noop write-back */ });
  return { ds, c: appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL })) };
}

type Caller = ReturnType<typeof setup>["c"];

/** Kostnadsräkning med beslut (prutning) och faktura; returnerar körningen och fakturan. */
async function invoicedKr(c: Caller): Promise<{ runId: BillingRunId; invoiceId: InvoiceId; claimed: number }> {
  const { run } = await c.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, isTaxeArende: false });
  await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: run.workValueOreAtRun + PRUTNING, prutningOre: PRUTNING });
  const { invoice } = await c.billingRun.setVerdict({ billingRunId: run.id });
  return { runId: run.id, invoiceId: invoice.id, claimed: run.workValueOreAtRun };
}

/** Levande (ej mjukraderade) prutningsutlägg, direkt ur storen. */
async function prutningar(ds: DemoDataStore): Promise<number> {
  const rows = await ds.expenses.findMany({ where: { kind: "PRUTNING" } });
  return rows.filter((e) => e.deletedAt == null).length;
}

async function notes(c: Caller): Promise<string[]> {
  return (await c.serviceNote.list({ matterId: MATTER })).map((n) => n.text.replace(/\s/g, " "));
}

/** Kostnadsräkningen är Beslutad igen, utan faktura och med yrkandet som belopp. */
async function expectBackToBeslutad(c: Caller, runId: BillingRunId, claimed: number): Promise<void> {
  expect(await c.billingRun.byId({ id: runId })).toMatchObject({
    type: "KOSTNADSRAKNING", status: "PENDING_VERDICT", kostnadsrakningStatus: "BESLUTAD",
    invoiceId: null, amountOre: claimed, prutningOre: PRUTNING,
  });
}

beforeEach(() => { vi.setSystemTime(NOW); });
afterEach(() => { vi.setSystemTime(); });

describe("makulera fakturan ur en kostnadsräkning (#2359)", () => {
  it("kostnadsräkningen går tillbaka till Beslutad, posterna står frysta och prutningen tas bort", async () => {
    const { c, ds } = setup();
    const { runId, invoiceId, claimed } = await invoicedKr(c);
    expect(await prutningar(ds)).toBe(1);

    expect((await c.invoice.voidDraft({ invoiceId })).status).toBe("CANCELLED");
    await expectBackToBeslutad(c, runId, claimed);
    const te = await ds.timeEntries.findFirst({ where: { id: "te-1" } });
    expect({ invoiceId: te?.invoiceId ?? null, frozenByBillingRunId: te?.frozenByBillingRunId }).toEqual({ invoiceId: null, frozenByBillingRunId: runId });
    expect(await prutningar(ds)).toBe(0);
    expect(await notes(c)).toContain(`Faktura ${String((await c.invoice.getById({ id: invoiceId })).invoiceNumber)} makulerad`);
    // Inget återkommer under Fakturera: posterna hör fortfarande till kostnadsräkningen.
    const p = await c.billingRun.proposal({ matterId: MATTER });
    expect(p.timeEntries).toEqual([]);
  });

  it("en ny Skapa faktura ger exakt en prutning och ett nytt nummer", async () => {
    const { c, ds } = setup();
    const { runId, invoiceId } = await invoicedKr(c);
    const old = await c.invoice.getById({ id: invoiceId });
    await c.invoice.voidDraft({ invoiceId });
    const { invoice } = await c.billingRun.setVerdict({ billingRunId: runId });
    expect(invoice.amount).toBe(old.amount);
    expect(invoice.invoiceNumber).not.toBe(old.invoiceNumber);
    expect(await prutningar(ds)).toBe(1);
    expect((await c.billingRun.byId({ id: runId })).kostnadsrakningStatus).toBe("FAKTURERAD");
  });
});

describe("kreditera och gör om fakturan ur en kostnadsräkning (#2359)", () => {
  it("kreditnota, originalet annulleras och kostnadsräkningen går tillbaka till Beslutad", async () => {
    const { c, ds } = setup();
    const { runId, invoiceId, claimed } = await invoicedKr(c);
    await c.invoice.setStatus({ invoiceId, status: "SENT" });
    const credit = await c.invoice.creditAndRedo({ invoiceId, notes: "Fel beslut" });
    expect(credit).toMatchObject({ invoiceType: "CREDIT", creditedInvoiceId: invoiceId });
    expect((await c.invoice.getById({ id: invoiceId })).status).toBe("CANCELLED");
    await expectBackToBeslutad(c, runId, claimed);
    expect(await prutningar(ds)).toBe(0);
    expect((await notes(c)).some((t) => t.includes("för att göras om"))).toBe(true);
  });

  it("en betald faktura ur en kostnadsräkning görs inte om och kostnadsräkningen står kvar", async () => {
    const { c } = setup();
    const { runId, invoiceId } = await invoicedKr(c);
    const inv = await c.invoice.getById({ id: invoiceId });
    await c.invoice.recordPayment({ invoiceId, amount: inv.amount, paidAt: "2026-10-15" });
    await expect(c.invoice.creditAndRedo({ invoiceId })).rejects.toThrow(/inbetalningar/);
    expect((await c.billingRun.byId({ id: runId })).kostnadsrakningStatus).toBe("FAKTURERAD");
  });
});

describe("Rätta beslut (#2359)", () => {
  it("efter omgörningen: nya belopp, samma status, och en anteckning med det gamla och det nya", async () => {
    const { c, ds } = setup();
    const { runId, invoiceId, claimed } = await invoicedKr(c);
    await c.invoice.voidDraft({ invoiceId });
    await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: runId, awardedOre: claimed - 20_000, prutningOre: -20_000 });
    expect(await c.billingRun.byId({ id: runId })).toMatchObject({
      kostnadsrakningStatus: "BESLUTAD", beslutSlutgiltigt: false, awardedOre: claimed - 20_000, prutningOre: -20_000,
    });
    expect((await notes(c)).some((t) => t.startsWith("Beslut rättat:") && t.includes("tidigare"))).toBe(true);

    const { invoice } = await c.billingRun.setVerdict({ billingRunId: runId });
    expect(invoice.amount).toBe(claimed - 20_000);
    expect(await prutningar(ds)).toBe(1);
  });

  it("före fakturan: ett slutgiltigt beslut rättas och förblir slutgiltigt", async () => {
    const { c } = setup();
    const { run } = await c.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, isTaxeArende: false });
    await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: 1_000, prutningOre: -1_000 });
    await c.billingRun.appealKostnadsrakning({ billingRunId: run.id });
    await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: 2_000 });
    await c.billingRun.recordKostnadsrakningBeslut({ billingRunId: run.id, awardedOre: 3_000 });
    expect(await c.billingRun.byId({ id: run.id })).toMatchObject({ kostnadsrakningStatus: "BESLUTAD", beslutSlutgiltigt: true, awardedOre: 3_000, prutningOre: null });
  });

  it("ett beslut rättas inte på en fakturerad kostnadsräkning", async () => {
    const { c } = setup();
    const { runId } = await invoicedKr(c);
    await expect(c.billingRun.recordKostnadsrakningBeslut({ billingRunId: runId, awardedOre: 1 })).rejects.toThrow(/inte tillåten/);
  });
});
