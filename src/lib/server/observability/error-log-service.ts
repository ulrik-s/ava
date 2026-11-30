/**
 * Log-API:ts regler (#2341, ADR 0043): perioden för `errorLog.list`, dygnets
 * grupper och text för `errorLog.summary`, och hur klienternas rapport
 * (`errorLog.report`) blir poster i felloggen. Routern är tunn; reglerna bor
 * här och tar porten explicit.
 */

import type { ErrorReportEntry } from "@/lib/shared/observability/error-report";
import { redactMessage } from "@/lib/shared/observability/redact";
import { addDays, stockholmDay, stockholmDayStart } from "@/lib/shared/stockholm-time";
import type { HourlyLimit } from "../hourly-limit";
import { ERROR_LOG_RETENTION_DAYS } from "../jobs/handlers/error-log-retention-handler";
import type {
  ErrorLogEntry, ErrorLogGroup, ErrorLogLevel, ErrorLogPage, ErrorLogRange, ErrorLogSource, ErrorLogStore,
} from "./error-log-store";

/** Högst så många rapporterade poster per användare och timme. */
export const ERROR_REPORTS_PER_HOUR = 60;

const DAY_MS = 86_400_000;

/**
 * Byråns svenska kalenderperiod `from`–`to` (båda dagarna med) som portens
 * halvöppna intervall: från början av `from` till början av dagen efter `to`.
 */
export function dayRange(organizationId: string, from: string, to: string): ErrorLogRange {
  return { organizationId, from: stockholmDayStart(from), to: stockholmDayStart(addDays(to, 1)) };
}

/** Gårdagen, svensk tid. */
export function yesterday(now: Date): string {
  return addDays(stockholmDay(now), -1);
}

/** Filter och sida för `errorLog.list`. */
export interface ErrorLogListInput {
  from: string;
  to: string;
  event?: string | undefined;
  code?: string | undefined;
  level?: ErrorLogLevel | undefined;
  source?: ErrorLogSource | undefined;
  page: number;
  pageSize: number;
}

/** Byråns poster i perioden, filtrerade, nyast först. */
export function listErrors(store: ErrorLogStore, organizationId: string, input: ErrorLogListInput): Promise<ErrorLogPage> {
  const { from, to, page, pageSize, ...filters } = input;
  const defined = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
  return store.list({ ...dayRange(organizationId, from, to), ...defined, offset: (page - 1) * pageSize, limit: pageSize });
}

/** Dygnets grupper och nattens text. */
export interface ErrorLogSummary {
  day: string;
  groups: ErrorLogGroup[];
  text: string | null;
}

/** Dygnets grupper (störst antal först) och dess text, eller `null`. */
export async function summarizeDay(store: ErrorLogStore, organizationId: string, day: string): Promise<ErrorLogSummary> {
  const [groups, text] = await Promise.all([
    store.groupByDay(dayRange(organizationId, day, day)),
    store.getDigest({ organizationId, day }),
  ]);
  return { day, groups, text };
}

/** Klientens tid, klämd till de senaste 30 dagarna och aldrig senare än nu. Saknas den: nu. */
export function clampReportedAt(at: string | undefined, now: Date): Date {
  if (at === undefined) return now;
  const oldest = now.getTime() - ERROR_LOG_RETENTION_DAYS * DAY_MS;
  return new Date(Math.min(now.getTime(), Math.max(oldest, Date.parse(at))));
}

/** Vem som rapporterar: alltid ur kontexten, aldrig ur indata. */
export interface ErrorReporter {
  organizationId: string;
  userId: string;
}

function toEntry(e: ErrorReportEntry, who: ErrorReporter, now: Date): ErrorLogEntry {
  return {
    organizationId: who.organizationId,
    userId: who.userId,
    ts: clampReportedAt(e.at, now),
    level: e.level,
    event: e.event,
    source: e.source,
    code: e.code,
    location: e.location,
    requestId: e.requestId,
    message: e.message === undefined ? undefined : redactMessage(e.message),
  };
}

/**
 * Spara klientens poster inom taket. Poster över taket räknas i `dropped`
 * utan fel, så att klienten inte försöker igen.
 */
export async function acceptReport(
  store: ErrorLogStore, limit: HourlyLimit, who: ErrorReporter, entries: readonly ErrorReportEntry[], now: Date,
): Promise<{ accepted: number; dropped: number }> {
  const key = `${who.organizationId}:${who.userId}`;
  const kept = entries.filter(() => limit.take(key, ERROR_REPORTS_PER_HOUR, now.getTime()));
  await store.writeBatch(kept.map((e) => toEntry(e, who, now)));
  return { accepted: kept.length, dropped: entries.length - kept.length };
}
