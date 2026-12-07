/**
 * In-memory `TimeEntryRepository` (ADR 0020) — browser/offline-impl. Ärver
 * bas-CRUD; `listUnbilled` filtrerar valda ofakturerade poster,
 * `flagBilled` bulk-uppdaterar invoiceId via delegaten.
 */

import { timeEntryValueOre } from "@/lib/shared/billing/whole-kronor";
import type { TimeEntry } from "@/lib/shared/schemas/billing";
import { asId, type BillingRunId, type InvoiceId, type MatterId, type OrganizationId, type TimeEntryId, type UserId } from "@/lib/shared/schemas/ids";
import { isInvoicedOutsideCoverage, unlockedMatch, type InvoiceRelease } from "@/lib/shared/time-entry-lock";
import type { IDataStore } from "../data-store/IDataStore";
import { releaseInvoiceInMemory } from "./in-memory-invoice-release";
import { listMislockedInMemory, unfreezeByIdsInMemory } from "./in-memory-mislocked";
import { InMemoryRepository, withDateObject } from "./in-memory-repository";
import type {
  LawyerReportTimeEntry, MislockedEntry, TimeEntryListFilter, TimeEntryListResult, TimeEntryListRow,
  TimeEntryReportFilter, TimeEntryReportRow, TimeEntryRepository,
} from "./time-entry-repository";

/** Delegaten repot behöver — uppfylls av `IDataStore`, `DataStoreTx` och `LocalStore`. */
export type TimeEntryRepoSource = Pick<IDataStore, "timeEntries" | "billingRuns">;

function dateRange(from?: Date, to?: Date): Record<string, unknown> {
  if (!from && !to) return {};
  return { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } };
}

/** Storen utelämnar ett ärendes saknade typ; svaret har `null` som Drizzle (#2381, ADR 0020). */
function withMatterType(row: TimeEntryListRow): TimeEntryListRow {
  return { ...row, matter: { ...row.matter, matterType: row.matter.matterType ?? null } };
}

export class InMemoryTimeEntryRepository extends InMemoryRepository<TimeEntry> implements TimeEntryRepository {
  /** Körningarna — urvalet av felaktigt låsta poster (#2356). */
  private readonly runs: TimeEntryRepoSource["billingRuns"];

  constructor(store: TimeEntryRepoSource, now?: () => Date) {
    super(store.timeEntries, now ?? (() => new Date()));
    this.runs = store.billingRuns;
  }

  async listForOrg(organizationId: OrganizationId, opts: TimeEntryListFilter): Promise<TimeEntryListResult> {
    const where = {
      matter: { organizationId },
      ...(opts.matterId ? { matterId: opts.matterId } : {}),
      ...(opts.userId ? { userId: opts.userId } : {}),
      ...dateRange(opts.from, opts.to),
    };
    const [entries, total] = await Promise.all([
      this.delegate.findMany({
        where,
        orderBy: { date: "desc" },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: {
          user: { select: { id: true, name: true } },
          matter: { select: { id: true, matterNumber: true, title: true, matterType: true } },
          invoice: { select: { id: true, invoiceNumber: true } },
        },
      }) as Promise<TimeEntryListRow[]>,
      this.delegate.count({ where }),
    ]);
    const agg = await this.delegate.aggregate({ where, _sum: { minutes: true } });
    return {
      entries: entries.map(withMatterType),
      total,
      totalMinutes: (agg as { _sum?: { minutes?: number } })._sum?.minutes ?? 0,
    };
  }

  async getByIdInOrg(id: TimeEntryId, organizationId: OrganizationId): Promise<TimeEntry | null> {
    const row = (await this.delegate.findFirst({ where: { id, matter: { organizationId } } })) as TimeEntry | null;
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }

  async listForReport(organizationId: OrganizationId, filter: TimeEntryReportFilter): Promise<TimeEntryReportRow[]> {
    const userFilter = filter.userIds && filter.userIds.length > 0
      ? { userId: { in: filter.userIds } }
      : filter.userId
        ? { userId: filter.userId }
        : {};
    return (await this.delegate.findMany({
      where: {
        matter: { organizationId },
        date: { gte: filter.from, lte: filter.to },
        ...userFilter,
        ...(filter.matterId ? { matterId: filter.matterId } : {}),
      },
      include: {
        user: { select: { id: true, name: true } },
        // Nested relations måste gå via `include` (in-memory-motorn rekurserar
        // bara i include-subträd, inte select). Skalärfält följer med ändå.
        matter: {
          include: {
            contacts: {
              where: { role: "KLIENT" }, take: 1,
              include: { contact: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: [{ userId: "asc" }, { date: "asc" }],
    })) as TimeEntryReportRow[];
  }

  async listUnbilled(matterId: MatterId, ids: TimeEntryId[]): Promise<TimeEntry[]> {
    if (!ids.length) return [];
    return (await this.delegate.findMany({
      where: { id: { in: ids }, matterId, ...unlockedMatch() },
    })) as TimeEntry[];
  }

  async flagBilled(ids: TimeEntryId[], invoiceId: InvoiceId): Promise<void> {
    if (!ids.length) return;
    await this.delegate.updateMany({ where: { id: { in: ids } }, data: { invoiceId } });
  }

  async listUnfrozenForMatter(matterId: MatterId): Promise<TimeEntry[]> {
    return (await this.delegate.findMany({
      where: { matterId, ...unlockedMatch() }, orderBy: { date: "asc" },
    })) as TimeEntry[];
  }

  async listByBillingRun(billingRunId: BillingRunId): Promise<TimeEntry[]> {
    return (await this.delegate.findMany({
      where: { frozenByBillingRunId: billingRunId }, orderBy: { date: "asc" },
    })) as TimeEntry[];
  }

  async listByInvoice(invoiceId: InvoiceId): Promise<TimeEntry[]> {
    return (await this.delegate.findMany({
      where: { invoiceId }, orderBy: { date: "asc" },
    })) as TimeEntry[];
  }

  async coverageUsageForMatter(matterId: MatterId): Promise<{ billableMinutes: number; billableValueOre: number }> {
    const rows = (await this.delegate.findMany({ where: { matterId } })) as TimeEntry[];
    let billableMinutes = 0;
    let billableValueOre = 0;
    for (const t of rows) {
      if (!t.billable || isInvoicedOutsideCoverage(t)) continue;
      billableMinutes += t.minutes;
      billableValueOre += timeEntryValueOre(t.minutes, t.hourlyRate ?? 0);
    }
    return { billableMinutes, billableValueOre };
  }

  async coverageUsageForMatters(matterIds: MatterId[]): Promise<Record<string, { billableMinutes: number; billableValueOre: number }>> {
    const out: Record<string, { billableMinutes: number; billableValueOre: number }> = {};
    if (matterIds.length === 0) return out;
    const wanted = new Set<string>(matterIds);
    const rows = (await this.delegate.findMany({})) as TimeEntry[];
    for (const t of rows) {
      if (!t.billable || !wanted.has(t.matterId) || isInvoicedOutsideCoverage(t)) continue;
      const acc = out[t.matterId] ?? { billableMinutes: 0, billableValueOre: 0 };
      acc.billableMinutes += t.minutes;
      acc.billableValueOre += timeEntryValueOre(t.minutes, t.hourlyRate ?? 0);
      out[t.matterId] = acc;
    }
    return out;
  }

  async latestEntryAtForMatters(matterIds: MatterId[]): Promise<Record<string, Date>> {
    const out: Record<string, Date> = {};
    if (matterIds.length === 0) return out;
    const wanted = new Set<string>(matterIds);
    const rows = (await this.delegate.findMany({})) as TimeEntry[];
    for (const t of rows) {
      // Raden kan bära en tombstone som `TimeEntry`-typen inte har (som getByIdInOrg ovan).
      if (!wanted.has(t.matterId) || (t as { deletedAt?: unknown }).deletedAt) continue;
      const at = Math.max(new Date(t.date).getTime(), new Date(t.createdAt).getTime());
      if (at > (out[t.matterId]?.getTime() ?? -Infinity)) out[t.matterId] = new Date(at);
    }
    return out;
  }

  async freezeForMatter(matterId: MatterId, billingRunId: BillingRunId, now: Date): Promise<void> {
    await this.delegate.updateMany({
      where: { matterId, ...unlockedMatch() },
      data: { frozenAt: now, frozenByBillingRunId: billingRunId },
    });
  }

  async unfreezeByBillingRun(billingRunId: BillingRunId): Promise<void> {
    // Okopplade poster låses upp helt; de som är kvar är kopplade till en
    // faktura (rådgivningstimmen, #1235) och behåller `frozenAt`.
    await this.delegate.updateMany({
      where: { frozenByBillingRunId: billingRunId, invoiceId: null },
      data: { frozenAt: null, frozenByBillingRunId: null },
    });
    await this.delegate.updateMany({
      where: { frozenByBillingRunId: billingRunId },
      data: { frozenByBillingRunId: null },
    });
  }

  async releaseInvoice(release: InvoiceRelease): Promise<void> {
    await releaseInvoiceInMemory(this.delegate, release);
  }

  async freezeByIds(ids: TimeEntryId[], billingRunId: BillingRunId, now: Date): Promise<void> {
    if (!ids.length) return;
    await this.delegate.updateMany({
      where: { id: { in: ids }, ...unlockedMatch() },
      data: { frozenAt: now, frozenByBillingRunId: billingRunId },
    });
  }

  async listForLawyerInPeriod(
    organizationId: OrganizationId, userId: UserId, from: Date, to: Date,
  ): Promise<LawyerReportTimeEntry[]> {
    return ((await this.delegate.findMany({
      where: { matter: { organizationId }, userId, date: { gte: from, lte: to } },
      include: { matter: { include: { contacts: { where: { role: "KLIENT" }, include: { contact: { select: { name: true } } }, take: 1 } } } },
      orderBy: { date: "asc" },
    })) as LawyerReportTimeEntry[]).map(withDateObject);
  }

  async listBillableForOrg(organizationId: OrganizationId): Promise<TimeEntry[]> {
    return (await this.delegate.findMany({
      where: { matter: { organizationId }, billable: true },
    })) as TimeEntry[];
  }

  async listMislockedByKostnadsrakning(organizationId: OrganizationId): Promise<Array<MislockedEntry<TimeEntryId>>> {
    const rows = await listMislockedInMemory(this.delegate, this.runs, organizationId);
    return rows.map((r) => ({ ...r, id: asId<"TimeEntryId">(r.id) }));
  }

  async unfreezeByIds(ids: TimeEntryId[]): Promise<void> {
    await unfreezeByIdsInMemory(this.delegate, ids);
  }
}
