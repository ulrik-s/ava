/**
 * Migration 0062 (#2293) mot en in-process Postgres (PGlite): byråns
 * reseplatser är en `jsonb`-kolumn `NOT NULL DEFAULT '[]'`, en befintlig byrå
 * får en tom lista, och migreringen går att köra igen. Drizzle-schemat
 * speglar kolumnen.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { getTableColumns } from "drizzle-orm";
import { organizations } from "@/lib/server/db/schema";

const DIR = "tooling/db/migrations";
const TARGET = "0062_org_travel_places.sql";
const ORG = "11111111-1111-4111-8111-111111111111";

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string): string => readFileSync(`${DIR}/${f}`, "utf8");

describe("migration 0062 — byråns reseplatser", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const f of files.filter((f) => f < TARGET)) await pg.exec(sqlOf(f));
    await pg.exec(`INSERT INTO organizations (id, name) VALUES ('${ORG}', 'Byrå')`);
    await pg.exec(sqlOf(TARGET));
  });
  afterAll(async () => { await pg.close(); });

  it("kolumnen är jsonb, NOT NULL med en tom lista som standard", async () => {
    const { rows } = await pg.query(`
      SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'organizations' AND column_name = 'travel_places'`);
    expect(rows).toEqual([{ column_name: "travel_places", data_type: "jsonb", is_nullable: "NO", column_default: "'[]'::jsonb" }]);
  });

  it("en befintlig byrå får en tom lista, och migreringen går att köra igen", async () => {
    await pg.exec(sqlOf(TARGET));
    const { rows } = await pg.query(`SELECT travel_places FROM organizations WHERE id = '${ORG}'`);
    expect(rows).toEqual([{ travel_places: [] }]);
  });

  it("märkt expand (ADR 0019)", () => {
    expect(sqlOf(TARGET).split("\n")[0]).toBe("-- kind: expand");
  });

  it("Drizzle-schemat speglar kolumnen", () => {
    const col = getTableColumns(organizations).travelPlaces;
    expect([col.name, col.notNull, col.dataType, col.hasDefault]).toEqual(["travel_places", true, "json", true]);
  });
});
