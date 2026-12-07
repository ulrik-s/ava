/**
 * `TimeEntryRepository` (ADR 0020, #409 fan-out) — tidsposter. Bas-CRUD ärvs;
 * `listUnbilled` hämtar valda ofakturerade poster (med sitt eget á-pris) och
 * `flagBilled` kopplar dem till fakturan (bulk).
 */

import type { TimeEntry } from "@/lib/shared/schemas/billing";
import type { PaymentMethod } from "@/lib/shared/schemas/enums";
import type { BillingRunId, InvoiceId, MatterId, OrganizationId, TimeEntryId, UserId } from "@/lib/shared/schemas/ids";
import type { InvoiceRelease } from "@/lib/shared/time-entry-lock";
import type { Repository } from "./types";

/** Tidspost + relationer för listvyn. matter alltid satt (matterId NOT NULL FK). */
export interface TimeEntryListRow extends TimeEntry {
  user: { id: UserId; name: string } | null;
  matter: {
    id: MatterId;
    matterNumber: string;
    title: string;
    /** Ärendetypen (fritext på ärendet, #2381); `null` när ärendet saknar typ. */
    matterType: string | null;
  };
  invoice: { id: InvoiceId; invoiceNumber: string | null } | null;
}

export interface TimeEntryListFilter {
  matterId?: MatterId | undefined;
  userId?: UserId | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  page: number;
  pageSize: number;
}

export interface TimeEntryListResult {
  entries: TimeEntryListRow[];
  total: number;
  totalMinutes: number;
}

/** Upparbetat (debiterbart) i ett ärende — underlag för täcknings-tak (#793). */
export interface CoverageUsage {
  /** Summa debiterbara minuter (rättshjälpens 100-tim-tak). */
  billableMinutes: number;
  /** Summa debiterbart arvode-värde i öre, exkl moms (rättsskyddets belopps-tak). */
  billableValueOre: number;
}

/** Tidspost för tidsrapporten — med jurist + ärende inkl. klient-kontakten (KLIENT). */
export interface TimeEntryReportRow extends TimeEntry {
  user: { id: UserId; name: string };
  matter: { id: MatterId; matterNumber: string; title: string; contacts: Array<{ contact: { name: string } }> } | null;
}

export interface TimeEntryReportFilter {
  from: Date;
  to: Date;
  userId?: UserId | undefined;
  userIds?: UserId[] | undefined;
  matterId?: MatterId | undefined;
}

/** Ärende-projektionen advokatrapporten (reports.perLawyer) läser. */
export interface ReportMatterRef {
  id: MatterId;
  matterNumber: string;
  title: string;
  paymentMethod: PaymentMethod;
  paymentMethodNote: string | null;
  paymentMethodDecidedAt: Date | null;
  contacts: Array<{ contact: { name: string } }>;
}

/** Tidspost för advokatrapporten — med ärende-ref (KLIENT + betalsätt). */
export interface LawyerReportTimeEntry extends TimeEntry {
  matter: ReportMatterRef | null;
}

/**
 * En post som en kostnadsräkning med faktura frös utan att fakturera den
 * (#2356), med kostnadsräkningen. Tidsposter och utlägg (`Id`).
 */
export interface MislockedEntry<Id extends string> {
  id: Id;
  /** Kostnadsräkningen som låste posten. */
  billingRunId: BillingRunId;
  /** Kostnadsräkningens referens (`KR-YYYY-NNNN`). */
  reference: string | null;
  /** Inskicket. `null`: låsningen går inte att avgöra, och posten får vara. */
  periodTo: Date | null;
}

/** Upplåsningen av poster som en kostnadsräkning låste felaktigt (#2356). */
export interface MislockedRepository<Id extends string> {
  /** Byråns felaktigt låsta poster (`isMislockedByKostnadsrakning`), och poster
   *  i kostnadsräkningar med faktura men utan `periodTo` (`periodTo: null`). */
  listMislockedByKostnadsrakning(organizationId: OrganizationId): Promise<Array<MislockedEntry<Id>>>;
  /** Töm `frozenAt` och `frozenByBillingRunId` på de angivna posterna som saknar
   *  `invoiceId` — spegelbilden av `freezeByIds`. No-op vid tomma ids. */
  unfreezeByIds(ids: Id[]): Promise<void>;
}

export interface TimeEntryRepository extends Repository<TimeEntry>, MislockedRepository<TimeEntryId> {
  /** Org-scopad paginerad lista (datum desc) + total + summa minuter. */
  listForOrg(organizationId: OrganizationId, filter: TimeEntryListFilter): Promise<TimeEntryListResult>;
  /** Tidspost by id, org-scopad via ärendet (null om saknas/annan org/raderad). */
  getByIdInOrg(id: TimeEntryId, organizationId: OrganizationId): Promise<TimeEntry | null>;
  /** Tidsrapport-rader (jurist + ärende + KLIENT-kontakt), org-scopat, userId asc / date asc. */
  listForReport(organizationId: OrganizationId, filter: TimeEntryReportFilter): Promise<TimeEntryReportRow[]>;
  /** Valda ofakturerade tidsposter i ett ärende. Tom lista vid tomma ids. */
  listUnbilled(matterId: MatterId, ids: TimeEntryId[]): Promise<TimeEntry[]>;
  /** Koppla tidsposter till en faktura (sätter invoiceId). No-op vid tomma ids. */
  flagBilled(ids: TimeEntryId[], invoiceId: InvoiceId): Promise<void>;
  /** Tidsposter kopplade till en faktura (date asc) — fakturaspecifikationen (#856). */
  listByInvoice(invoiceId: InvoiceId): Promise<TimeEntry[]>;
  /** Ofrysta tidsposter i ett ärende (date asc) — underlag för billing-run. Ofryst =
   *  varken fryst av en körning eller låst mot en faktura (`frozenAt`, #1205). */
  listUnfrozenForMatter(matterId: MatterId): Promise<TimeEntry[]>;
  /** Tidsposter frysta mot en specifik billing-run (date asc) — underlag för
   *  dom/slutreglering av en kostnadsräkning, vars rader frystes vid inskick. */
  listByBillingRun(billingRunId: BillingRunId): Promise<TimeEntry[]>;
  /** Summa debiterbara minuter + arvode-värde (öre) i ett ärende — täcknings-tak (#793). */
  coverageUsageForMatter(matterId: MatterId): Promise<CoverageUsage>;
  /** Som ovan men batchat för flera ärenden (täcknings-kolumn i listan, #793).
   *  Keyas på matterId; ärenden utan poster utelämnas (→ 0 hos anroparen). */
  coverageUsageForMatters(matterIds: MatterId[]): Promise<Record<string, CoverageUsage>>;
  /** Senaste tidsposten per ärende (#2100): det senare av arbetsdatum och registrering,
   *  alla poster utom raderade (också ej debiterbara). Ärenden utan poster utelämnas. */
  latestEntryAtForMatters(matterIds: MatterId[]): Promise<Record<string, Date>>;
  /** Frys alla ofrysta tidsposter i ett ärende mot en billing-run (bulk). Redan
   *  låsta poster (t.ex. rådgivningstimmen, #1205) lämnas orörda. */
  freezeForMatter(matterId: MatterId, billingRunId: BillingRunId, now: Date): Promise<void>;
  /** Frys ENBART de angivna (ofrysta) tidsposterna mot en billing-run — per-post-val. */
  freezeByIds(ids: TimeEntryId[], billingRunId: BillingRunId, now: Date): Promise<void>;
  /** Lås upp ENBART posterna som just denna körning frös (annullerad kostnadsräkning, #1121).
   *  En post kopplad till en faktura (`invoiceId`, rådgivningstimmen #1235) tappar bara
   *  körningen och behåller `frozenAt` — den förblir låst direkt mot fakturan. */
  unfreezeByBillingRun(billingRunId: BillingRunId): Promise<void>;
  /** Släpp en makulerad/krediterad fakturas tidsposter (#2260): regeln är `releasePatch`. */
  releaseInvoice(release: InvoiceRelease): Promise<void>;
  /** En advokats tidsposter i en period (date asc), med ärende-ref (perLawyer-rapporten). */
  listForLawyerInPeriod(organizationId: OrganizationId, userId: UserId, from: Date, to: Date): Promise<LawyerReportTimeEntry[]>;
  /** Alla debiterbara tidsposter i org:en (för fakturerat/AR-attribuering). */
  listBillableForOrg(organizationId: OrganizationId): Promise<TimeEntry[]>;
}
