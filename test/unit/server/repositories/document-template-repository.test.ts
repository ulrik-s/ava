/**
 * DocumentTemplateRepository-paritet (ADR 0020) — in-memory + Drizzle (pglite).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest-compat";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import { documentTemplates, users } from "@/lib/server/db/schema";
import type { DocumentTemplateRepository } from "@/lib/server/repositories/document-template-repository";
import { DrizzleDocumentTemplateRepository } from "@/lib/server/repositories/drizzle-document-template-repository";
import { InMemoryDocumentTemplateRepository } from "@/lib/server/repositories/in-memory-document-template-repository";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { asId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import { createTestDb, type TestDbHandle } from "../db/pg-test-db";

describe("DocumentTemplateRepository — in-memory", () => {
  it("listForOrg + getByIdInOrg (med skapar-namn)", async () => {
    const t1 = asId<"DocumentTemplateId">(uuidv7());
    const userId = uuidv7();
    const source = prebakeJoins({
      users: [{ id: userId, name: "Anna" }],
      documentTemplates: [
        { id: t1, organizationId: "org-1", name: "Avtal", category: "A", content: "x", createdById: userId },
      ],
    });
    const repo = new InMemoryDocumentTemplateRepository(new LocalStore(source, async () => {}));
    const list = await repo.listForOrg(asId<"OrganizationId">("org-1"));
    expect(list).toHaveLength(1);
    expect(list[0]!.createdBy?.name).toBe("Anna");
    expect(await repo.getByIdInOrg(t1, asId<"OrganizationId">("org-1"))).toMatchObject({ id: t1 });
    expect(await repo.getByIdInOrg(t1, asId<"OrganizationId">("org-2"))).toBeNull();
  });
});

describe("DocumentTemplateRepository — Drizzle (pglite)", () => {
  let handle: TestDbHandle;
  beforeAll(async () => { handle = await createTestDb(); });
  afterAll(async () => { await handle.close(); });

  it("listForOrg (join skapare) + getByIdInOrg", async () => {
    const db = handle.db;
    const org = asId<"OrganizationId">(uuidv7());
    const userId = uuidv7();
    const t1 = asId<"DocumentTemplateId">(uuidv7());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
    await db.insert(users).values(v({ id: userId, organizationId: org, email: "a@x", name: "Anna" }));
    await db.insert(documentTemplates).values(v({ id: t1, organizationId: org, name: "Avtal", category: "A", content: "x", createdById: userId }));
    const repo = new DrizzleDocumentTemplateRepository(handle.db);
    const list = await repo.listForOrg(org);
    expect(list).toHaveLength(1);
    expect(list[0]!.createdBy?.name).toBe("Anna");
    expect(await repo.getByIdInOrg(t1, org)).toMatchObject({ id: t1 });
    expect(await repo.getByIdInOrg(t1, asId<"OrganizationId">(uuidv7()))).toBeNull();
  });
});

/** Mallens sort (#2312): samma testfall mot båda implementationerna. */
describe("DocumentTemplateRepository — mallens sort (#2312)", () => {
  const ORG = asId<"OrganizationId">(uuidv7());
  const OTHER = asId<"OrganizationId">(uuidv7());
  const DELETED_ONLY = asId<"OrganizationId">(uuidv7());
  const userId = uuidv7();
  const own = asId<"DocumentTemplateId">(uuidv7());
  const html = asId<"DocumentTemplateId">(uuidv7());
  const deleted = asId<"DocumentTemplateId">(uuidv7());
  const other = asId<"DocumentTemplateId">(uuidv7());
  const tpl = (id: string, organizationId: string, extra: Record<string, unknown>) => ({
    id, organizationId, name: "Mall", content: `innehåll ${id}`, createdById: userId, ...extra,
  });
  const ownRow = tpl(own, ORG, { engineKey: "FAKTURA", basedOnVersion: 1 });
  const htmlRow = tpl(html, ORG, {});
  const otherRow = tpl(other, OTHER, { engineKey: "FAKTURA", basedOnVersion: 2 });
  const deletedRow = tpl(deleted, DELETED_ONLY, { engineKey: "FAKTURA", basedOnVersion: 1, deletedAt: new Date("2026-01-01") });
  // Mallens språk (#2407): två ärendedokument i layoutspråket i samma byrå, och en HTML-mall att göra om.
  const brev = asId<"DocumentTemplateId">(uuidv7());
  const fullmakt = asId<"DocumentTemplateId">(uuidv7());
  const toConvert = asId<"DocumentTemplateId">(uuidv7());
  const brevRow = tpl(brev, ORG, { markup: "LAYOUT" });
  const fullmaktRow = tpl(fullmakt, ORG, { markup: "LAYOUT" });
  const toConvertRow = tpl(toConvert, ORG, {});
  const rows = [ownRow, htmlRow, otherRow, deletedRow, brevRow, fullmaktRow, toConvertRow];

  const contract = (name: string, makeRepo: () => Promise<DocumentTemplateRepository>) => {
    it(`${name}: listForOrg ger sort och version men inte content`, async () => {
      const list = await (await makeRepo()).listForOrg(ORG);
      const byId = new Map(list.map((r) => [r.id, r]));
      expect(byId.get(own)).toMatchObject({ engineKey: "FAKTURA", basedOnVersion: 1 });
      expect(byId.get(html)).toMatchObject({ engineKey: null, basedOnVersion: null });
      expect(list.every((r) => !("content" in r))).toBe(true);
    });

    it(`${name}: listForOrg och getByIdInOrg ger mallens språk, flera i layoutspråket per byrå (#2407)`, async () => {
      const repo = await makeRepo();
      const byId = new Map((await repo.listForOrg(ORG)).map((r) => [r.id, r.markup]));
      expect([byId.get(brev), byId.get(fullmakt), byId.get(html), byId.get(own)]).toEqual(["LAYOUT", "LAYOUT", null, null]);
      expect(await repo.getByIdInOrg(brev, ORG)).toMatchObject({ markup: "LAYOUT", content: `innehåll ${brev}` });
    });

    it(`${name}: update sparar språket på en HTML-mall (#2407)`, async () => {
      const repo = await makeRepo();
      await repo.update(toConvert, { markup: "LAYOUT" });
      expect(await repo.getByIdInOrg(toConvert, ORG)).toMatchObject({ markup: "LAYOUT" });
    });

    it(`${name}: getByEngineKeyInOrg ger byråns mall med content, aldrig en annan byrås eller en raderad`, async () => {
      const repo = await makeRepo();
      expect(await repo.getByEngineKeyInOrg("FAKTURA", ORG)).toMatchObject({ id: own, content: `innehåll ${own}`, createdBy: { name: "Anna" } });
      expect(await repo.getByEngineKeyInOrg("FAKTURA", OTHER)).toMatchObject({ id: other, basedOnVersion: 2 });
      expect(await repo.getByEngineKeyInOrg("FAKTURA", DELETED_ONLY)).toBeNull();
      expect(await repo.getByEngineKeyInOrg("FAKTURA", asId<"OrganizationId">(uuidv7()))).toBeNull();
    });
  };

  contract("in-memory", () => Promise.resolve(new InMemoryDocumentTemplateRepository(new LocalStore(prebakeJoins({
    users: [{ id: userId, name: "Anna" }],
    documentTemplates: rows,
  }), async () => {}))));

  let handle: TestDbHandle | undefined;
  afterAll(async () => { await handle?.close(); });
  contract("Drizzle", async () => {
    if (!handle) {
      handle = await createTestDb();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (o: Record<string, unknown>) => ({ version: 1, ...o }) as any;
      await handle.db.insert(users).values(v({ id: userId, organizationId: ORG, email: "anna@x", name: "Anna" }));
      await handle.db.insert(documentTemplates).values(rows.map(v));
    }
    return new DrizzleDocumentTemplateRepository(handle.db);
  });
});
