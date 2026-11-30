/**
 * Drizzle-schemat (ADR 0019), en modul av `schema.ts`: felloggen (#2340,
 * ADR 0043, migration 0065). SERVER-ONLY: ingen entitet, synkas aldrig och
 * står inte i synkregistret.
 * Importera från `@/lib/server/db/schema`, inte direkt från den här modulen.
 */

import { date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Serverns och klienternas poster på `warn`/`error`, per byrå. Fälten är
 * `LogRecord`-fälten (docs/observability.md); bara `message` är fri text, och
 * den är maskerad. Raderas efter 30 dagar (kön `error-log-retention`).
 */
export const errorLog = pgTable("error_log", {
  id: uuid("id").primaryKey(),
  organizationId: uuid("organization_id").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
  level: text("level").notNull(),
  event: text("event").notNull(),
  source: text("source").notNull(),
  location: text("location"),
  code: text("code"),
  message: text("message"),
  requestId: text("request_id"),
  userId: uuid("user_id"),
  outcome: text("outcome"),
  durationMs: integer("duration_ms"),
  attempt: integer("attempt"),
  count: integer("count"),
  total: integer("total"),
  ids: text("ids").array(),
}, (t) => [
  index("error_log_org_ts_idx").on(t.organizationId, t.ts),
  index("error_log_org_event_ts_idx").on(t.organizationId, t.event, t.ts),
]);

/** En text per byrå och dygn: sammanfattningen av dygnets fel. */
export const errorLogDigest = pgTable("error_log_digest", {
  organizationId: uuid("organization_id").notNull(),
  day: date("day").notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "error_log_digest_pk", columns: [t.organizationId, t.day] }),
]);
