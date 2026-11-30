/**
 * `DrizzleErrorLog` (#2340, ADR 0043) — felloggen i Postgres (`error_log`,
 * `error_log_digest`). Server-only.
 */

import { and, count, desc, eq, gte, lt, type SQL } from "drizzle-orm";
import { ERROR_LOG_SOURCES } from "@/lib/shared/observability/error-report";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { uuidv7 } from "@/lib/shared/uuid";
import { errorLog, errorLogDigest } from "../db/schema";
import type { AppDb } from "../db/types";
import {
  type ErrorLogDigestKey, type ErrorLogEntry, type ErrorLogGroup, type ErrorLogItem, type ErrorLogLevel, type ErrorLogPage,
  type ErrorLogQuery, type ErrorLogRange, type ErrorLogSource, type ErrorLogStore,
} from "./error-log-store";

type Row = typeof errorLog.$inferSelect;


/** Kolumnen är `text`; bara sinken och API:t skriver, med de här värdena. */
const toLevel = (level: string): ErrorLogLevel => (level === "warn" ? "warn" : "error");
const toSource = (source: string): ErrorLogSource => ERROR_LOG_SOURCES.find((s) => s === source) ?? "server";

function toItem(r: Row): ErrorLogItem {
  return { ...r, level: toLevel(r.level), source: toSource(r.source) };
}

/** Byrån och intervallet, plus de filter som är satta. */
function whereOf(q: ErrorLogRange & Partial<ErrorLogQuery>): SQL | undefined {
  const optional: Array<SQL | undefined> = [
    q.event === undefined ? undefined : eq(errorLog.event, q.event),
    q.code === undefined ? undefined : eq(errorLog.code, q.code),
    q.level === undefined ? undefined : eq(errorLog.level, q.level),
    q.source === undefined ? undefined : eq(errorLog.source, q.source),
  ];
  return and(eq(errorLog.organizationId, q.organizationId), gte(errorLog.ts, q.from), lt(errorLog.ts, q.to), ...optional);
}


export class DrizzleErrorLog implements ErrorLogStore {
  constructor(private readonly db: AppDb) {}

  async writeBatch(entries: readonly ErrorLogEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.db.insert(errorLog).values(entries.map((e) => ({ id: uuidv7(), ...e })));
  }

  async list(q: ErrorLogQuery): Promise<ErrorLogPage> {
    const where = whereOf(q);
    const [rows, totals] = await Promise.all([
      this.db.select().from(errorLog).where(where).orderBy(desc(errorLog.ts), desc(errorLog.id)).offset(q.offset).limit(q.limit),
      this.db.select({ total: count() }).from(errorLog).where(where),
    ]);
    return { items: rows.map(toItem), total: totals[0]?.total ?? 0 };
  }

  async groupByDay(range: ErrorLogRange): Promise<ErrorLogGroup[]> {
    const n = count();
    const rows = await this.db
      .select({ event: errorLog.event, code: errorLog.code, level: errorLog.level, source: errorLog.source, count: n })
      .from(errorLog).where(whereOf(range))
      .groupBy(errorLog.event, errorLog.code, errorLog.level, errorLog.source)
      .orderBy(desc(n), errorLog.event);
    return rows.map((r) => ({ ...r, level: toLevel(r.level), source: toSource(r.source) }));
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const deleted = await this.db.delete(errorLog).where(lt(errorLog.ts, cutoff)).returning({ id: errorLog.id });
    await this.db.delete(errorLogDigest).where(lt(errorLogDigest.day, stockholmDay(cutoff)));
    return deleted.length;
  }

  async saveDigest(d: ErrorLogDigestKey & { text: string }): Promise<void> {
    await this.db.insert(errorLogDigest).values(d)
      .onConflictDoUpdate({ target: [errorLogDigest.organizationId, errorLogDigest.day], set: { text: d.text, createdAt: new Date() } });
  }

  async getDigest(key: ErrorLogDigestKey): Promise<string | null> {
    const [row] = await this.db.select({ text: errorLogDigest.text }).from(errorLogDigest)
      .where(and(eq(errorLogDigest.organizationId, key.organizationId), eq(errorLogDigest.day, key.day)));
    return row?.text ?? null;
  }
}
