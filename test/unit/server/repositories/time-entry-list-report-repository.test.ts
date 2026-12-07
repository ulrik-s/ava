/**
 * TimeEntryRepository list/report-paritet (ADR 0020) — in-memory + Drizzle (pglite).
 * listForOrg (count+summa) + getByIdInOrg + listForReport (KLIENT-kontakt).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest-compat";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import { contacts, matterContacts, matters, timeEntries, users } from "@/lib/server/db/schema";
import { DrizzleTimeEntryRepository } from "@/lib/server/repositories/drizzle-time-entry-repository";
import { InMemoryTimeEntryRepository } from "@/lib/server/repositories/in-memory-time-entry-repository";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { asId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import { createTestDb, type TestDbHandle } from "../db/pg-test-db";

describe("TimeEntryRepository list/report — in-memory", () => {
  it("listForOrg (summa minuter) + getByIdInOrg + listForReport (KLIENT)", async () => {
    const mId = uuidv7();
    const mTyped = uuidv7();
    const userId = uuidv7();
    const cId = uuidv7();
    const t1 = uuidv7();
    const source = prebakeJoins({
      matters: [
        { id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "T" },
        { id: mTyped, organizationId: "org-1", matterNumber: "2026-2", title: "T", matterType: "LVU" },
      ],
      users: [{ id: userId, name: "Anna", hourlyRate: 1000 }],
      contacts: [{ id: cId, organizationId: "org-1", name: "Klient AB" }],
      matterContacts: [{ id: uuidv7(), matterId: mId, contactId: cId, role: "KLIENT" }],
      timeEntries: [
        { id: t1, userId, matterId: mId, minutes: 60, billable: true, date: new Date("2026-06-02") },
        { id: uuidv7(), userId, matterId: mId, minutes: 30, billable: false, date: new Date("2026-06-03") },
        { id: uuidv7(), userId, matterId: mTyped, minutes: 15, billable: true, date: new Date("2026-05-01") },
      ],
    });
    const repo = new InMemoryTimeEntryRepository(new LocalStore(source, async () => {}));

    const list = await repo.listForOrg(asId<"OrganizationId">("org-1"), { page: 1, pageSize: 50 });
    expect(list.total).toBe(3);
    expect(list.totalMinutes).toBe(105);
    expect(list.entries[0]?.matter).toMatchObject({ id: mId, matterNumber: "2026-1", title: "T", matterType: null });
    expect(list.entries[2]?.matter).toMatchObject({ id: mTyped, matterNumber: "2026-2", title: "T", matterType: "LVU" });
    expect(await repo.getByIdInOrg(asId<"TimeEntryId">(t1), asId<"OrganizationId">("org-1"))).toMatchObject({ id: t1 });
    expect(await repo.getByIdInOrg(asId<"TimeEntryId">(t1), asId<"OrganizationId">("org-2"))).toBeNull();

    const report = await repo.listForReport(asId<"OrganizationId">("org-1"), { from: new Date("2026-06-01"), to: new Date("2026-06-30") });
    expect(report).toHaveLength(2);
    expect(report[0]?.matter?.contacts[0]?.contact.name).toBe("Klient AB");
  });
});

describe("TimeEntryRepository list/report — Drizzle (pglite)", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  it("listForOrg + getByIdInOrg + listForReport (KLIENT via subquery)", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const userId = uuidv7();
    const cId = uuidv7();
    const t1 = uuidv7();
    const mTyped = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(matters).values(v({ id: mTyped, organizationId: org, matterNumber: "2026-2", title: "T", matterType: "LVU" }));
    await db.insert(users).values(v({ id: userId, organizationId: org, email: "a@x", name: "Anna", hourlyRates: { ARBETE: 1000 } }));
    await db.insert(contacts).values(v({ id: cId, organizationId: org, name: "Klient AB", contactType: "COMPANY" }));
    await db.insert(matterContacts).values(v({ id: uuidv7(), matterId: mId, contactId: cId, role: "KLIENT" }));
    await db.insert(timeEntries).values(v({ id: t1, userId, matterId: mId, minutes: 60, description: "a", hourlyRate: 1000, date: new Date("2026-06-02") }));
    await db.insert(timeEntries).values(v({ id: uuidv7(), userId, matterId: mId, minutes: 30, description: "b", hourlyRate: 1000, date: new Date("2026-06-03") }));
    await db.insert(timeEntries).values(v({ id: uuidv7(), userId, matterId: mTyped, minutes: 15, description: "c", hourlyRate: 1000, date: new Date("2026-05-01") }));
    const repo = new DrizzleTimeEntryRepository(handle.db);

    const list = await repo.listForOrg(asId<"OrganizationId">(org), { page: 1, pageSize: 50 });
    expect(list.total).toBe(3);
    expect(list.totalMinutes).toBe(105);
    expect(list.entries[0]?.matter).toEqual({ id: mId, matterNumber: "2026-1", title: "T", matterType: null });
    expect(list.entries[2]?.matter).toEqual({ id: mTyped, matterNumber: "2026-2", title: "T", matterType: "LVU" });
    expect(await repo.getByIdInOrg(asId<"TimeEntryId">(t1), asId<"OrganizationId">(org))).toMatchObject({ id: t1 });
    expect(await repo.getByIdInOrg(asId<"TimeEntryId">(t1), asId<"OrganizationId">(uuidv7()))).toBeNull();

    const report = await repo.listForReport(asId<"OrganizationId">(org), { from: new Date("2026-06-01"), to: new Date("2026-06-30") });
    expect(report).toHaveLength(2);
    expect(report[0]?.matter?.contacts[0]?.contact.name).toBe("Klient AB");
  });
});

describe("TimeEntryRepository coverageUsageForMatter(s) — täcknings-tak (#793)", () => {
  it("in-memory: summerar debiterbara minuter + arvode-värde, batchat per ärende", async () => {
    const mA = uuidv7(), mB = uuidv7(), userId = uuidv7();
    const source = prebakeJoins({
      matters: [
        { id: mA, organizationId: "org-1", matterNumber: "2026-1", title: "A" },
        { id: mB, organizationId: "org-1", matterNumber: "2026-2", title: "B" },
      ],
      users: [{ id: userId, name: "Anna", hourlyRate: 250000 }],
      timeEntries: [
        // mA: 90 min @ 2500 kr/h = 375000 öre (debiterbar) + 60 min ej debiterbar (räknas ej)
        { id: uuidv7(), userId, matterId: mA, minutes: 90, hourlyRate: 250000, billable: true, date: new Date("2026-06-02") },
        { id: uuidv7(), userId, matterId: mA, minutes: 60, hourlyRate: 250000, billable: false, date: new Date("2026-06-03") },
        // mB: 120 min @ 2500 = 500000 öre
        { id: uuidv7(), userId, matterId: mB, minutes: 120, hourlyRate: 250000, billable: true, date: new Date("2026-06-04") },
      ],
    });
    const repo = new InMemoryTimeEntryRepository(new LocalStore(source, async () => {}));

    const single = await repo.coverageUsageForMatter(asId<"MatterId">(mA));
    expect(single).toEqual({ billableMinutes: 90, billableValueOre: 375000 });

    const batch = await repo.coverageUsageForMatters([asId<"MatterId">(mA), asId<"MatterId">(mB)]);
    expect(batch[mA]).toEqual({ billableMinutes: 90, billableValueOre: 375000 });
    expect(batch[mB]).toEqual({ billableMinutes: 120, billableValueOre: 500000 });
  });

  it("in-memory: rådgivningstimmen (låst direkt mot faktura) räknas inte mot taket; KR-frysta poster gör (#1210)", async () => {
    const mId = uuidv7(), userId = uuidv7();
    const source = prebakeJoins({
      matters: [{ id: mId, organizationId: "org-1", matterNumber: "2026-1", title: "A" }],
      users: [{ id: userId, name: "Anna" }],
      timeEntries: [
        { id: uuidv7(), userId, matterId: mId, minutes: 390, hourlyRate: 162600, billable: true, date: new Date("2026-06-02") },
        { id: uuidv7(), userId, matterId: mId, minutes: 60, hourlyRate: 162600, billable: true, date: new Date("2026-06-01"), frozenAt: new Date("2026-06-01") },
        { id: uuidv7(), userId, matterId: mId, minutes: 42, hourlyRate: 148700, billable: true, date: new Date("2026-06-03"), frozenAt: new Date("2026-06-10"), frozenByBillingRunId: uuidv7() },
      ],
    });
    const repo = new InMemoryTimeEntryRepository(new LocalStore(source, async () => {}));
    const expected = { billableMinutes: 432, billableValueOre: 1_056_900 + 104_090 };
    expect(await repo.coverageUsageForMatter(asId<"MatterId">(mId))).toEqual(expected);
    expect((await repo.coverageUsageForMatters([asId<"MatterId">(mId)]))[mId]).toEqual(expected);
  });
});

describe("TimeEntryRepository coverageUsageForMatter(s) — Drizzle (pglite, #1210)", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  it("rådgivningstimmen (frozenAt utan körning) räknas inte mot taket", async () => {
    const db = handle.db;
    const org = uuidv7(), mId = uuidv7(), userId = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T" }));
    await db.insert(users).values(v({ id: userId, organizationId: org, email: "a@x", name: "Anna" }));
    await db.insert(timeEntries).values(v({ id: uuidv7(), userId, matterId: mId, minutes: 390, description: "arbete", hourlyRate: 162600, billable: true, date: new Date("2026-06-02") }));
    await db.insert(timeEntries).values(v({ id: uuidv7(), userId, matterId: mId, minutes: 60, description: "Rådgivning", hourlyRate: 162600, billable: true, date: new Date("2026-06-01"), frozenAt: new Date("2026-06-01") }));
    const repo = new DrizzleTimeEntryRepository(handle.db);
    const expected = { billableMinutes: 390, billableValueOre: 1_056_900 };
    expect(await repo.coverageUsageForMatter(asId<"MatterId">(mId))).toEqual(expected);
    expect((await repo.coverageUsageForMatters([asId<"MatterId">(mId)]))[mId]).toEqual(expected);
  });
});

describe("TimeEntryRepository latestEntryAtForMatters (#2100) — in-memory + Drizzle", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  /** A: senast registrerad sent (6/20) för en post daterad 6/1; en ej debiterbar 6/10; en raderad 7/1. B utan poster. */
  const mA = uuidv7(), mB = uuidv7(), mC = uuidv7(), userId = uuidv7();
  const rows = [
    { id: uuidv7(), userId, matterId: mA, minutes: 60, hourlyRate: 1000, billable: true, description: "a", date: new Date("2026-06-01T08:00:00Z"), createdAt: new Date("2026-06-20T08:00:00Z") },
    { id: uuidv7(), userId, matterId: mA, minutes: 30, hourlyRate: 1000, billable: false, description: "b", date: new Date("2026-06-10T08:00:00Z"), createdAt: new Date("2026-06-10T08:00:00Z") },
    { id: uuidv7(), userId, matterId: mA, minutes: 30, hourlyRate: 1000, billable: true, description: "c", date: new Date("2026-07-01T08:00:00Z"), createdAt: new Date("2026-07-01T08:00:00Z"), deletedAt: new Date("2026-07-02T08:00:00Z") },
    { id: uuidv7(), userId, matterId: mC, minutes: 30, hourlyRate: 1000, billable: false, description: "d", date: new Date("2026-08-05T08:00:00Z"), createdAt: new Date("2026-08-01T08:00:00Z") },
  ];
  const expected = { [mA]: new Date("2026-06-20T08:00:00Z"), [mC]: new Date("2026-08-05T08:00:00Z") };
  const ids = [mA, mB, mC].map((id) => asId<"MatterId">(id));

  it("in-memory: det senare av arbetsdatum och registrering, raderade och ärenden utan poster utelämnas", async () => {
    const source = prebakeJoins({
      matters: [mA, mB, mC].map((id) => ({ id, organizationId: "org-1", matterNumber: id, title: "T" })),
      users: [{ id: userId, name: "Anna" }],
      timeEntries: rows,
    });
    const repo = new InMemoryTimeEntryRepository(new LocalStore(source, async () => {}));
    expect(await repo.latestEntryAtForMatters(ids)).toEqual(expected);
    expect(await repo.latestEntryAtForMatters([asId<"MatterId">(mA)])).toEqual({ [mA]: expected[mA] });
    expect(await repo.latestEntryAtForMatters([])).toEqual({});
  });

  it("Drizzle: samma svar", async () => {
    const db = handle.db;
    const org = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    for (const id of [mA, mB, mC]) await db.insert(matters).values(v({ id, organizationId: org, matterNumber: id, title: "T" }));
    await db.insert(users).values(v({ id: userId, organizationId: org, email: "b@x", name: "Anna" }));
    for (const r of rows) await db.insert(timeEntries).values(v(r));
    const repo = new DrizzleTimeEntryRepository(handle.db);
    expect(await repo.latestEntryAtForMatters(ids)).toEqual(expected);
    expect(await repo.latestEntryAtForMatters([])).toEqual({});
  });
});
