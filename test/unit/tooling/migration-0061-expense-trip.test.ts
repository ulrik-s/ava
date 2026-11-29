/**
 * Migration 0061 (#2292) mot en in-process Postgres (PGlite): resan på
 * utlägget är en nullbar `jsonb`-kolumn utan standardvärde, ett befintligt
 * utlägg får NULL (ingen ifyllnad), och migreringen går att köra igen.
 * Drizzle-schemat speglar kolumnen.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { getTableColumns } from "drizzle-orm";
import { expenses } from "@/lib/server/db/schema";

const DIR = "tooling/db/migrations";
const TARGET = "0061_expense_trip.sql";
const ORG = "11111111-1111-4111-8111-111111111111";
const MATTER = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const EXPENSE = "44444444-4444-4444-8444-444444444444";

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string): string => readFileSync(`${DIR}/${f}`, "utf8");

describe("migration 0061 — resan på utlägget", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const f of files.filter((f) => f < TARGET)) await pg.exec(sqlOf(f));
    await pg.exec(`INSERT INTO organizations (id, name) VALUES ('${ORG}', 'Byrå')`);
    await pg.exec(`INSERT INTO matters (id, organization_id, matter_number, title) VALUES ('${MATTER}', '${ORG}', '2026-1', 'Ärende')`);
    await pg.exec(`INSERT INTO expenses (id, user_id, matter_id, date, amount, description)
      VALUES ('${EXPENSE}', '${USER}', '${MATTER}', now(), 100, 'Tåg')`);
    await pg.exec(sqlOf(TARGET));
  });
  afterAll(async () => { await pg.close(); });

  it("kolumnen är nullbar jsonb utan standardvärde", async () => {
    const { rows } = await pg.query(`
      SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'expenses' AND column_name = 'trip'`);
    expect(rows).toEqual([{ column_name: "trip", data_type: "jsonb", is_nullable: "YES", column_default: null }]);
  });

  it("ett befintligt utlägg får NULL, och migreringen går att köra igen", async () => {
    await pg.exec(sqlOf(TARGET));
    const { rows } = await pg.query(`SELECT trip FROM expenses WHERE id = '${EXPENSE}'`);
    expect(rows).toEqual([{ trip: null }]);
  });

  it("märkt expand (ADR 0019)", () => {
    expect(sqlOf(TARGET).split("\n")[0]).toBe("-- kind: expand");
  });

  it("Drizzle-schemat speglar kolumnen", () => {
    const col = getTableColumns(expenses).trip;
    expect([col.name, col.notNull, col.dataType]).toEqual(["trip", false, "json"]);
  });
});
