/**
 * Drizzle `TimeEntryRepository` (ADR 0020) — server-impl. Ärver bas-CRUD;
 * `listUnbilled` hämtar valda olåsta poster (`unlockedWhere`, #1862), `flagBilled` bulk-sätter invoiceId.
 *
 * `timeEntries`-kolumnerna är brandade (#562) → `select({ te: timeEntries })` bär
 * branded id:n och projektionernas \`...r.te\`-spread är typad (ingen \`as object\`).
 * Query-params brandas vid gränsen med \`asId\` (en typad tag, inte en dubbel-cast).
 * Kvarvarande \`as string\`/\`as Date\` på join-fälten är enkla narrowing-castar av
 * leftJoin-nullbara select-värden, inte \`as unknown as\`.
 */

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { timeEntryValueOre } from "@/lib/shared/billing/whole-kronor";
import type { TimeEntry } from "@/lib/shared/schemas/billing";
import { asId, type BillingRunId, type InvoiceId, type MatterId, type OrganizationId, type TimeEntryId, type UserId } from "@/lib/shared/schemas/ids";
import type { InvoiceRelease } from "@/lib/shared/time-entry-lock";
import { billingRuns, matters, timeEntries, users } from "../db/schema";
import type { AppDb } from "../db/types";
import { mislockedByKostnadsrakningWhere, releaseInvoiceWhere, unlockedWhere } from "./billing-lock-sql";
import { DrizzleRepository, versionedTable } from "./drizzle-repository";
import { matterOrg } from "./matter-org";
import type {
  LawyerReportTimeEntry, MislockedEntry, TimeEntryListFilter, TimeEntryListResult, TimeEntryListRow,
  TimeEntryReportFilter, TimeEntryReportRow, TimeEntryRepository,
} from "./time-entry-repository";

/** Räknas mot täckningstaket (#1210): allt utom rådgivningstimmen (låst direkt
 *  mot en faktura, utan körning). Samma regel som `isInvoicedOutsideCoverage`. */
function countsTowardCoverage() {
  return or(isNull(timeEntries.frozenAt), isNotNull(timeEntries.frozenByBillingRunId));
}

/** Org-scopat where för `listForOrg` (utbruten för komplexitet ≤8). */
function listWhere(organizationId: OrganizationId, opts: TimeEntryListFilter) {
  return and(
    eq(matters.organizationId, organizationId),
    isNull(timeEntries.deletedAt),
    opts.matterId ? eq(timeEntries.matterId, opts.matterId) : undefined,
    opts.userId ? eq(timeEntries.userId, opts.userId) : undefined,
    opts.from ? gte(timeEntries.date, opts.from) : undefined,
    opts.to ? lte(timeEntries.date, opts.to) : undefined,
  );
}

export class DrizzleTimeEntryRepository extends DrizzleRepository<TimeEntry> implements TimeEntryRepository {
  constructor(db: AppDb, now: () => Date = () => new Date()) {
    super(db, versionedTable(timeEntries), now);
  }

  /** time_entries saknar org-kolumn → härled via ärendet (#528/#632) så change_log/pull funkar. */
  protected override resolveOrg(row: unknown): Promise<string | undefined> {
    return matterOrg(this.db, (row as { matterId?: MatterId }).matterId);
  }

  async listForOrg(organizationId: OrganizationId, opts: TimeEntryListFilter): Promise<TimeEntryListResult> {
    const where = listWhere(organizationId, opts);
    const base = this.db.select({
      te: timeEntries,
      uId: users.id, uName: users.name,
      mId: matters.id, mNum: matters.matterNumber, mTitle: matters.title, mType: matters.matterType,
    }).from(timeEntries).innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .leftJoin(users, eq(timeEntries.userId, users.id));
    const rows = await base.where(where).orderBy(desc(timeEntries.date))
      .limit(opts.pageSize).offset((opts.page - 1) * opts.pageSize);
    const [agg] = await this.db
      .select({ total: sql<number>`count(*)`, sum: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)` })
      .from(timeEntries).innerJoin(matters, eq(timeEntries.matterId, matters.id)).where(where);
    return {
      entries: rows.map((r): TimeEntryListRow => ({
        ...r.te,
        user: r.uId ? { id: asId<"UserId">(r.uId), name: r.uName ?? "" } : null,
        matter: { id: r.mId, matterNumber: r.mNum, title: r.mTitle, matterType: r.mType },
        invoice: null,
      })),
      total: Number(agg?.total ?? 0),
      totalMinutes: Number(agg?.sum ?? 0),
    };
  }

  async getByIdInOrg(id: TimeEntryId, organizationId: OrganizationId): Promise<TimeEntry | null> {
    const rows = await this.db
      .select({ te: timeEntries }).from(timeEntries)
      .innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .where(and(eq(timeEntries.id, id), eq(matters.organizationId, organizationId), isNull(timeEntries.deletedAt)))
      .limit(1);
    return rows[0]?.te ?? null;
  }

  async listForReport(organizationId: OrganizationId, filter: TimeEntryReportFilter): Promise<TimeEntryReportRow[]> {
    const klient = sql<string | null>`(select c.name from matter_contacts mc join contacts c on mc.contact_id = c.id where mc.matter_id = ${matters.id} and mc.role = 'KLIENT' limit 1)`;
    const rows = await this.db
      .select({
        te: timeEntries, uId: users.id, uName: users.name,
        mId: matters.id, mNum: matters.matterNumber, mTitle: matters.title, klient,
      })
      .from(timeEntries)
      .innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .leftJoin(users, eq(timeEntries.userId, users.id))
      .where(and(
        eq(matters.organizationId, organizationId),
        isNull(timeEntries.deletedAt),
        gte(timeEntries.date, filter.from),
        lte(timeEntries.date, filter.to),
        filter.matterId ? eq(timeEntries.matterId, filter.matterId) : undefined,
        filter.userIds && filter.userIds.length > 0
          ? inArray(timeEntries.userId, filter.userIds)
          : filter.userId ? eq(timeEntries.userId, filter.userId) : undefined,
      ))
      .orderBy(asc(timeEntries.userId), asc(timeEntries.date));
    return rows.map((r): TimeEntryReportRow => ({
      ...r.te,
      user: { id: asId<"UserId">(r.uId ?? ""), name: r.uName ?? "" },
      matter: {
        id: r.mId, matterNumber: r.mNum, title: r.mTitle,
        contacts: r.klient ? [{ contact: { name: r.klient } }] : [],
      },
    }));
  }

  async listUnbilled(matterId: MatterId, ids: TimeEntryId[]): Promise<TimeEntry[]> {
    if (!ids.length) return [];
    return await this.db
      .select().from(timeEntries)
      .where(and(inArray(timeEntries.id, ids), eq(timeEntries.matterId, matterId), unlockedWhere(timeEntries)));
  }

  async flagBilled(ids: TimeEntryId[], invoiceId: InvoiceId): Promise<void> {
    if (!ids.length) return;
    await this.updateWhere(inArray(timeEntries.id, ids), { invoiceId });
  }

  async listUnfrozenForMatter(matterId: MatterId): Promise<TimeEntry[]> {
    const rows = await this.db
      .select().from(timeEntries)
      .where(and(eq(timeEntries.matterId, matterId), unlockedWhere(timeEntries)))
      .orderBy(asc(timeEntries.date));
    return rows;
  }

  async listByBillingRun(billingRunId: BillingRunId): Promise<TimeEntry[]> {
    return await this.db
      .select().from(timeEntries)
      .where(and(eq(timeEntries.frozenByBillingRunId, billingRunId), isNull(timeEntries.deletedAt)))
      .orderBy(asc(timeEntries.date));
  }

  async listByInvoice(invoiceId: InvoiceId): Promise<TimeEntry[]> {
    return await this.db
      .select().from(timeEntries)
      .where(and(eq(timeEntries.invoiceId, invoiceId), isNull(timeEntries.deletedAt)))
      .orderBy(asc(timeEntries.date));
  }

  async coverageUsageForMatter(matterId: MatterId): Promise<{ billableMinutes: number; billableValueOre: number }> {
    const rows = await this.db
      .select({ minutes: timeEntries.minutes, hourlyRate: timeEntries.hourlyRate })
      .from(timeEntries)
      .where(and(eq(timeEntries.matterId, matterId), eq(timeEntries.billable, true), isNull(timeEntries.deletedAt), countsTowardCoverage()));
    let billableMinutes = 0;
    let billableValueOre = 0;
    for (const r of rows) {
      billableMinutes += r.minutes;
      billableValueOre += timeEntryValueOre(r.minutes, r.hourlyRate ?? 0);
    }
    return { billableMinutes, billableValueOre };
  }

  async coverageUsageForMatters(matterIds: MatterId[]): Promise<Record<string, { billableMinutes: number; billableValueOre: number }>> {
    const out: Record<string, { billableMinutes: number; billableValueOre: number }> = {};
    if (matterIds.length === 0) return out;
    const rows = await this.db
      .select({ matterId: timeEntries.matterId, minutes: timeEntries.minutes, hourlyRate: timeEntries.hourlyRate })
      .from(timeEntries)
      .where(and(inArray(timeEntries.matterId, matterIds), eq(timeEntries.billable, true), isNull(timeEntries.deletedAt), countsTowardCoverage()));
    for (const r of rows) {
      const acc = out[r.matterId] ?? { billableMinutes: 0, billableValueOre: 0 };
      acc.billableMinutes += r.minutes;
      acc.billableValueOre += timeEntryValueOre(r.minutes, r.hourlyRate ?? 0);
      out[r.matterId] = acc;
    }
    return out;
  }

  async latestEntryAtForMatters(matterIds: MatterId[]): Promise<Record<string, Date>> {
    const out: Record<string, Date> = {};
    if (matterIds.length === 0) return out;
    const rows = await this.db
      .select({ matterId: timeEntries.matterId, latest: sql<Date | string>`max(greatest(${timeEntries.date}, ${timeEntries.createdAt}))` })
      .from(timeEntries)
      .where(and(inArray(timeEntries.matterId, matterIds), isNull(timeEntries.deletedAt)))
      .groupBy(timeEntries.matterId);
    for (const r of rows) out[r.matterId] = new Date(r.latest);
    return out;
  }

  async listForLawyerInPeriod(
    organizationId: OrganizationId, userId: UserId, from: Date, to: Date,
  ): Promise<LawyerReportTimeEntry[]> {
    const klient = sql<string | null>`(select c.name from matter_contacts mc join contacts c on mc.contact_id = c.id where mc.matter_id = ${matters.id} and mc.role = 'KLIENT' limit 1)`;
    const rows = await this.db
      .select({
        te: timeEntries,
        mId: matters.id, mNum: matters.matterNumber, mTitle: matters.title,
        mPay: matters.paymentMethod, mNote: matters.paymentMethodNote, mDecided: matters.paymentMethodDecidedAt,
        klient,
      })
      .from(timeEntries)
      .innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .where(and(
        eq(matters.organizationId, organizationId), eq(timeEntries.userId, userId),
        gte(timeEntries.date, from), lte(timeEntries.date, to), isNull(timeEntries.deletedAt),
      ))
      .orderBy(asc(timeEntries.date));
    return rows.map((r): LawyerReportTimeEntry => ({
      ...r.te,
      matter: {
        id: r.mId, matterNumber: r.mNum, title: r.mTitle,
        paymentMethod: r.mPay, paymentMethodNote: r.mNote ?? null,
        paymentMethodDecidedAt: r.mDecided ?? null,
        contacts: r.klient ? [{ contact: { name: r.klient } }] : [],
      },
    }));
  }

  async listBillableForOrg(organizationId: OrganizationId): Promise<TimeEntry[]> {
    const rows = await this.db
      .select({ te: timeEntries }).from(timeEntries)
      .innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .where(and(eq(matters.organizationId, organizationId), eq(timeEntries.billable, true), isNull(timeEntries.deletedAt)));
    return rows.map((r) => r.te);
  }

  async freezeForMatter(matterId: MatterId, billingRunId: BillingRunId, now: Date): Promise<void> {
    await this.updateWhere(and(eq(timeEntries.matterId, matterId), unlockedWhere(timeEntries)), { frozenAt: now, frozenByBillingRunId: billingRunId });
  }

  async unfreezeByBillingRun(billingRunId: BillingRunId): Promise<void> {
    // Okopplade poster låses upp helt; de som är kvar är kopplade till en
    // faktura (rådgivningstimmen, #1235) och behåller `frozenAt`.
    await this.updateWhere(
      and(eq(timeEntries.frozenByBillingRunId, billingRunId), isNull(timeEntries.invoiceId)),
      { frozenAt: null, frozenByBillingRunId: null },
    );
    await this.updateWhere(eq(timeEntries.frozenByBillingRunId, billingRunId), { frozenByBillingRunId: null });
  }

  async releaseInvoice(release: InvoiceRelease): Promise<void> {
    await releaseInvoiceWhere(timeEntries, release, (where, patch) => this.updateWhere(where, patch));
  }

  async freezeByIds(ids: TimeEntryId[], billingRunId: BillingRunId, now: Date): Promise<void> {
    if (ids.length === 0) return;
    await this.updateWhere(and(inArray(timeEntries.id, ids), unlockedWhere(timeEntries)), { frozenAt: now, frozenByBillingRunId: billingRunId });
  }

  async listMislockedByKostnadsrakning(organizationId: OrganizationId): Promise<Array<MislockedEntry<TimeEntryId>>> {
    return await this.db
      .select({ id: timeEntries.id, billingRunId: billingRuns.id, reference: billingRuns.reference, periodTo: billingRuns.periodTo })
      .from(timeEntries)
      .innerJoin(billingRuns, eq(timeEntries.frozenByBillingRunId, billingRuns.id))
      .innerJoin(matters, eq(timeEntries.matterId, matters.id))
      .where(and(eq(matters.organizationId, organizationId), mislockedByKostnadsrakningWhere(timeEntries)));
  }

  async unfreezeByIds(ids: TimeEntryId[]): Promise<void> {
    if (ids.length === 0) return;
    await this.updateWhere(and(inArray(timeEntries.id, ids), isNull(timeEntries.invoiceId)), { frozenAt: null, frozenByBillingRunId: null });
  }
}
