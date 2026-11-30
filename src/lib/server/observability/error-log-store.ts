/**
 * Porten för felloggen i databasen (#2340, ADR 0043). Bara server-first-
 * runtimen har en (`DrizzleErrorLog`); demon och webbläsarens egen router
 * saknar den. Allt är avgränsat till byrån.
 *
 * Grunden är generell: databas-sinken skriver, och log-API:t, rutan under
 * Att åtgärda och nattens text bygger på samma port i stället för egna.
 */

import { ERROR_REPORT_SOURCES } from "@/lib/shared/observability/error-report";
import type { LogLevel } from "@/lib/shared/observability/logger";

/** Nivåerna felloggen sparar. `info` och `debug` stannar i containerloggen. */
export type ErrorLogLevel = Extract<LogLevel, "warn" | "error">;

/** Var en post kan komma ifrån: servern själv eller en av klienterna (#2341). */
export const ERROR_LOG_SOURCES = ["server", ...ERROR_REPORT_SOURCES] as const;

/** Var posten kom ifrån: servern själv eller en av klienterna. */
export type ErrorLogSource = (typeof ERROR_LOG_SOURCES)[number];

/** De nullbara fälten, gemensamma för en ny post och en läst. */
interface ErrorLogFields {
  /** tRPC-path eller jobbets kö. */
  location: string | null;
  code: string | null;
  /** Maskerat felmeddelande (`redactMessage`), högst 500 tecken. */
  message: string | null;
  requestId: string | null;
  userId: string | null;
  outcome: string | null;
  durationMs: number | null;
  attempt: number | null;
  count: number | null;
  total: number | null;
  ids: string[] | null;
}

/** En post att skriva. Fälten som saknas (eller är `undefined`) sparas som tomma. */
export type ErrorLogEntry = {
  organizationId: string;
  ts: Date;
  level: ErrorLogLevel;
  event: string;
  source: ErrorLogSource;
} & { [K in keyof ErrorLogFields]?: ErrorLogFields[K] | undefined };

/** En sparad post, som `list` ger den. */
export type ErrorLogItem = {
  id: string;
  ts: Date;
  level: ErrorLogLevel;
  event: string;
  source: ErrorLogSource;
} & ErrorLogFields;

/** Byråns tidsintervall, `from` till men inte med `to`. */
export interface ErrorLogRange {
  organizationId: string;
  from: Date;
  to: Date;
}

/** Filter och sida för `list`. */
export interface ErrorLogQuery extends ErrorLogRange {
  event?: string;
  code?: string;
  level?: ErrorLogLevel;
  source?: ErrorLogSource;
  offset: number;
  limit: number;
}

/** En sida poster, nyast först, och hur många som matchar totalt. */
export interface ErrorLogPage {
  items: ErrorLogItem[];
  total: number;
}

/** En grupp poster med samma händelse, kod, nivå och källa. */
export interface ErrorLogGroup {
  event: string;
  code: string | null;
  level: ErrorLogLevel;
  source: ErrorLogSource;
  count: number;
}

/** Byråns text för ett dygn (`day` = `ÅÅÅÅ-MM-DD`, svensk kalenderdag). */
export interface ErrorLogDigestKey {
  organizationId: string;
  day: string;
}

export interface ErrorLogStore {
  /** Skriv flera poster i en insert. */
  writeBatch(entries: readonly ErrorLogEntry[]): Promise<void>;
  /** Byråns poster i intervallet, filtrerade, nyast först. */
  list(query: ErrorLogQuery): Promise<ErrorLogPage>;
  /** Byråns poster i intervallet grupperade, störst antal först. */
  groupByDay(range: ErrorLogRange): Promise<ErrorLogGroup[]>;
  /** Radera poster före `cutoff` (och dygnstexter för svenska dagar före den). Ger antalet poster. */
  deleteOlderThan(cutoff: Date): Promise<number>;
  /** Spara dygnets text; en text för samma dygn skrivs över. */
  saveDigest(digest: ErrorLogDigestKey & { text: string }): Promise<void>;
  /** Dygnets text, eller `null`. */
  getDigest(key: ErrorLogDigestKey): Promise<string | null>;
}
