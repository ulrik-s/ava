/**
 * Poster som en kostnadsräkning låste felaktigt när fakturan skapades (#2356)
 * — SAMMA scenarier mot minnesrepona och Drizzle-repona (kontraktet, #1249).
 *
 * Felaktigt låst: fryst av en KOSTNADSRAKNING-körning med faktura, utan egen
 * faktura, och fryst efter inskicket (`periodTo`). Kostnadsräkningens egna
 * poster (`frozenAt` = `periodTo`), prutningsutlägget (har `invoiceId`), en
 * kostnadsräkning utan faktura, en slutfaktura, raderade poster och en annan
 * byrås poster rörs inte. En kostnadsräkning utan `periodTo` rapporteras med
 * `periodTo: null`.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest-compat";
import type { Repositories } from "@/lib/server/repositories/repositories";
import { asId, type BillingRunId, type InvoiceId, type MatterId, type OrganizationId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import { DRIZZLE_NAME, openDrizzleRepos, openInMemoryRepos, type OpenRepos } from "./contract-backends";

/** Inskicket, och fakturans tidpunkt (då v0.7.83 frös resten av arbetet). */
const submitted = new Date("2026-10-01T08:00:00.000Z");
const invoiced = new Date("2026-11-20T08:00:00.000Z");

interface World {
  org: OrganizationId; matter: MatterId; user: string;
  invoice: InvoiceId; kr: BillingRunId; krNoPeriod: BillingRunId; krNoInvoice: BillingRunId; final: BillingRunId;
}

async function makeWorld(repos: Repositories): Promise<World> {
  const w: World = {
    org: asId(uuidv7()), matter: asId(uuidv7()), user: uuidv7(), invoice: asId(uuidv7()),
    kr: asId(uuidv7()), krNoPeriod: asId(uuidv7()), krNoInvoice: asId(uuidv7()), final: asId(uuidv7()),
  };
  await repos.users.create({ id: w.user, organizationId: w.org, email: `${w.user}@byra.se`, name: "Lena", role: "LAWYER" } as never);
  await repos.matters.create({ id: w.matter, organizationId: w.org, matterNumber: "2026-2356", title: "Lås upp", status: "ACTIVE" } as never);
  await repos.invoices.create({ id: w.invoice, matterId: w.matter, amount: 100_000, invoiceDate: invoiced, status: "SENT" } as never);
  const run = { matterId: w.matter, recipient: "DOMSTOL", status: "INVOICED", workValueOreAtRun: 1, proposedAmountOre: 1, amountOre: 1, deductedBillingRunIds: [] };
  await repos.billingRuns.create({ id: w.kr, ...run, type: "KOSTNADSRAKNING", reference: "KR-2026-0001", invoiceId: w.invoice, periodTo: submitted } as never);
  await repos.billingRuns.create({ id: w.krNoPeriod, ...run, type: "KOSTNADSRAKNING", reference: "KR-2026-0002", invoiceId: w.invoice, periodTo: null } as never);
  await repos.billingRuns.create({ id: w.krNoInvoice, ...run, type: "KOSTNADSRAKNING", reference: "KR-2026-0003", invoiceId: null, periodTo: submitted } as never);
  await repos.billingRuns.create({ id: w.final, ...run, type: "FINAL", recipient: "KLIENT", invoiceId: w.invoice, periodTo: submitted } as never);
  return w;
}

/** Fallen: postens låsfält, och om den ska listas. */
interface Case { name: string; lock: (w: World) => Record<string, unknown>; listed: (w: World) => BillingRunId | null; deleted?: boolean }

const CASES: readonly Case[] = [
  { name: "B: fryst efter inskicket", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.kr }), listed: (w) => w.kr },
  { name: "A: kostnadsräkningens egen post", lock: (w) => ({ frozenAt: submitted, frozenByBillingRunId: w.kr }), listed: () => null },
  { name: "prutning: har faktura", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.kr, invoiceId: w.invoice }), listed: () => null },
  { name: "kostnadsräkning utan periodTo", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.krNoPeriod }), listed: (w) => w.krNoPeriod },
  { name: "kostnadsräkning utan faktura", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.krNoInvoice }), listed: () => null },
  { name: "slutfaktura", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.final }), listed: () => null },
  { name: "raderad", lock: (w) => ({ frozenAt: invoiced, frozenByBillingRunId: w.kr }), listed: () => null, deleted: true },
  { name: "olåst", lock: () => ({}), listed: () => null },
];

const ROWS = {
  timeEntries: (w: World) => ({ userId: w.user, matterId: w.matter, date: submitted, minutes: 30, description: "Samtal", hourlyRate: 150_000 }),
  expenses: (w: World) => ({ userId: w.user, matterId: w.matter, date: submitted, amount: 10_000, description: "Resa", billable: true }),
} as const;

const BACKENDS: ReadonlyArray<{ name: string; open: () => Promise<OpenRepos> }> = [
  { name: "in-memory", open: () => Promise.resolve(openInMemoryRepos()) },
  { name: DRIZZLE_NAME, open: () => openDrizzleRepos() },
];

/** Skapa fallens poster; svarar med id:na i samma ordning. */
async function seed(repos: Repositories, kind: keyof typeof ROWS, w: World): Promise<string[]> {
  const ids = CASES.map(() => uuidv7());
  for (const [i, c] of CASES.entries()) {
    const id = ids[i] ?? "";
    await repos[kind].create({ id: asId(id), ...ROWS[kind](w), ...c.lock(w) } as never);
    if (c.deleted) await repos[kind].softDelete(asId(id));
  }
  return ids;
}

/** Listans rader, jämförbara mellan backends och sorterade på id. */
async function listed(repos: Repositories, kind: keyof typeof ROWS, org: OrganizationId): Promise<unknown[]> {
  const rows = await repos[kind].listMislockedByKostnadsrakning(org);
  return rows
    .map((r) => ({ id: String(r.id), billingRunId: r.billingRunId, reference: r.reference, periodTo: r.periodTo?.getTime() ?? null }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

for (const backend of BACKENDS) {
  describe(`felaktigt låsta poster — ${backend.name}`, () => {
    let repos: Repositories;
    let close: () => Promise<void> = async () => {};
    beforeAll(async () => { ({ repos, close } = await backend.open()); });
    afterAll(async () => { await close(); });

    for (const kind of ["timeEntries", "expenses"] as const) {
      it(`${kind}: listar bara B och posterna i kostnadsräkningen utan periodTo, i byrån`, async () => {
        const w = await makeWorld(repos);
        const other = await makeWorld(repos);
        const ids = await seed(repos, kind, w);
        await seed(repos, kind, other);
        const ref = { [w.kr]: "KR-2026-0001", [w.krNoPeriod]: "KR-2026-0002" };
        const expected = CASES.flatMap((c, i) => {
          const run = c.listed(w);
          return run === null ? [] : [{ id: ids[i], billingRunId: run, reference: ref[run], periodTo: run === w.kr ? submitted.getTime() : null }];
        }).sort((a, b) => String(a.id).localeCompare(String(b.id)));
        expect(await listed(repos, kind, w.org)).toEqual(expected);
      });

      it(`${kind}: unfreezeByIds tömmer frysningen bara på poster utan faktura, och är idempotent`, async () => {
        const w = await makeWorld(repos);
        const ids = await seed(repos, kind, w);
        const [b, a, prutning] = ids.map((id) => asId(id));
        await repos[kind].unfreezeByIds([b, prutning] as never);
        expect(await repos[kind].getById(b as never)).toMatchObject({ frozenAt: null, frozenByBillingRunId: null });
        expect(await repos[kind].getById(prutning as never)).toMatchObject({ frozenByBillingRunId: w.kr, invoiceId: w.invoice });
        expect(await repos[kind].getById(a as never)).toMatchObject({ frozenByBillingRunId: w.kr });
        expect((await listed(repos, kind, w.org)).map((r) => (r as { billingRunId: string }).billingRunId)).toEqual([w.krNoPeriod]);
        expect((await repos[kind].listUnfrozenForMatter(w.matter)).map((r) => String(r.id))).toContain(b);
        await repos[kind].unfreezeByIds([]);
        await repos[kind].unfreezeByIds([b] as never);
        expect(await repos[kind].getById(b as never)).toMatchObject({ frozenAt: null, frozenByBillingRunId: null });
      });
    }
  });
}
