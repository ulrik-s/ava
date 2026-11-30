/**
 * BillingRunRepository-paritet (ADR 0020) — in-memory + Drizzle (pglite).
 * listForOrg/getByIdInOrg (join faktura+ärende) + listAccontoSent/listAccontoByIds.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest-compat";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import { billingRuns, invoices, matters } from "@/lib/server/db/schema";
import type { BillingRunRepository } from "@/lib/server/repositories/billing-run-repository";
import { DrizzleBillingRunRepository } from "@/lib/server/repositories/drizzle-billing-run-repository";
import { InMemoryBillingRunRepository } from "@/lib/server/repositories/in-memory-billing-run-repository";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { asId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import { createTestDb, type TestDbHandle } from "../db/pg-test-db";

const ORG = "44444444-4444-7444-8444-444444444444";

const run = (o: Record<string, unknown>) => ({
  type: "ACCONTO", recipient: "KLIENT", status: "SENT", workValueOreAtRun: 1000,
  proposedAmountOre: 500, amountOre: 500, deductedBillingRunIds: [], periodTo: new Date("2026-06-01"), ...o,
});

/**
 * Förordnandemålets avslut i egen kolumn (#2180): skrivs vid create, läses av
 * listForOrg och getByIdInOrg, och en körning utan avslut har null.
 */
async function assertForordnandeAvslut(repo: BillingRunRepository, org: string, mId: string): Promise<void> {
  const kr = asId<"BillingRunId">(uuidv7());
  const plain = asId<"BillingRunId">(uuidv7());
  const krRun = { type: "KOSTNADSRAKNING", recipient: "DOMSTOL", status: "PENDING_VERDICT", invoiceId: null };
  await repo.create(run({ ...krRun, id: kr, matterId: mId, forordnandeAvslut: "STRAFFORELAGGANDE" }) as never);
  await repo.create(run({ ...krRun, id: plain, matterId: mId }) as never);
  expect((await repo.getByIdInOrg(kr, asId<"OrganizationId">(org)))?.forordnandeAvslut).toBe("STRAFFORELAGGANDE");
  const list = await repo.listForOrg(asId<"OrganizationId">(org), asId<"MatterId">(mId));
  expect(list.find((r) => r.id === kr)?.forordnandeAvslut).toBe("STRAFFORELAGGANDE");
  expect(list.find((r) => r.id === plain)?.forordnandeAvslut ?? null).toBeNull();
}

/**
 * Slutregleringens koppling till kostnadsräkningen (#2358): skrivs vid create
 * och update, läses av listForOrg och getByIdInOrg; utan koppling null.
 */
async function assertKrLink(repo: BillingRunRepository, org: string, mId: string): Promise<void> {
  const kr = asId<"BillingRunId">(uuidv7());
  const payer = asId<"BillingRunId">(uuidv7());
  const client = asId<"BillingRunId">(uuidv7());
  await repo.create(run({ id: kr, matterId: mId, type: "KOSTNADSRAKNING", recipient: "DOMSTOL", invoiceId: null }) as never);
  await repo.create(run({ id: payer, matterId: mId, type: "FINAL", recipient: "DOMSTOL", krBillingRunId: kr }) as never);
  await repo.create(run({ id: client, matterId: mId, type: "FINAL", recipient: "KLIENT" }) as never);
  expect((await repo.getByIdInOrg(payer, asId<"OrganizationId">(org)))?.krBillingRunId).toBe(kr);
  expect((await repo.getByIdInOrg(client, asId<"OrganizationId">(org)))?.krBillingRunId ?? null).toBeNull();
  await repo.update(client, { krBillingRunId: kr });
  const list = await repo.listForOrg(asId<"OrganizationId">(org), asId<"MatterId">(mId));
  expect(list.filter((r) => r.krBillingRunId === kr).map((r) => r.id).sort()).toEqual([client, payer].sort());
}

describe("BillingRunRepository — in-memory", () => {
  it("listForOrg/getByIdInOrg/listAcconto*", async () => {
    const mId = uuidv7();
    const invId = uuidv7();
    const r1 = uuidv7();
    const r2 = uuidv7();
    const source = prebakeJoins({
      matters: [{ id: mId, organizationId: ORG, matterNumber: "2026-1", title: "T", paymentMethod: "RATTSSKYDD" }],
      invoices: [{ id: invId, matterId: mId, amount: 500, status: "DRAFT", invoiceNumber: "F-1" }],
      billingRuns: [
        run({ id: r1, matterId: mId, invoiceId: invId, type: "ACCONTO", status: "SENT" }),
        run({ id: r2, matterId: mId, invoiceId: null, type: "FINAL", status: "SENT" }),
      ],
    });
    const repo = new InMemoryBillingRunRepository(new LocalStore(source, async () => {}));

    const list = await repo.listForOrg(asId<"OrganizationId">(ORG));
    expect(list).toHaveLength(2);
    expect(list.find((r) => r.id === r1)!.invoice?.invoiceNumber).toBe("F-1");
    expect(await repo.listForOrg(asId<"OrganizationId">(ORG), asId<"MatterId">(mId))).toHaveLength(2);
    expect(await repo.listForOrg(asId<"OrganizationId">(uuidv7()))).toHaveLength(0);

    const detail = await repo.getByIdInOrg(asId<"BillingRunId">(r1), asId<"OrganizationId">(ORG));
    expect(detail?.matter?.paymentMethod).toBe("RATTSSKYDD");
    expect(detail?.invoice?.amount).toBe(500);
    expect(await repo.getByIdInOrg(asId<"BillingRunId">(r1), asId<"OrganizationId">(uuidv7()))).toBeNull();

    expect((await repo.listAccontoSent(asId<"MatterId">(mId))).map((r) => r.id)).toEqual([r1]);
    expect((await repo.listAccontoByIds(asId<"MatterId">(mId), [asId<"BillingRunId">(r1), asId<"BillingRunId">(r2)])).map((r) => r.id)).toEqual([r1]); // r2 = FINAL filtreras
    expect(await repo.listAccontoByIds(asId<"MatterId">(mId), [])).toHaveLength(0);
  });

  it("förordnandemålets avslut skrivs och läses tillbaka (#2180)", async () => {
    const mId = uuidv7();
    const source = prebakeJoins({
      matters: [{ id: mId, organizationId: ORG, matterNumber: "2026-2", title: "F", paymentMethod: "OFFENTLIGT_UPPDRAG" }],
      invoices: [], billingRuns: [],
    });
    await assertForordnandeAvslut(new InMemoryBillingRunRepository(new LocalStore(source, async () => {})), ORG, mId);
  });

  it("slutregleringens koppling till kostnadsräkningen skrivs och läses tillbaka (#2358)", async () => {
    const mId = uuidv7();
    const source = prebakeJoins({
      matters: [{ id: mId, organizationId: ORG, matterNumber: "2026-3", title: "R", paymentMethod: "RATTSHJALP" }],
      invoices: [], billingRuns: [],
    });
    await assertKrLink(new InMemoryBillingRunRepository(new LocalStore(source, async () => {})), ORG, mId);
  });
});

describe("BillingRunRepository — Drizzle (pglite)", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  it("listForOrg/getByIdInOrg/listAcconto*", async () => {
    const db = handle.db;
    const org = uuidv7();
    const mId = uuidv7();
    const invId = uuidv7();
    const r1 = uuidv7();
    const r2 = uuidv7();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(matters).values(v({ id: mId, organizationId: org, matterNumber: "2026-1", title: "T", paymentMethod: "RATTSSKYDD" }));
    await db.insert(invoices).values(v({ id: invId, matterId: mId, amount: 500, status: "DRAFT", invoiceNumber: "F-1", invoiceDate: new Date() }));
    await db.insert(billingRuns).values(v(run({ id: r1, matterId: mId, invoiceId: invId, type: "ACCONTO", status: "SENT" })));
    await db.insert(billingRuns).values(v(run({ id: r2, matterId: mId, invoiceId: null, type: "FINAL", status: "SENT" })));
    const repo = new DrizzleBillingRunRepository(db);

    const list = await repo.listForOrg(asId<"OrganizationId">(org));
    expect(list).toHaveLength(2);
    expect(list.find((r) => r.id === r1)!.invoice?.invoiceNumber).toBe("F-1");
    expect(await repo.listForOrg(asId<"OrganizationId">(org), asId<"MatterId">(mId))).toHaveLength(2);
    expect(await repo.listForOrg(asId<"OrganizationId">(uuidv7()))).toHaveLength(0);

    const detail = await repo.getByIdInOrg(asId<"BillingRunId">(r1), asId<"OrganizationId">(org));
    expect(detail?.matter?.paymentMethod).toBe("RATTSSKYDD");
    expect(detail?.invoice?.amount).toBe(500);
    expect(await repo.getByIdInOrg(asId<"BillingRunId">(r1), asId<"OrganizationId">(uuidv7()))).toBeNull();

    expect((await repo.listAccontoSent(asId<"MatterId">(mId))).map((r) => r.id)).toEqual([r1]);
    expect((await repo.listAccontoByIds(asId<"MatterId">(mId), [asId<"BillingRunId">(r1), asId<"BillingRunId">(r2)])).map((r) => r.id)).toEqual([r1]);
    expect(await repo.listAccontoByIds(asId<"MatterId">(mId), [])).toHaveLength(0);
  });

  it("förordnandemålets avslut skrivs och läses tillbaka (#2180)", async () => {
    const org = uuidv7();
    const mId = uuidv7();
    await handle.db.insert(matters).values({ id: asId<"MatterId">(mId), organizationId: asId<"OrganizationId">(org), matterNumber: "2026-2", title: "F", paymentMethod: "OFFENTLIGT_UPPDRAG" });
    await assertForordnandeAvslut(new DrizzleBillingRunRepository(handle.db), org, mId);
  });

  it("slutregleringens koppling till kostnadsräkningen skrivs och läses tillbaka (#2358)", async () => {
    const org = uuidv7();
    const mId = uuidv7();
    await handle.db.insert(matters).values({ id: asId<"MatterId">(mId), organizationId: asId<"OrganizationId">(org), matterNumber: "2026-3", title: "R", paymentMethod: "RATTSHJALP" });
    await assertKrLink(new DrizzleBillingRunRepository(handle.db), org, mId);
  });
});
