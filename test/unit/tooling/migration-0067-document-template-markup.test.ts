/**
 * Migration 0067 (#2407) mot en in-process Postgres (PGlite): dokumentmallens
 * språk (`markup`), `NULL` för befintliga mallar (HTML). Inget index: en byrå
 * kan ha hur många ärendedokument i layoutspråket som helst. Migrationen är
 * expand och går att köra igen. Drizzle-schemat speglar kolumnen.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { getTableColumns } from "drizzle-orm";
import { documentTemplates } from "@/lib/server/db/schema";

const DIR = "tooling/db/migrations";
const TARGET = "0067_document_template_markup.sql";
const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "33333333-3333-4333-8333-333333333333";
const OLD = "44444444-4444-4444-8444-444444444444";

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string): string => readFileSync(`${DIR}/${f}`, "utf8");

const insertLayout = (id: string): string => `
  INSERT INTO document_templates (id, organization_id, name, content, created_by_id, markup)
  VALUES ('${id}', '${ORG}', 'Brev', '<document/>', '${USER}', 'LAYOUT')`;

describe("migration 0067 — dokumentmallens språk", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const f of files.filter((f) => f < TARGET)) await pg.exec(sqlOf(f));
    await pg.exec(`INSERT INTO organizations (id, name) VALUES ('${ORG}', 'Byrå')`);
    await pg.exec(`INSERT INTO document_templates (id, organization_id, name, content, created_by_id)
      VALUES ('${OLD}', '${ORG}', 'Gammal', '<p>x</p>', '${USER}')`);
    await pg.exec(sqlOf(TARGET));
  });
  afterAll(async () => { await pg.close(); });

  it("kolumnen finns, är text, kan vara NULL och saknar standardvärde", async () => {
    const { rows } = await pg.query(`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'document_templates' AND column_name = 'markup'`);
    expect(rows).toEqual([{ data_type: "text", is_nullable: "YES", column_default: null }]);
  });

  it("en befintlig mall har NULL (HTML), och migrationen går att köra igen", async () => {
    await pg.exec(sqlOf(TARGET));
    const { rows } = await pg.query(`SELECT markup FROM document_templates WHERE id = '${OLD}'`);
    expect(rows).toEqual([{ markup: null }]);
  });

  it("flera mallar i layoutspråket per byrå krockar inte med indexet från 0064", async () => {
    await pg.exec(insertLayout("55555555-5555-4555-8555-555555555551"));
    await pg.exec(insertLayout("55555555-5555-4555-8555-555555555552"));
    const { rows } = await pg.query(`SELECT count(*)::int AS n FROM document_templates WHERE markup = 'LAYOUT'`);
    expect(rows).toEqual([{ n: 2 }]);
  });

  it("migrationen är expand och skapar inget index (ADR 0019)", () => {
    const sql = sqlOf(TARGET);
    expect(sql.split("\n")[0]).toBe("-- kind: expand");
    expect(sql).not.toMatch(/CREATE (UNIQUE )?INDEX/i);
  });

  it("Drizzle-schemat speglar kolumnen", () => {
    const { markup } = getTableColumns(documentTemplates);
    expect([markup.name, markup.notNull, markup.dataType, markup.hasDefault]).toEqual(["markup", false, "string", false]);
  });
});
