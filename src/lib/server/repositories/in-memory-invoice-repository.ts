/**
 * In-memory `InvoiceRepository` (ADR 0020, #409 pilot) — browser/offline-impl.
 * Ärver bas-CRUD från `InMemoryRepository` (som delegerar till LocalStore/query-
 * engine) och lägger relations-läsningarna via store:ns payment/writeOff-delegater.
 */

import { isLiveDeduction, type DeductionRow } from "@/lib/shared/billing/invoice-redo";
import type { Invoice } from "@/lib/shared/schemas/billing";
import type { InvoiceId, MatterId, OrganizationId } from "@/lib/shared/schemas/ids";
import { stockholmYear } from "@/lib/shared/stockholm-time";
import type { IDataStore } from "../data-store/IDataStore";
import { nextSeriesNumber } from "../number-series";
import { InMemoryRepository } from "./in-memory-repository";
import {
  invoiceNumberPrefix,
  type InvoiceFull, type InvoiceListFilter, type InvoiceListRow, type InvoiceRepository,
  type InvoiceWithLedger, type InvoiceWithRelations,
} from "./invoice-repository";

/** Delegaterna repot behöver — uppfylls av `IDataStore`, `DataStoreTx` och `LocalStore`. */
export type InvoiceRepoSource = Pick<IDataStore, "invoices" | "payments" | "writeOffs">;

export class InMemoryInvoiceRepository extends InMemoryRepository<Invoice> implements InvoiceRepository {
  constructor(private readonly store: InvoiceRepoSource, now?: () => Date) {
    super(store.invoices, now ?? (() => new Date()));
  }

  async getByIdInOrg(id: InvoiceId, organizationId: OrganizationId): Promise<Invoice | null> {
    // Samma relations-filter som routern använde mot DemoDataStore (org via ärende).
    const row = (await this.store.invoices
      .findFirst({ where: { id, matter: { organizationId } } }));
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }

  async getByIdFull(id: InvoiceId, organizationId: OrganizationId): Promise<InvoiceFull | null> {
    // In-memory query-engine resolvar alla relationer (samma include som routern
    // använt) i ETT anrop — inga sekundär-queries behövs (jfr Drizzle-impl:en).
    const row = (await this.store.invoices.findFirst({
      where: { id, matter: { organizationId } },
      include: {
        matter: true,
        payments: { orderBy: { paidAt: "desc" }, include: { recordedBy: { select: { name: true } } } },
        writeOffs: { orderBy: { writtenOffAt: "desc" } },
        paymentPlan: { include: { reminders: { orderBy: { sentAt: "desc" } } } },
        timeEntries: true,
        expenses: true,
        documents: { orderBy: { createdAt: "desc" } },
        accontoDeductions: { include: { accontoInvoice: true } },
        deductedOnFinals: { include: { finalInvoice: true } },
        creditedInvoice: true,
        creditNote: true,
        billingRuns: true,
      },
    })) as InvoiceFull | null;
    if (!row || (row as { deletedAt?: unknown }).deletedAt) return null;
    // Raderade körningar utelämnas, som `billingRuns.listByInvoice` (#2357).
    return { ...row, billingRuns: row.billingRuns.filter((r) => !r.deletedAt) };
  }

  async getByIdWithRelations(id: InvoiceId, organizationId: OrganizationId): Promise<InvoiceWithRelations | null> {
    const row = (await this.store.invoices.findFirst({
      where: { id, matter: { organizationId } },
      include: {
        matter: true,
        payments: { orderBy: { paidAt: "desc" }, include: { recordedBy: { select: { name: true } } } },
        writeOffs: { orderBy: { writtenOffAt: "desc" } },
        paymentPlan: { include: { reminders: { orderBy: { sentAt: "desc" } } } },
        timeEntries: true,
        expenses: true,
        documents: { orderBy: { createdAt: "desc" } },
      },
    })) as InvoiceWithRelations | null;
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }

  async getByIdWithLedger(id: InvoiceId): Promise<InvoiceWithLedger | null> {
    const invoice = await this.getById(id);
    if (!invoice) return null;
    const payments = (await this.store.payments
      .findMany({ where: { invoiceId: id } })) as InvoiceWithLedger["payments"];
    const writeOffs = (await this.store.writeOffs
      .findMany({ where: { invoiceId: id } })) as InvoiceWithLedger["writeOffs"];
    return { ...invoice, payments, writeOffs };
  }

  async listForOrg(organizationId: OrganizationId, filter?: InvoiceListFilter): Promise<InvoiceListRow[]> {
    // Samma where/include som routern använde mot DemoDataStore — query-engine:n
    // resolvar relationerna i ett anrop (jfr Drizzle-impl:ens sekundär-queries).
    const rows = (await this.store.invoices.findMany({
      where: {
        matter: { organizationId },
        ...(filter?.matterId ? { matterId: filter.matterId } : {}),
        ...(filter?.invoiceType ? { invoiceType: filter.invoiceType } : {}),
        ...(filter?.status ? { status: filter.status } : {}),
      },
      orderBy: { invoiceDate: "desc" },
      include: {
        matter: { select: { id: true, matterNumber: true, title: true, responsibleLawyerId: true } },
        paymentPlan: true,
        payments: { orderBy: { paidAt: "desc" } },
        accontoDeductions: { include: { accontoInvoice: true } },
        deductedOnFinals: { select: { id: true } },
        creditedInvoice: { select: { id: true, invoiceDate: true, amount: true } },
        creditNote: { select: { id: true, invoiceDate: true, amount: true } },
      },
    })) as InvoiceListRow[];
    return rows.filter((r) => !(r as { deletedAt?: unknown }).deletedAt);
  }

  /** No-op: en process och ingen bokföringsconnector i demon. */
  async lockForBooking(_invoiceId: InvoiceId): Promise<void> {}

  async nextInvoiceNumber(organizationId: OrganizationId, year: number = stockholmYear(this.now())): Promise<string> {
    const prefix = invoiceNumberPrefix(year);
    const rows = (await this.store.invoices.findMany({
      where: { matter: { organizationId }, invoiceNumber: { startsWith: prefix } },
    })) as ReadonlyArray<{ invoiceNumber?: string | null }>;
    return nextSeriesNumber(prefix, rows.map((r) => r.invoiceNumber));
  }

  async sumCreditNotesFor(invoiceId: InvoiceId, organizationId: OrganizationId): Promise<number> {
    const rows = (await this.store.invoices
      .findMany({ where: { creditedInvoiceId: invoiceId, matter: { organizationId } } })) as ReadonlyArray<Invoice>;
    return rows
      .filter((r) => !(r as { deletedAt?: unknown }).deletedAt)
      .reduce((s, c) => s + Math.abs(c.amount), 0);
  }

  async getCreditNoteFor(invoiceId: InvoiceId): Promise<Invoice | null> {
    const row = (await this.store.invoices
      .findFirst({ where: { creditedInvoiceId: invoiceId } }));
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }

  async listDeductibleAccontos(matterId: MatterId, ids: InvoiceId[]): Promise<Invoice[]> {
    if (!ids.length) return [];
    // Bara avdrag som gäller hindrar (#2360): samma regel som dialogen (`isLiveDeduction`).
    const rows = (await this.store.invoices.findMany({
      where: { id: { in: ids }, matterId, invoiceType: "ACCONTO" },
      include: { deductedOnFinals: { include: { finalInvoice: true } } },
    })) as Array<Invoice & { deletedAt?: unknown; deductedOnFinals: DeductionRow[] }>;
    return rows
      .filter((r) => !r.deletedAt && !r.deductedOnFinals.some(isLiveDeduction))
      .map(({ deductedOnFinals: _d, ...inv }) => inv);
  }

  async listByMatter(matterId: MatterId): Promise<Invoice[]> {
    const rows = (await this.store.invoices
      .findMany({ where: { matterId }, orderBy: { invoiceDate: "desc" } })) as Invoice[];
    return rows.filter((r) => !(r as { deletedAt?: unknown }).deletedAt);
  }
}
