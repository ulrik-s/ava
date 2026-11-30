/**
 * Upplåsningen av poster som en kostnadsräkning låste felaktigt (#2356), mot
 * en DemoDataStore med ett offentligt uppdrag i den gamla formen: post A
 * skickades in med kostnadsräkningen, post B registrerades efter inskicket och
 * låstes när fakturan skapades (v0.7.83). Bara B låses upp.
 */
import { describe, expect, it } from "vitest-compat";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { krUnlockSummary, unlockMislockedByKostnadsrakning, type KrUnlockDeps } from "@/lib/server/jobs/kostnadsrakning-unlock-backfill";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { asId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-a");
const submitted = new Date("2026-10-01T08:00:00.000Z");
const invoiced = new Date("2026-11-20T08:00:00.000Z");

const run = { matterId: "m1", recipient: "DOMSTOL", status: "INVOICED", workValueOreAtRun: 1, proposedAmountOre: 1, amountOre: 1, deductedBillingRunIds: [] };
const work = { userId: "u1", matterId: "m1", date: submitted, description: "Arbete" };

function setup() {
  const store = new DemoDataStore(prebakeJoins({
    organizations: [{ id: ORG, name: "Byrån" }],
    users: [{ id: "u1", organizationId: ORG, name: "Lena" }],
    matters: [{ id: "m1", organizationId: ORG, matterNumber: "2026-1", title: "Offentligt uppdrag", paymentMethod: "OFFENTLIG_FORSVARARE" }],
    invoices: [{ id: "inv", matterId: "m1", amount: 100_000, invoiceDate: invoiced, status: "SENT" }],
    billingRuns: [
      { id: "kr", ...run, type: "KOSTNADSRAKNING", reference: "KR-2026-0001", invoiceId: "inv", periodTo: submitted },
      { id: "kr-utan", ...run, type: "KOSTNADSRAKNING", reference: "KR-2026-0002", invoiceId: "inv", periodTo: null },
    ],
    timeEntries: [
      { id: "A", ...work, minutes: 60, frozenAt: submitted, frozenByBillingRunId: "kr", invoiceId: null },
      { id: "B", ...work, minutes: 30, frozenAt: invoiced, frozenByBillingRunId: "kr", invoiceId: null },
      { id: "N", ...work, minutes: 15, frozenAt: invoiced, frozenByBillingRunId: "kr-utan", invoiceId: null },
    ],
    expenses: [
      { id: "E", ...work, amount: 5_000, frozenAt: invoiced, frozenByBillingRunId: "kr", invoiceId: null },
      { id: "prutning", ...work, amount: -2_000, frozenAt: invoiced, frozenByBillingRunId: "kr", invoiceId: "inv" },
    ],
  }), () => {});
  return { store, repos: buildInMemoryRepositories(store) };
}

describe("unlockMislockedByKostnadsrakning", () => {
  it("låser upp bara posterna efter inskicket, loggar per kostnadsräkning och är idempotent", async () => {
    const { store, repos } = setup();
    const notesBefore = await store.serviceNotes.count();
    const lines: string[] = [];
    const errors: string[] = [];
    const first = await unlockMislockedByKostnadsrakning(repos, [ORG], (m) => lines.push(m), (m) => errors.push(m));

    expect(first).toEqual({ timeEntries: 1, expenses: 1, runs: 1, skipped: 1, failed: 0 });
    expect(lines.sort()).toEqual([
      "KR-2026-0001: 1 tidsposter och 1 utlägg upplåsta",
      "KR-2026-0002: hoppade över (utan periodTo), 1 poster fick vara",
    ]);
    expect(errors).toEqual([]);
    expect(await repos.timeEntries.getById(asId("B"))).toMatchObject({ frozenAt: null, frozenByBillingRunId: null });
    expect(await repos.expenses.getById(asId("E"))).toMatchObject({ frozenAt: null, frozenByBillingRunId: null });
    expect(await repos.timeEntries.getById(asId("A"))).toMatchObject({ frozenByBillingRunId: "kr" });
    expect(await repos.timeEntries.getById(asId("N"))).toMatchObject({ frozenByBillingRunId: "kr-utan" });
    expect(await repos.expenses.getById(asId("prutning"))).toMatchObject({ frozenByBillingRunId: "kr", invoiceId: "inv" });
    // Ofakturerade igen: kan väljas i nästa kostnadsräkning.
    expect((await repos.timeEntries.listUnfrozenForMatter(asId("m1"))).map((t) => t.id)).toEqual(["B"]);
    // Ingen tjänsteanteckning i ärendet.
    expect(await store.serviceNotes.count()).toBe(notesBefore);

    const second = await unlockMislockedByKostnadsrakning(repos, [ORG], () => {}, () => {});
    expect(second).toEqual({ timeEntries: 0, expenses: 0, runs: 0, skipped: 1, failed: 0 });
  });

  it("ett fel i listan eller upplåsningen räknas och loggas; kostnadsräkningen utan referens visas med id", async () => {
    const entry = { id: "x", billingRunId: asId<"BillingRunId">("run-1"), reference: null, periodTo: submitted };
    const broken: KrUnlockDeps = {
      timeEntries: { listMislockedByKostnadsrakning: () => Promise.resolve([entry]), unfreezeByIds: () => Promise.reject(new Error("db borta")) },
      expenses: { listMislockedByKostnadsrakning: () => Promise.resolve([]), unfreezeByIds: () => Promise.resolve() },
    };
    const errors: string[] = [];
    const r = await unlockMislockedByKostnadsrakning(broken, [ORG], () => {}, (m) => errors.push(m));
    expect(r).toEqual({ timeEntries: 0, expenses: 0, runs: 0, skipped: 0, failed: 1 });
    expect(errors).toEqual(["run-1: Error: db borta"]);

    const noList: KrUnlockDeps = { ...broken, expenses: { ...broken.expenses, listMislockedByKostnadsrakning: () => Promise.reject(new Error("nere")) } };
    const errs2: string[] = [];
    expect(await unlockMislockedByKostnadsrakning(noList, [ORG], () => {}, (m) => errs2.push(m))).toMatchObject({ failed: 1 });
    expect(errs2).toEqual(["byrå org-a: Error: nere"]);
  });

  it("summeringsraden följer dokumenttyper", () => {
    expect(krUnlockSummary({ timeEntries: 3, expenses: 2, runs: 1, skipped: 1, failed: 0 }))
      .toBe("3 tidsposter och 2 utlägg upplåsta i 1 kostnadsräkningar, 1 hoppade över (utan periodTo), 0 fel");
  });
});
