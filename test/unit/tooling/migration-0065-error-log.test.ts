/**
 * Migration 0065 (#2340, ADR 0043) mot en in-process Postgres (PGlite):
 * felloggen och dygnstexten finns med sina index, migrationen är märkt expand,
 * går att köra igen och har inga destruktiva satser.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { declaredKind } from "../../../tooling/scripts/lib/migration-kind";

const DIR = "tooling/db/migrations";
const TARGET = "0065_error_log.sql";
const ORG = "11111111-1111-4111-8111-111111111111";

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string): string => readFileSync(`${DIR}/${f}`, "utf8");

async function columns(pg: PGlite, table: string): Promise<string[]> {
  const { rows } = await pg.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = '${table}' ORDER BY ordinal_position`);
  return rows.map((r) => r.column_name);
}

async function indexes(pg: PGlite): Promise<string[]> {
  const { rows } = await pg.query<{ indexname: string }>(
    `SELECT indexname FROM pg_indexes WHERE tablename IN ('error_log', 'error_log_digest') ORDER BY indexname`);
  return rows.map((r) => r.indexname);
}

describe("migration 0065 — felloggen", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const f of files.filter((f) => f <= TARGET)) await pg.exec(sqlOf(f));
  });
  afterAll(async () => { await pg.close(); });

  it("är märkt som expand och har inga destruktiva satser", () => {
    expect(declaredKind(sqlOf(TARGET))).toBe("expand");
    expect(sqlOf(TARGET)).not.toMatch(/\b(DROP|RENAME|TRUNCATE|DELETE|ALTER)\b/i);
  });

  it("error_log har LogRecord-fälten och error_log_digest en text per byrå och dygn", async () => {
    expect(await columns(pg, "error_log")).toEqual([
      "id", "organization_id", "ts", "level", "event", "source", "location", "code", "message", "request_id",
      "user_id", "outcome", "duration_ms", "attempt", "count", "total", "ids",
    ]);
    expect(await columns(pg, "error_log_digest")).toEqual(["organization_id", "day", "text", "created_at"]);
  });

  it("indexen på (byrå, tid) och (byrå, händelse, tid) finns", async () => {
    expect(await indexes(pg)).toEqual([
      "error_log_digest_pk", "error_log_org_event_ts_idx", "error_log_org_ts_idx", "error_log_pkey",
    ]);
  });

  it("ts får tiden, och samma byrå och dygn får bara en text", async () => {
    await pg.exec(`INSERT INTO error_log (id, organization_id, level, event, source, ids)
      VALUES ('22222222-2222-4222-8222-222222222222', '${ORG}', 'error', 'job.failed', 'server', ARRAY['a'])`);
    const { rows } = await pg.query<{ ts: Date | null }>(`SELECT ts FROM error_log`);
    expect(rows[0]?.ts).not.toBeNull();
    const digest = `INSERT INTO error_log_digest (organization_id, day, text) VALUES ('${ORG}', '2026-11-29', 'x')`;
    await pg.exec(digest);
    await expect(pg.exec(digest)).rejects.toThrow(/error_log_digest_pk/);
  });

  it("migrationen går att köra två gånger", async () => {
    await pg.exec(sqlOf(TARGET));
    expect((await pg.query(`SELECT 1 FROM error_log`)).rows).toHaveLength(1);
    expect(await indexes(pg)).toHaveLength(4);
  });
});
