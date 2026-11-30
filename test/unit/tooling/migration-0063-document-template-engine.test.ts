/**
 * Migrationerna 0063 och 0064 (#2312) mot en in-process Postgres (PGlite):
 * dokumentmallens sort (`engine_key`) och standardversion (`based_on_version`),
 * båda `NULL` för befintliga mallar (0063, expand), och ett unikt partiellt
 * index så att en byrå har högst en mall per sort (0064, contract). Båda går
 * att köra igen. Drizzle-schemat speglar dem.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { documentTemplates } from "@/lib/server/db/schema";

const DIR = "tooling/db/migrations";
const TARGET = "0063_document_template_engine.sql";
const INDEX = "0064_document_template_engine_key_unique.sql";
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const OLD = "44444444-4444-4444-8444-444444444444";

const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
const sqlOf = (f: string): string => readFileSync(`${DIR}/${f}`, "utf8");

const insert = (id: string, org: string, engineKey: string | null, deleted = false): string => `
  INSERT INTO document_templates (id, organization_id, name, content, created_by_id, engine_key, based_on_version, deleted_at)
  VALUES ('${id}', '${org}', 'Mall', 'x', '${USER}', ${engineKey ? `'${engineKey}'` : "NULL"},
          ${engineKey ? 1 : "NULL"}, ${deleted ? "now()" : "NULL"})`;

describe("migration 0063 — dokumentmallens sort och standardversion", () => {
  let pg: PGlite;

  beforeAll(async () => {
    pg = new PGlite();
    for (const f of files.filter((f) => f < TARGET)) await pg.exec(sqlOf(f));
    await pg.exec(`INSERT INTO organizations (id, name) VALUES ('${ORG}', 'Byrå'), ('${OTHER_ORG}', 'Annan')`);
    await pg.exec(`INSERT INTO document_templates (id, organization_id, name, content, created_by_id)
      VALUES ('${OLD}', '${ORG}', 'Gammal', 'x', '${USER}')`);
    await pg.exec(sqlOf(TARGET));
    await pg.exec(sqlOf(INDEX));
  });
  afterAll(async () => { await pg.close(); });

  it("kolumnerna finns och kan vara NULL", async () => {
    const { rows } = await pg.query(`
      SELECT column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'document_templates' AND column_name IN ('engine_key', 'based_on_version')
      ORDER BY column_name`);
    expect(rows).toEqual([
      { column_name: "based_on_version", data_type: "integer", is_nullable: "YES" },
      { column_name: "engine_key", data_type: "text", is_nullable: "YES" },
    ]);
  });

  it("en befintlig mall har NULL i båda, och migreringarna går att köra igen", async () => {
    await pg.exec(sqlOf(TARGET));
    await pg.exec(sqlOf(INDEX));
    const { rows } = await pg.query(`SELECT engine_key, based_on_version FROM document_templates WHERE id = '${OLD}'`);
    expect(rows).toEqual([{ engine_key: null, based_on_version: null }]);
  });

  it("indexet tillåter en mall per sort och byrå, men flera HTML-mallar och raderade kopior", async () => {
    await pg.exec(insert("55555555-5555-4555-8555-555555555551", ORG, "FAKTURA"));
    await pg.exec(insert("55555555-5555-4555-8555-555555555552", OTHER_ORG, "FAKTURA"));
    await pg.exec(insert("55555555-5555-4555-8555-555555555553", ORG, null));
    await pg.exec(insert("55555555-5555-4555-8555-555555555554", ORG, "FAKTURA", true));
    await expect(pg.exec(insert("55555555-5555-4555-8555-555555555555", ORG, "FAKTURA"))).rejects.toThrow(/duplicate key/);
  });

  it("kolumnerna är expand, det unika indexet contract (ADR 0019)", () => {
    expect(sqlOf(TARGET).split("\n")[0]).toBe("-- kind: expand");
    expect(sqlOf(INDEX).split("\n")[0]).toBe("-- kind: contract");
  });

  it("Drizzle-schemat speglar kolumnerna och indexet", () => {
    const { engineKey, basedOnVersion } = getTableColumns(documentTemplates);
    expect([engineKey.name, engineKey.notNull, engineKey.dataType]).toEqual(["engine_key", false, "string"]);
    expect([basedOnVersion.name, basedOnVersion.notNull, basedOnVersion.dataType]).toEqual(["based_on_version", false, "number"]);
    const idx = getTableConfig(documentTemplates).indexes.map((i) => [i.config.name, i.config.unique]);
    expect(idx).toContainEqual(["document_templates_org_engine_key_uq", true]);
  });
});
