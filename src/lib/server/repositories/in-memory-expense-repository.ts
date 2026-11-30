/**
 * In-memory `ExpenseRepository` (ADR 0020) — browser/offline-impl. Ärver
 * bas-CRUD; `flagBilled` bulk-uppdaterar invoiceId via delegaten.
 */

import type { Expense } from "@/lib/shared/schemas/billing";
import { asId, type BillingRunId, type ExpenseId, type InvoiceId, type MatterId, type OrganizationId, type UserId } from "@/lib/shared/schemas/ids";
import { unlockedMatch, type InvoiceRelease } from "@/lib/shared/time-entry-lock";
import type { IDataStore } from "../data-store/IDataStore";
import type {
  ExpenseListOptions, ExpenseListResult, ExpenseListRow, ExpenseRepository, LawyerReportExpense,
} from "./expense-repository";
import { releaseInvoiceInMemory } from "./in-memory-invoice-release";
import { listMislockedInMemory, unfreezeByIdsInMemory } from "./in-memory-mislocked";
import { InMemoryRepository, withDateObject } from "./in-memory-repository";
import type { MislockedEntry } from "./time-entry-repository";

/** Delegaten repot behöver — uppfylls av `IDataStore`, `DataStoreTx` och `LocalStore`. */
export type ExpenseRepoSource = Pick<IDataStore, "expenses" | "billingRuns">;

export class InMemoryExpenseRepository extends InMemoryRepository<Expense> implements ExpenseRepository {
  /** Körningarna — urvalet av felaktigt låsta poster (#2356). */
  private readonly runs: ExpenseRepoSource["billingRuns"];

  constructor(store: ExpenseRepoSource, now?: () => Date) {
    super(store.expenses, now ?? (() => new Date()));
    this.runs = store.billingRuns;
  }

  async listForOrg(organizationId: OrganizationId, opts: ExpenseListOptions): Promise<ExpenseListResult> {
    const where = {
      matter: { organizationId },
      ...(opts.matterId ? { matterId: opts.matterId } : {}),
    };
    const [expenses, total] = await Promise.all([
      this.delegate.findMany({
        where,
        orderBy: { date: "desc" },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
        include: {
          user: { select: { id: true, name: true } },
          matter: { select: { id: true, matterNumber: true, title: true } },
          invoice: { select: { id: true, invoiceNumber: true } },
        },
      }) as Promise<ExpenseListRow[]>,
      this.delegate.count({ where }),
    ]);
    const agg = await this.delegate.aggregate({ where, _sum: { amount: true } });
    return { expenses, total, totalAmount: (agg as { _sum?: { amount?: number } })._sum?.amount ?? 0 };
  }

  async getByIdInOrg(id: ExpenseId, organizationId: OrganizationId): Promise<Expense | null> {
    const row = (await this.delegate
      .findFirst({ where: { id, matter: { organizationId } } })) as Expense | null;
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }

  async listUnbilled(matterId: MatterId, ids: ExpenseId[]): Promise<Expense[]> {
    if (!ids.length) return [];
    return (await this.delegate.findMany({
      where: { id: { in: ids }, matterId, ...unlockedMatch() },
    })) as Expense[];
  }

  async flagBilled(ids: ExpenseId[], invoiceId: InvoiceId): Promise<void> {
    if (!ids.length) return;
    await this.delegate.updateMany({ where: { id: { in: ids } }, data: { invoiceId } });
  }

  async listUnfrozenForMatter(matterId: MatterId): Promise<Expense[]> {
    return (await this.delegate.findMany({
      where: { matterId, ...unlockedMatch() }, orderBy: { date: "asc" },
    })) as Expense[];
  }

  async listByBillingRun(billingRunId: BillingRunId): Promise<Expense[]> {
    return (await this.delegate.findMany({
      where: { frozenByBillingRunId: billingRunId }, orderBy: { date: "asc" },
    })) as Expense[];
  }

  async listByInvoice(invoiceId: InvoiceId): Promise<Expense[]> {
    return (await this.delegate.findMany({
      where: { invoiceId }, orderBy: { date: "asc" },
    })) as Expense[];
  }

  async freezeForMatter(matterId: MatterId, billingRunId: BillingRunId, now: Date): Promise<void> {
    await this.delegate.updateMany({
      where: { matterId, ...unlockedMatch() },
      data: { frozenAt: now, frozenByBillingRunId: billingRunId },
    });
  }

  async unfreezeByBillingRun(billingRunId: BillingRunId): Promise<void> {
    await this.delegate.updateMany({
      where: { frozenByBillingRunId: billingRunId },
      data: { frozenAt: null, frozenByBillingRunId: null },
    });
  }

  async releaseInvoice(release: InvoiceRelease): Promise<void> {
    await releaseInvoiceInMemory(this.delegate, release);
  }

  async freezeByIds(ids: ExpenseId[], billingRunId: BillingRunId, now: Date): Promise<void> {
    if (!ids.length) return;
    await this.delegate.updateMany({
      where: { id: { in: ids }, ...unlockedMatch() },
      data: { frozenAt: now, frozenByBillingRunId: billingRunId },
    });
  }

  async listForLawyerInPeriod(
    organizationId: OrganizationId, userId: UserId, from: Date, to: Date,
  ): Promise<LawyerReportExpense[]> {
    return ((await this.delegate.findMany({
      where: { matter: { organizationId }, userId, date: { gte: from, lte: to } },
      include: { matter: { include: { contacts: { where: { role: "KLIENT" }, include: { contact: { select: { name: true } } }, take: 1 } } } },
      orderBy: { date: "asc" },
    })) as LawyerReportExpense[]).map(withDateObject);
  }

  async listMislockedByKostnadsrakning(organizationId: OrganizationId): Promise<Array<MislockedEntry<ExpenseId>>> {
    const rows = await listMislockedInMemory(this.delegate, this.runs, organizationId);
    return rows.map((r) => ({ ...r, id: asId<"ExpenseId">(r.id) }));
  }

  async unfreezeByIds(ids: ExpenseId[]): Promise<void> {
    await unfreezeByIdsInMemory(this.delegate, ids);
  }
}
