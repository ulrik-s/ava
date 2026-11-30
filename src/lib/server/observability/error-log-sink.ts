/**
 * Databas-sinken (#2340, ADR 0043): serverns poster på `warn` och `error`
 * sparas också i felloggen (`ErrorLogStore`), bakom samma `LogRecord` som
 * containerloggen får. Den kopplas in med `teeSink(jsonSink, sink)` (logger.ts).
 *
 * Skrivningen får aldrig fälla eller fördröja ett anrop:
 *  - posterna buffras i minnet (högst 500) och skrivs i batch, utanför anropet;
 *  - är bufferten full tappas de äldsta, och antalet skrivs till reserven;
 *  - ett fel i själva skrivningen går BARA till reserven (`jsonSink`), aldrig
 *    tillbaka genom loggern, så att ett databasfel inte blir en loop.
 */

import { jsonSink, setLogSink, teeSink, type LogRecord, type LogSink } from "@/lib/shared/observability/logger";
import { errorMessage, redactMessage } from "@/lib/shared/observability/redact";
import { isUuid } from "@/lib/shared/uuid";
import type { ErrorLogEntry, ErrorLogLevel, ErrorLogStore } from "./error-log-store";

/** Bufferttaket: fler poster än så mellan två skrivningar är en felloop. */
export const ERROR_LOG_BUFFER_MAX = 500;

/** Hur länge posterna samlas innan de skrivs (en felstorm blir en insert). */
const DEFAULT_DELAY_MS = 1000;

export interface ErrorLogSinkOptions {
  store: Pick<ErrorLogStore, "writeBatch">;
  /** Serverns byrå (`AVA_ORGANIZATION_ID`), för poster utan `orgId`. */
  organizationId: string;
  /** Dit sinken själv rapporterar (tappade poster, skrivfel). Standard `jsonSink`. */
  fallback?: LogSink;
  /** Bufferttaket (standard {@link ERROR_LOG_BUFFER_MAX}). */
  maxBuffer?: number;
  /** Schemalägg en skrivning (standard: en timer på en sekund som inte håller processen vid liv). */
  defer?: (run: () => void) => void;
}

export interface ErrorLogSink {
  /** Sinken att koppla in bredvid `jsonSink`. */
  sink: LogSink;
  /** Skriv det som buffrats nu, och vänta högst `timeoutMs` på skrivningarna. */
  flush(timeoutMs: number): Promise<void>;
}

function isStored(level: LogRecord["level"]): level is ErrorLogLevel {
  return level === "warn" || level === "error";
}

/** Bara ett uuid passar kolumnen; något annat skulle fälla hela batchen. */
const uuidOrUndefined = (value: string | undefined): string | undefined => (isUuid(value) ? value : undefined);

const maybe = <T, R>(value: T | undefined, map: (v: T) => R): R | undefined =>
  value === undefined ? undefined : map(value);

/** `LogRecord` → en post i felloggen. Bara de fasta fälten följer med. */
function toEntry(r: LogRecord & { level: ErrorLogLevel }, organizationId: string): ErrorLogEntry {
  return {
    organizationId: uuidOrUndefined(r.orgId) ?? organizationId,
    ts: new Date(r.ts), level: r.level, event: r.event, source: "server",
    location: r.path ?? r.queue, code: r.code, message: maybe(r.message, redactMessage),
    requestId: r.requestId, userId: uuidOrUndefined(r.userId), outcome: r.outcome,
    durationMs: maybe(r.durationMs, Math.round), attempt: r.attempt, count: r.count, total: r.total, ids: r.ids,
  };
}

const defaultDefer = (run: () => void): void => {
  const timer = setTimeout(run, DEFAULT_DELAY_MS);
  timer.unref();
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, ms).unref();
});

/** Bygg databas-sinken. */
export function createErrorLogSink(opts: ErrorLogSinkOptions): ErrorLogSink {
  const fallback = opts.fallback ?? jsonSink;
  const maxBuffer = opts.maxBuffer ?? ERROR_LOG_BUFFER_MAX;
  const defer = opts.defer ?? defaultDefer;
  const report = (record: Omit<LogRecord, "ts">): void => fallback({ ts: new Date().toISOString(), ...record });
  let buffer: ErrorLogEntry[] = [];
  let dropped = 0;
  let scheduled = false;
  const inflight = new Set<Promise<void>>();

  const write = (batch: ErrorLogEntry[]): void => {
    const done = Promise.resolve().then(() => opts.store.writeBatch(batch))
      .catch((err: unknown) => report({ level: "error", event: "error_log.write_failed", message: errorMessage(err), count: batch.length }))
      .finally(() => inflight.delete(done));
    inflight.add(done);
  };

  const drain = (): void => {
    scheduled = false;
    if (dropped > 0) report({ level: "warn", event: "error_log.dropped", count: dropped });
    dropped = 0;
    const batch = buffer;
    buffer = [];
    if (batch.length > 0) write(batch);
  };

  const sink: LogSink = (record) => {
    if (!isStored(record.level)) return;
    buffer.push(toEntry({ ...record, level: record.level }, opts.organizationId));
    if (buffer.length > maxBuffer) {
      buffer.shift();
      dropped += 1;
    }
    if (scheduled) return;
    scheduled = true;
    defer(drain);
  };

  const flush = async (timeoutMs: number): Promise<void> => {
    drain();
    await Promise.race([Promise.allSettled([...inflight]), wait(timeoutMs)]);
  };

  return { sink, flush };
}

/**
 * Koppla in felloggen bredvid containerloggen: `jsonSink` får som förut varje
 * post, och databas-sinken dessutom `warn`/`error`. Poster före anropet har
 * bara hamnat i containerloggen.
 */
export function attachErrorLogSink(opts: ErrorLogSinkOptions): ErrorLogSink {
  const errorLog = createErrorLogSink(opts);
  setLogSink(teeSink(jsonSink, errorLog.sink));
  return errorLog;
}
