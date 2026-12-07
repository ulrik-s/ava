/**
 * InvoiceRepository-pilot (ADR 0020, #409) — kör SAMMA kontrakt mot båda impls:
 * in-memory (LocalStore) och Drizzle (pglite). Bevisar paritet: create/getById,
 * version-bump, soft-delete, listByMatter och getByIdWithLedger (relations).
 */

import { sql } from "drizzle-orm";
import { describe, it, expect, beforeAll, afterAll } from "vitest-compat";
import { z } from "zod";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import {
  invoices, matters, payments, writeOffs, paymentPlans, paymentPlanReminders,
  timeEntries, expenses, documents, users, accontoDeductions, billingRuns,
} from "@/lib/server/db/schema";
import { DrizzleInvoiceRepository } from "@/lib/server/repositories/drizzle-invoice-repository";
import { InMemoryInvoiceRepository } from "@/lib/server/repositories/in-memory-invoice-repository";
import type { InvoiceRepository } from "@/lib/server/repositories/invoice-repository";
import { asId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import { createPooledTestDb, createTestDb, type TestDbHandle } from "../db/pg-test-db";

const matterId = uuidv7();
const invId = uuidv7();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inv = (o: Record<string, unknown> = {}): any => ({
  id: invId, matterId, amount: 100_000, status: "DRAFT", invoiceType: "STANDARD",
  invoiceDate: new Date("2026-06-01T00:00:00.000Z"), ...o,
});

/**
 * Acontona i frågan om avdrag som gäller (#2360): ett utan avdrag, ett på en
 * levande slutfaktura (utesluts) och tre vars avdrag inte gäller (annullerad
 * slutfaktura, raderad slutfaktura, raderad avdragsrad).
 */
function deductionFixture(mId: string) {
  const acc = { free: uuidv7(), live: uuidv7(), cancelled: uuidv7(), deletedFinal: uuidv7(), deletedRow: uuidv7() };
  const fin = { live: uuidv7(), cancelled: uuidv7(), deleted: uuidv7() };
  const invoiceRows = [
    ...Object.values(acc).map((id) => inv({ id, matterId: mId, invoiceType: "ACCONTO" })),
    inv({ id: fin.live, matterId: mId, invoiceType: "FINAL" }),
    inv({ id: fin.cancelled, matterId: mId, invoiceType: "FINAL", status: "CANCELLED" }),
    inv({ id: fin.deleted, matterId: mId, invoiceType: "FINAL", deletedAt: new Date() }),
  ];
  const deductionRows = [
    { id: uuidv7(), finalInvoiceId: fin.live, accontoInvoiceId: acc.live },
    { id: uuidv7(), finalInvoiceId: fin.cancelled, accontoInvoiceId: acc.cancelled },
    { id: uuidv7(), finalInvoiceId: fin.deleted, accontoInvoiceId: acc.deletedFinal },
    { id: uuidv7(), finalInvoiceId: fin.live, accontoInvoiceId: acc.deletedRow, deletedAt: new Date() },
  ];
  const ids = Object.values(acc).map((i) => asId<"InvoiceId">(i));
  const expected = [acc.free, acc.cancelled, acc.deletedFinal, acc.deletedRow].sort();
  return { invoiceRows, deductionRows, ids, expected };
}

/** `db.execute`: postgres-js ger raderna som array, pglite som `{ rows }`. */
const lockCountRow = z.object({ n: z.coerce.number() });
const lockCountRows = z.union([z.array(lockCountRow), z.object({ rows: z.array(lockCountRow) })]);

/** Det delade kontraktet — körs identiskt mot varje backend. */
async function assertContract(repo: InvoiceRepository): Promise<void> {
  const created = await repo.create(inv());
  expect(created.amount).toBe(100_000);
  expect((created as { version?: number }).version).toBe(1);

  expect(await repo.getById(asId<"InvoiceId">(invId))).toMatchObject({ id: invId, status: "DRAFT" });
  expect(await repo.getById(asId<"InvoiceId">(uuidv7()))).toBeNull();

  expect((await repo.listByMatter(asId<"MatterId">(matterId))).map((i) => i.id)).toContain(invId);

  const updated = await repo.update(asId<"InvoiceId">(invId), { status: "SENT" });
  expect(updated.status).toBe("SENT");
  expect((updated as { version?: number }).version).toBe(2);

  await repo.softDelete(asId<"InvoiceId">(invId));
  expect(await repo.getById(asId<"InvoiceId">(invId))).toBeNull();
  expect(await repo.listByMatter(asId<"MatterId">(matterId))).toHaveLength(0);
}

/** Nedbrytningens utläggsrader (#1938) sparas och läses tillbaka lika. */
async function assertBreakdownExpenseLines(repo: InvoiceRepository): Promise<void> {
  const id = uuidv7();
  const settlementBreakdown = {
    timeLines: [], rows: [{ label: "Aconto", amountOre: 50_000, kind: "add" as const }],
    totalLabel: "Att betala", totalOre: 50_000,
    expenseLines: [
      { date: "2026-05-02", description: "Resa", netOre: 10_000, grossOre: 12_500 },
      { date: "2026-05-03", description: "Ansökningsavgift", netOre: 90_000, grossOre: 90_000, passThrough: true },
    ],
  };
  await repo.create(inv({ id, settlementBreakdown }));
  expect((await repo.getById(asId<"InvoiceId">(id)))?.settlementBreakdown).toEqual(settlementBreakdown);
}

/** Acontofakturans nedbrytning i egen kolumn (#2180) skrivs, uppdateras och läses tillbaka. */
async function assertAccontoBreakdown(repo: InvoiceRepository): Promise<void> {
  const id = asId<"InvoiceId">(uuidv7());
  const accontoBreakdown = {
    timeLines: [{ date: "2026-05-02", description: "Möte", minutes: 60, amountOre: 250_000 }],
    rows: [{ label: "Klientens andel 20 % (exkl moms)", amountOre: 50_000, kind: "add" as const }],
    totalLabel: "Att betala", totalOre: 62_500,
  };
  await repo.create(inv({ id, invoiceType: "ACCONTO", accontoBreakdown, settlementBreakdown: accontoBreakdown }));
  expect(await repo.getById(id)).toMatchObject({ accontoBreakdown, settlementBreakdown: accontoBreakdown });
  const changed = { ...accontoBreakdown, totalOre: 60_000 };
  await repo.update(id, { accontoBreakdown: changed });
  expect((await repo.getById(id))?.accontoBreakdown).toEqual(changed);
  // En faktura utan nedbrytning har ingen i den nya kolumnen heller.
  const plain = asId<"InvoiceId">(uuidv7());
  await repo.create(inv({ id: plain }));
  expect((await repo.getById(plain))?.accontoBreakdown ?? null).toBeNull();
}

/** Fakturans affärsroll (#1933) skrivs och läses tillbaka; en vanlig faktura har ingen. */
async function assertPurpose(repo: InvoiceRepository): Promise<void> {
  const id = asId<"InvoiceId">(uuidv7());
  await repo.create(inv({ id, purpose: "RADGIVNING" }));
  expect((await repo.getById(id))?.purpose).toBe("RADGIVNING");
  const plain = asId<"InvoiceId">(uuidv7());
  await repo.create(inv({ id: plain }));
  expect((await repo.getById(plain))?.purpose ?? null).toBeNull();
}

describe("InvoiceRepository — in-memory", () => {
  it("uppfyller kontraktet", async () => {
    const store = new LocalStore({ invoices: [], payments: [], writeOffs: [] }, async () => {});
    await assertContract(new InMemoryInvoiceRepository(store));
  });

  it("nedbrytningens utläggsrader sparas och läses tillbaka (#1938)", async () => {
    const store = new LocalStore({ invoices: [], payments: [], writeOffs: [] }, async () => {});
    await assertBreakdownExpenseLines(new InMemoryInvoiceRepository(store));
  });

  it("acontofakturans nedbrytning i egen kolumn sparas och läses tillbaka (#2180)", async () => {
    const store = new LocalStore({ invoices: [], payments: [], writeOffs: [] }, async () => {});
    await assertAccontoBreakdown(new InMemoryInvoiceRepository(store));
  });

  it("fakturans affärsroll sparas och läses tillbaka (#1933)", async () => {
    const store = new LocalStore({ invoices: [], payments: [], writeOffs: [] }, async () => {});
    await assertPurpose(new InMemoryInvoiceRepository(store));
  });

  it("lockForBooking är en no-op (#1453)", async () => {
    const store = new LocalStore({ invoices: [], payments: [], writeOffs: [] }, async () => {});
    await expect(new InMemoryInvoiceRepository(store).lockForBooking(asId<"InvoiceId">(invId))).resolves.toBeUndefined();
  });

  it("getByIdWithLedger hämtar betalningar + avskrivningar", async () => {
    const store = new LocalStore({
      invoices: [inv({ id: invId })],
      payments: [{ id: uuidv7(), invoiceId: invId, amount: 5_000 }],
      writeOffs: [{ id: uuidv7(), invoiceId: invId, amount: 1_000 }],
    }, async () => {});
    const ledger = await new InMemoryInvoiceRepository(store).getByIdWithLedger(asId<"InvoiceId">(invId));
    expect(ledger?.payments).toHaveLength(1);
    expect(ledger?.writeOffs).toHaveLength(1);
    expect(ledger?.payments[0]!.amount).toBe(5_000);
  });

  it("getByIdInOrg org-scopar via ärendet", async () => {
    const store = new LocalStore({
      matters: [{ id: matterId, organizationId: "org-1" }],
      invoices: [inv({ id: invId, matterId })],
      payments: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    expect(await repo.getByIdInOrg(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-1"))).toMatchObject({ id: invId });
    expect(await repo.getByIdInOrg(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-2"))).toBeNull(); // fel org
  });

  it("getByIdWithRelations hämtar huvudrelationerna", async () => {
    const userId = uuidv7();
    const planId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: matterId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      users: [{ id: userId, name: "Anna" }],
      invoices: [inv({ id: invId, matterId })],
      payments: [{ id: uuidv7(), invoiceId: invId, amount: 400, recordedById: userId }],
      writeOffs: [{ id: uuidv7(), invoiceId: invId, amount: 100 }],
      paymentPlans: [{ id: planId, invoiceId: invId, status: "ACTIVE" }],
      paymentPlanReminders: [{ id: uuidv7(), planId, dueMonth: "2026-06", type: "DUE" }],
      timeEntries: [{ id: uuidv7(), invoiceId: invId, matterId, minutes: 60, billable: true, hourlyRate: 1000 }],
      expenses: [{ id: uuidv7(), invoiceId: invId, matterId, amount: 50, billable: true }],
      documents: [{ id: uuidv7(), invoiceId: invId, matterId, fileName: "f.pdf" }],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    const full = await repo.getByIdWithRelations(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-1"));
    expect(full?.matter?.matterNumber).toBe("2026-1");
    expect(full?.payments).toHaveLength(1);
    expect(full?.payments[0]?.recordedBy?.name).toBe("Anna");
    expect(full?.paymentPlan?.reminders).toHaveLength(1);
    expect(full?.writeOffs).toHaveLength(1);
    expect(full?.timeEntries).toHaveLength(1);
    expect(full?.expenses).toHaveLength(1);
    expect(full?.documents).toHaveLength(1);
    expect(await repo.getByIdWithRelations(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-2"))).toBeNull(); // fel org
  });

  it("getByIdFull tar med aconto-avdrag + kreditnota (self-refs)", async () => {
    const accontoId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: matterId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [
        inv({ id: invId, matterId, invoiceType: "FINAL" }),
        inv({ id: accontoId, matterId, invoiceType: "ACCONTO" }),
      ],
      accontoDeductions: [{ id: uuidv7(), finalInvoiceId: invId, accontoInvoiceId: accontoId }],
      payments: [], writeOffs: [],
    }, async () => {});
    const full = await new InMemoryInvoiceRepository(store).getByIdFull(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-1"));
    expect(full?.accontoDeductions).toHaveLength(1);
    expect((full?.accontoDeductions[0]?.accontoInvoice as { id?: string } | null)?.id).toBe(accontoId);
    expect(full?.billingRuns).toEqual([]);
  });

  it("getByIdFull tar med körningarna som pekar på fakturan, utan raderade (#2357)", async () => {
    const run = (id: string, o: Record<string, unknown> = {}) => ({
      id, matterId, type: "KOSTNADSRAKNING", recipient: "DOMSTOL", status: "SENT", invoiceId: invId, ...o,
    });
    const store = new LocalStore({
      matters: [{ id: matterId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [inv({ id: invId, matterId, invoiceType: "FINAL" })],
      billingRuns: [run("run-kr"), run("run-raderad", { deletedAt: new Date() }), run("run-annan", { invoiceId: uuidv7() })],
      payments: [], writeOffs: [],
    }, async () => {});
    const full = await new InMemoryInvoiceRepository(store).getByIdFull(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-1"));
    expect(full?.billingRuns.map((r) => [r.id, r.type, r.status])).toEqual([["run-kr", "KOSTNADSRAKNING", "SENT"]]);
  });

  it("listForOrg org-scopar, filtrerar och tar med listrelationer", async () => {
    const accontoId = uuidv7();
    const otherId = uuidv7();
    const otherMatter = uuidv7();
    const store = new LocalStore({
      matters: [
        { id: matterId, organizationId: "org-1", matterNumber: "2026-1", title: "T", responsibleLawyerId: "u-ansv" },
        { id: otherMatter, organizationId: "org-2", matterNumber: "2026-2", title: "U" },
      ],
      invoices: [
        inv({ id: invId, matterId, invoiceType: "FINAL", status: "SENT" }),
        inv({ id: accontoId, matterId, invoiceType: "ACCONTO", status: "PAID" }),
        inv({ id: otherId, matterId: otherMatter, status: "SENT" }),
      ],
      accontoDeductions: [{ id: uuidv7(), finalInvoiceId: invId, accontoInvoiceId: accontoId }],
      payments: [{ id: uuidv7(), invoiceId: invId, amount: 400 }],
      paymentPlans: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    const all = await repo.listForOrg(asId<"OrganizationId">("org-1"));
    expect(all.map((i) => i.id).sort()).toEqual([invId, accontoId].sort()); // org-2-fakturan exkluderad
    const final = all.find((i) => i.id === invId)!;
    expect(final.matter.matterNumber).toBe("2026-1");
    expect(final.matter.responsibleLawyerId).toBe("u-ansv"); // initialerna i fakturalistan (#1728)
    expect(final.payments).toHaveLength(1);
    expect((final.accontoDeductions[0]?.accontoInvoice as { id?: string } | null)?.id).toBe(accontoId);
    expect((await repo.listForOrg(asId<"OrganizationId">("org-1"), { status: "PAID" })).map((i) => i.id)).toEqual([accontoId]);
    expect((await repo.listForOrg(asId<"OrganizationId">("org-1"), { invoiceType: "FINAL" })).map((i) => i.id)).toEqual([invId]);
  });

  it("nextInvoiceNumber ökar sekvensen per org/år", async () => {
    const mId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: mId, organizationId: "org-1" }],
      invoices: [
        inv({ id: uuidv7(), matterId: mId, invoiceNumber: "F-2026-0001" }),
        inv({ id: uuidv7(), matterId: mId, invoiceNumber: "F-2026-0002" }),
      ],
      payments: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store, () => new Date("2026-06-01T00:00:00.000Z"));
    expect(await repo.nextInvoiceNumber(asId<"OrganizationId">("org-1"))).toBe("F-2026-0003");
    expect(await repo.nextInvoiceNumber(asId<"OrganizationId">("org-2"))).toBe("F-2026-0001"); // tom org → 0001
  });

  it("sumCreditNotesFor summerar |belopp| av kreditnotor, org-scopat", async () => {
    const mId = uuidv7();
    const finalId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [
        inv({ id: finalId, matterId: mId, invoiceType: "FINAL" }),
        inv({ id: uuidv7(), matterId: mId, invoiceType: "CREDIT", amount: -40_000, creditedInvoiceId: finalId }),
        inv({ id: uuidv7(), matterId: mId, invoiceType: "CREDIT", amount: -10_000, creditedInvoiceId: finalId }),
      ],
      payments: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    expect(await repo.sumCreditNotesFor(asId<"InvoiceId">(finalId), asId<"OrganizationId">("org-1"))).toBe(50_000); // |−40000| + |−10000|
    expect(await repo.sumCreditNotesFor(asId<"InvoiceId">(finalId), asId<"OrganizationId">("org-2"))).toBe(0); // fel org
    expect(await repo.sumCreditNotesFor(asId<"InvoiceId">(uuidv7()), asId<"OrganizationId">("org-1"))).toBe(0); // inga kreditnotor
  });

  it("getCreditNoteFor hittar kreditnotan för en faktura", async () => {
    const mId = uuidv7();
    const origId = uuidv7();
    const creditId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [
        inv({ id: origId, matterId: mId, invoiceType: "STANDARD" }),
        inv({ id: creditId, matterId: mId, invoiceType: "CREDIT", amount: -100, creditedInvoiceId: origId }),
      ],
      payments: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    expect((await repo.getCreditNoteFor(asId<"InvoiceId">(origId)))?.id).toBe(creditId);
    expect(await repo.getCreditNoteFor(asId<"InvoiceId">(uuidv7()))).toBeNull(); // ej krediterad
  });

  it("listDeductibleAccontos: ACCONTO i ärendet som ej redan avdragits", async () => {
    const mId = uuidv7();
    const acc1 = uuidv7();
    const acc2 = uuidv7();
    const finalId = uuidv7();
    const store = new LocalStore({
      matters: [{ id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [
        inv({ id: acc1, matterId: mId, invoiceType: "ACCONTO" }),
        inv({ id: acc2, matterId: mId, invoiceType: "ACCONTO" }), // redan avdragen
        inv({ id: finalId, matterId: mId, invoiceType: "FINAL" }),
      ],
      accontoDeductions: [{ id: uuidv7(), finalInvoiceId: finalId, accontoInvoiceId: acc2 }],
      payments: [], writeOffs: [],
    }, async () => {});
    const repo = new InMemoryInvoiceRepository(store);
    expect((await repo.listDeductibleAccontos(asId<"MatterId">(mId), [acc1, acc2].map((i) => asId<"InvoiceId">(i)))).map((a) => a.id)).toEqual([acc1]); // acc2 utesluten
    expect(await repo.listDeductibleAccontos(asId<"MatterId">(mId), [])).toEqual([]);
  });

  it("listDeductibleAccontos: bara avdrag som gäller hindrar (#2360)", async () => {
    const mId = uuidv7();
    const f = deductionFixture(mId);
    const store = new LocalStore({
      matters: [{ id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: f.invoiceRows, accontoDeductions: f.deductionRows, payments: [], writeOffs: [],
    }, async () => {});
    const found = await new InMemoryInvoiceRepository(store).listDeductibleAccontos(asId<"MatterId">(mId), f.ids);
    expect(found.map((a) => a.id).sort()).toEqual(f.expected);
    expect(found.every((a) => !("deductedOnFinals" in a))).toBe(true);
  });

  it("getByIdFull: körningarna bär krBillingRunId (#2360)", async () => {
    const store = new LocalStore({
      matters: [{ id: matterId, organizationId: "org-1", matterNumber: "2026-1", title: "T" }],
      invoices: [inv({ id: invId, matterId, invoiceType: "FINAL" })],
      billingRuns: [{ id: "run-f", matterId, type: "FINAL", recipient: "KLIENT", status: "SENT", invoiceId: invId, krBillingRunId: "run-kr" }],
      payments: [], writeOffs: [],
    }, async () => {});
    const full = await new InMemoryInvoiceRepository(store).getByIdFull(asId<"InvoiceId">(invId), asId<"OrganizationId">("org-1"));
    expect(full?.billingRuns.map((r) => r.krBillingRunId)).toEqual(["run-kr"]);
  });
});

describe("InvoiceRepository — Drizzle (pglite)", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  it("lockForBooking håller ett transaktionslås per faktura till commit (#1453)", async () => {
    // Bara den egna anslutningens lås: andra testfiler kan köra mot samma databas.
    const ownAdvisoryLocks = async (db: typeof handle.db): Promise<number> => {
      const rows = lockCountRows.parse(await db.execute(
        sql`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()`,
      ));
      return (Array.isArray(rows) ? rows : rows.rows)[0]?.n ?? 0;
    };
    await handle.db.transaction(async (tx) => {
      await new DrizzleInvoiceRepository(tx).lockForBooking(asId<"InvoiceId">(uuidv7()));
      expect(await ownAdvisoryLocks(tx)).toBe(1);
    });
    expect(await ownAdvisoryLocks(handle.db)).toBe(0);
  });

  it("uppfyller kontraktet", async () => {
    await assertContract(new DrizzleInvoiceRepository(handle.db));
  });

  it("ledgerRef skrivs i kolumnen fortnox_id och läses tillbaka (#1932)", async () => {
    const repo = new DrizzleInvoiceRepository(handle.db);
    const id = asId<"InvoiceId">(uuidv7());
    await repo.create(inv({ id }));
    await repo.update(id, { ledgerRef: "A/42" });
    const column = z.object({ ref: z.string().nullable() });
    const parsed = z.union([z.array(column), z.object({ rows: z.array(column) })])
      .parse(await handle.db.execute(sql`SELECT fortnox_id AS ref FROM invoices WHERE id = ${id}`));
    expect((Array.isArray(parsed) ? parsed : parsed.rows)[0]?.ref).toBe("A/42");
    expect((await repo.getById(id))?.ledgerRef).toBe("A/42");
  });

  it("nedbrytningens utläggsrader sparas och läses tillbaka (#1938)", async () => {
    await assertBreakdownExpenseLines(new DrizzleInvoiceRepository(handle.db));
  });

  it("acontofakturans nedbrytning i egen kolumn sparas och läses tillbaka (#2180)", async () => {
    await assertAccontoBreakdown(new DrizzleInvoiceRepository(handle.db));
  });

  it("fakturans affärsroll sparas och läses tillbaka (#1933)", async () => {
    await assertPurpose(new DrizzleInvoiceRepository(handle.db));
  });

  it("getByIdWithLedger hämtar betalningar", async () => {
    const db = handle.db;
    const id = uuidv7();
    await db.insert(invoices).values(inv({ id }));
    await db.insert(payments).values({
      id: uuidv7(), invoiceId: id, amount: 7_500, paidAt: new Date(), recordedById: uuidv7(), version: 1,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const ledger = await new DrizzleInvoiceRepository(handle.db).getByIdWithLedger(asId<"InvoiceId">(id));
    expect(ledger?.payments).toHaveLength(1);
    expect(ledger?.payments[0]!.amount).toBe(7_500);
  });

  it("getByIdInOrg org-scopar via join mot matters", async () => {
    const db = handle.db;
    const id = uuidv7();
    const mId = uuidv7();
    const org = uuidv7(); // uuid-kolumn → måste vara giltig UUID
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.insert(matters).values({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T", version: 1 } as any);
    await db.insert(invoices).values(inv({ id, matterId: mId }));
    const repo = new DrizzleInvoiceRepository(handle.db);
    expect(await repo.getByIdInOrg(asId<"InvoiceId">(id), asId<"OrganizationId">(org))).toMatchObject({ id });
    expect(await repo.getByIdInOrg(asId<"InvoiceId">(id), asId<"OrganizationId">(uuidv7()))).toBeNull();
  });

  it("getByIdWithRelations hämtar huvudrelationerna (with-query)", async () => {
    const db = handle.db;
    const id = uuidv7();
    const mId = uuidv7();
    const org = uuidv7();
    const userId = uuidv7();
    const planId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(users).values(v({ id: userId, organizationId: org, email: "a@x", name: "Anna" }));
    await db.insert(invoices).values(inv({ id, matterId: mId }) as never);
    await db.insert(payments).values(v({ id: uuidv7(), invoiceId: id, amount: 400, paidAt: new Date(), recordedById: userId }));
    await db.insert(writeOffs).values(v({ id: uuidv7(), invoiceId: id, amount: 100, writtenOffAt: new Date(), recordedById: userId }));
    await db.insert(paymentPlans).values(v({ id: planId, invoiceId: id, monthlyAmount: 100, dayOfMonth: 15, startDate: new Date(), status: "ACTIVE" }));
    await db.insert(paymentPlanReminders).values(v({ id: uuidv7(), planId, dueMonth: "2026-06", type: "DUE", sentAt: new Date() }));
    await db.insert(timeEntries).values(v({ id: uuidv7(), userId, matterId: mId, invoiceId: id, date: new Date(), minutes: 60, description: "x", hourlyRate: 1000 }));
    await db.insert(expenses).values(v({ id: uuidv7(), userId, matterId: mId, invoiceId: id, date: new Date(), amount: 50, description: "x" }));
    await db.insert(documents).values(v({ id: uuidv7(), matterId: mId, invoiceId: id, fileName: "f.pdf", mimeType: "application/pdf", sizeBytes: 1, storagePath: "p", uploadedById: userId }));

    const repo = new DrizzleInvoiceRepository(handle.db);
    const full = await repo.getByIdWithRelations(asId<"InvoiceId">(id), asId<"OrganizationId">(org));
    expect(full?.matter?.matterNumber).toBe("2026-1");
    expect(full?.payments).toHaveLength(1);
    expect(full?.payments[0]?.recordedBy?.name).toBe("Anna");
    expect(full?.paymentPlan?.reminders).toHaveLength(1);
    expect(full?.writeOffs).toHaveLength(1);
    expect(full?.timeEntries).toHaveLength(1);
    expect(full?.expenses).toHaveLength(1);
    expect(full?.documents).toHaveLength(1);
    expect(await repo.getByIdWithRelations(asId<"InvoiceId">(id), asId<"OrganizationId">(uuidv7()))).toBeNull(); // fel org
  });

  it("getByIdFull: self-refs via sekundär-queries (aconto-avdrag + kreditnota)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const finalId = uuidv7();
    const accontoId = uuidv7();
    const creditId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: finalId, matterId: mId, invoiceType: "FINAL" }) as never);
    await db.insert(invoices).values(inv({ id: accontoId, matterId: mId, invoiceType: "ACCONTO" }) as never);
    await db.insert(invoices).values(inv({ id: creditId, matterId: mId, invoiceType: "CREDIT", creditedInvoiceId: finalId }) as never);
    await db.insert(accontoDeductions).values(v({ id: uuidv7(), finalInvoiceId: finalId, accontoInvoiceId: accontoId }));

    const full = await new DrizzleInvoiceRepository(handle.db).getByIdFull(asId<"InvoiceId">(finalId), asId<"OrganizationId">(org));
    expect(full?.accontoDeductions).toHaveLength(1);
    expect(full?.accontoDeductions[0]?.accontoInvoice?.id).toBe(accontoId);
    expect(full?.creditNote?.id).toBe(creditId);
    expect(full?.billingRuns).toEqual([]);
  });

  it("getByIdFull: körningarna som pekar på fakturan, med typ och status, utan raderade (#2357)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const invoiceId = uuidv7();
    const runId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    const run = (o: Record<string, unknown>) => v({
      matterId: mId, type: "KOSTNADSRAKNING", recipient: "DOMSTOL", status: "SENT",
      workValueOreAtRun: 100_000, proposedAmountOre: 100_000, amountOre: 100_000, invoiceId, ...o,
    });
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: invoiceId, matterId: mId, invoiceType: "FINAL" }) as never);
    await db.insert(billingRuns).values(run({ id: runId }));
    await db.insert(billingRuns).values(run({ id: uuidv7(), deletedAt: new Date() }));
    await db.insert(billingRuns).values(run({ id: uuidv7(), invoiceId: null, type: "FINAL", recipient: "KLIENT" }));

    const full = await new DrizzleInvoiceRepository(db).getByIdFull(asId<"InvoiceId">(invoiceId), asId<"OrganizationId">(org));
    expect(full?.billingRuns.map((r) => [r.id, r.type, r.status])).toEqual([[runId, "KOSTNADSRAKNING", "SENT"]]);
  });

  it("getByIdFull: körningarna bär krBillingRunId (#2360)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const invoiceId = uuidv7();
    const krId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: invoiceId, matterId: mId, invoiceType: "FINAL" }) as never);
    await db.insert(billingRuns).values(v({
      id: uuidv7(), matterId: mId, type: "FINAL", recipient: "KLIENT", status: "SENT", krBillingRunId: krId,
      workValueOreAtRun: 100_000, proposedAmountOre: 100_000, amountOre: 100_000, invoiceId,
    }));
    const full = await new DrizzleInvoiceRepository(db).getByIdFull(asId<"InvoiceId">(invoiceId), asId<"OrganizationId">(org));
    expect(full?.billingRuns.map((r) => r.krBillingRunId)).toEqual([krId]);
  });

  it("listForOrg: org-scope via join + self-ref-berikning per rad", async () => {
    const db = handle.db;
    const org = uuidv7();
    const otherOrg = uuidv7();
    const mId = uuidv7();
    const otherMatter = uuidv7();
    const finalId = uuidv7();
    const accontoId = uuidv7();
    const otherId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    const lawyerId = uuidv7();
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T", responsibleLawyerId: lawyerId }));
    await db.insert(matters).values(v({ id: otherMatter, organizationId: otherOrg, matterNumber: "2026-2", title: "U" }));
    await db.insert(invoices).values(inv({ id: finalId, matterId: mId, invoiceType: "FINAL", status: "SENT" }) as never);
    await db.insert(invoices).values(inv({ id: accontoId, matterId: mId, invoiceType: "ACCONTO", status: "PAID" }) as never);
    await db.insert(invoices).values(inv({ id: otherId, matterId: otherMatter, status: "SENT" }) as never);
    await db.insert(accontoDeductions).values(v({ id: uuidv7(), finalInvoiceId: finalId, accontoInvoiceId: accontoId }));
    await db.insert(payments).values(v({ id: uuidv7(), invoiceId: finalId, amount: 400, paidAt: new Date(), recordedById: uuidv7() }));

    const repo = new DrizzleInvoiceRepository(handle.db);
    const all = await repo.listForOrg(asId<"OrganizationId">(org));
    expect(all.map((i) => i.id).sort()).toEqual([finalId, accontoId].sort()); // annan org exkluderad
    const final = all.find((i) => i.id === finalId)!;
    expect(final.matter.matterNumber).toBe("2026-1");
    expect(final.matter.responsibleLawyerId).toBe(lawyerId); // initialerna i fakturalistan (#1728)
    expect(final.payments).toHaveLength(1);
    expect(final.accontoDeductions[0]?.accontoInvoice?.id).toBe(accontoId);
    expect((await repo.listForOrg(asId<"OrganizationId">(org), { status: "PAID" })).map((i) => i.id)).toEqual([accontoId]);
  });

  it("nextInvoiceNumber ökar sekvensen per org/år (join mot matters)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: uuidv7(), matterId: mId, invoiceNumber: "F-2026-0001" }) as never);
    await db.insert(invoices).values(inv({ id: uuidv7(), matterId: mId, invoiceNumber: "F-2026-0002" }) as never);
    const repo = new DrizzleInvoiceRepository(handle.db, () => new Date("2026-06-01T00:00:00.000Z"));
    expect(await repo.nextInvoiceNumber(asId<"OrganizationId">(org))).toBe("F-2026-0003");
    expect(await repo.nextInvoiceNumber(asId<"OrganizationId">(uuidv7()))).toBe("F-2026-0001"); // tom org → 0001
  });

  it("sumCreditNotesFor summerar |belopp| av kreditnotor (join mot matters)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const finalId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: finalId, matterId: mId, invoiceType: "FINAL" }) as never);
    await db.insert(invoices).values(inv({ id: uuidv7(), matterId: mId, invoiceType: "CREDIT", amount: -40_000, creditedInvoiceId: finalId }) as never);
    await db.insert(invoices).values(inv({ id: uuidv7(), matterId: mId, invoiceType: "CREDIT", amount: -10_000, creditedInvoiceId: finalId }) as never);

    const repo = new DrizzleInvoiceRepository(handle.db);
    expect(await repo.sumCreditNotesFor(asId<"InvoiceId">(finalId), asId<"OrganizationId">(org))).toBe(50_000);
    expect(await repo.sumCreditNotesFor(asId<"InvoiceId">(finalId), asId<"OrganizationId">(uuidv7()))).toBe(0); // fel org
  });

  it("getCreditNoteFor hittar kreditnotan (creditedInvoiceId)", async () => {
    const db = handle.db;
    const mId = uuidv7();
    const origId = uuidv7();
    const creditId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: uuidv7(), matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: origId, matterId: mId, invoiceType: "STANDARD" }) as never);
    await db.insert(invoices).values(inv({ id: creditId, matterId: mId, invoiceType: "CREDIT", amount: -100, creditedInvoiceId: origId }) as never);
    const repo = new DrizzleInvoiceRepository(handle.db);
    expect((await repo.getCreditNoteFor(asId<"InvoiceId">(origId)))?.id).toBe(creditId);
    expect(await repo.getCreditNoteFor(asId<"InvoiceId">(uuidv7()))).toBeNull();
  });

  it("listDeductibleAccontos: ACCONTO ej redan avdragna (left-join)", async () => {
    const db = handle.db;
    const mId = uuidv7();
    const acc1 = uuidv7();
    const acc2 = uuidv7();
    const finalId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: uuidv7(), matterNumber: "2026-1", title: "T" }));
    await db.insert(invoices).values(inv({ id: acc1, matterId: mId, invoiceType: "ACCONTO" }) as never);
    await db.insert(invoices).values(inv({ id: acc2, matterId: mId, invoiceType: "ACCONTO" }) as never);
    await db.insert(invoices).values(inv({ id: finalId, matterId: mId, invoiceType: "FINAL" }) as never);
    await db.insert(accontoDeductions).values(v({ id: uuidv7(), finalInvoiceId: finalId, accontoInvoiceId: acc2 }));
    const repo = new DrizzleInvoiceRepository(handle.db);
    expect((await repo.listDeductibleAccontos(asId<"MatterId">(mId), [acc1, acc2].map((i) => asId<"InvoiceId">(i)))).map((a) => a.id)).toEqual([acc1]);
  });

  it("listDeductibleAccontos: bara avdrag som gäller hindrar (#2360)", async () => {
    const db = handle.db;
    const mId = uuidv7();
    const f = deductionFixture(mId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: uuidv7(), matterNumber: "2026-1", title: "T" }));
    for (const row of f.invoiceRows) await db.insert(invoices).values(row as never);
    for (const row of f.deductionRows) await db.insert(accontoDeductions).values(v(row));
    const found = await new DrizzleInvoiceRepository(db).listDeductibleAccontos(asId<"MatterId">(mId), f.ids);
    expect(found.map((a) => a.id).sort()).toEqual(f.expected);
  });
});

/** Riktiga samtidiga anslutningar (CI:s "Repository (Postgres)"-jobb); hoppas utan PG_TEST_URL. */
const itPg = process.env.PG_TEST_URL ? it : it.skip;

describe("lockForBooking — två anslutningar mot riktig Postgres (#1453)", () => {
  let pooled: TestDbHandle | null = null;
  beforeAll(async () => { pooled = await createPooledTestDb(2); });
  afterAll(async () => { await pooled?.close(); });

  itPg("den andra bokföringen av samma faktura väntar tills den första har committat", async () => {
    if (!pooled) throw new Error("PG_TEST_URL saknas");
    const db = pooled.db;
    const id = asId<"InvoiceId">(uuidv7());
    const order: string[] = [];
    let firstHasLock: () => void = () => {};
    const locked = new Promise<void>((resolve) => { firstHasLock = resolve; });
    const first = db.transaction(async (tx) => {
      await new DrizzleInvoiceRepository(tx).lockForBooking(id);
      order.push("första låst");
      firstHasLock();
      await new Promise((r) => setTimeout(r, 200)); // "skickar till Fortnox"
      order.push("första klar");
    });
    await locked;
    const second = db.transaction(async (tx) => {
      await new DrizzleInvoiceRepository(tx).lockForBooking(id);
      order.push("andra låst");
    });
    await Promise.all([first, second]);
    expect(order).toEqual(["första låst", "första klar", "andra låst"]);
  });
});
