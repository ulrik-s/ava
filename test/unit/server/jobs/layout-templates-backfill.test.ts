/**
 * Uppstartsfyllningen "dokumentmallar i layoutspråket" (#2410, ADR 0042,
 * beslut 4) mot en riktig in-memory-store: en HTML-mall som går att göra om blir
 * en ny rad i layoutspråket och originalet mjukraderas; resten rörs inte, en
 * omkörning gör ingenting, ett fel stoppar inte de andra och loggen säger bara antal.
 */
import { describe, expect, it, vi } from "vitest-compat";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import { backfillLayoutTemplates } from "@/lib/server/jobs/layout-templates-backfill";
import { runStartupBackfills, STARTUP_BACKFILLS } from "@/lib/server/jobs/startup-backfills";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import type { Repositories } from "@/lib/server/repositories/repositories";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { layoutTemplateFromHtml } from "@/lib/shared/documents/html-template-to-layout";
import { asId, type DocumentTemplateId, type OrganizationId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-a");
const OTHER = asId<"OrganizationId">("org-b");
const HTML = "<h1>Fullmakt</h1><p>{{klient.name}} ger {{generatedBy.name}} fullmakt.</p>";
const id = asId<"DocumentTemplateId">;

const tpl = (tid: string, extra: Record<string, unknown>) => ({
  id: tid, organizationId: ORG, createdById: "u1", name: `Mall ${tid}`, description: null, category: null, ...extra,
});

/** Storen bakom repona; `findFirst` ser också mjukraderade rader. */
let store: LocalStore;

/** En rad som den ligger i storen, också mjukraderad. */
const stored = (tid: string) => store.documentTemplates.findFirst({ where: { id: tid } });

function setup() {
  const source = prebakeJoins({
    organizations: [{ id: ORG, name: "Byrån" }, { id: OTHER, name: "Andra byrån" }],
    users: [{ id: "u1", organizationId: ORG, email: "a@x", name: "Anna", role: "ADMIN" }],
    documentTemplates: [
      tpl("t-html", { name: "Hemlig fullmakt", description: "Klientfullmakt", category: "Allmänt", content: HTML }),
      tpl("t-table", { content: "<table><tr><td>x</td></tr></table>" }),
      tpl("t-motor", { content: "<p>x</p>", engineKey: "FAKTURA", basedOnVersion: 1 }),
      tpl("t-layout", { content: "<document/>", markup: "LAYOUT" }),
      tpl("t-raderad", { content: "<p>x</p>", deletedAt: new Date("2026-01-01") }),
      tpl("t-annan", { organizationId: OTHER, content: "<p>x</p>" }),
    ],
  });
  store = new LocalStore(source, async () => {});
  return buildInMemoryRepositories(store);
}

/** Byråns levande mallar, efter namn. */
async function live(repos: Repositories, org = ORG) {
  const rows = await repos.documentTemplates.listForOrg(org);
  return Promise.all(rows.map(async (r) => repos.documentTemplates.getByIdInOrg(r.id, org)));
}

describe("backfillLayoutTemplates", () => {
  it("gör om en HTML-mall till en ny rad i layoutspråket och mjukraderar originalet", async () => {
    const repos = setup();
    expect(await backfillLayoutTemplates(repos, [ORG], () => {})).toEqual({ converted: 1, leftInHtml: 1, failed: 0 });
    const converted = (await live(repos)).find((t) => t?.name === "Hemlig fullmakt");
    const expected = layoutTemplateFromHtml("Hemlig fullmakt", HTML);
    if (!expected.ok) throw new Error("exemplet ska gå att göra om");
    expect(converted).toMatchObject({
      description: "Klientfullmakt", category: "Allmänt", content: expected.markup, markup: "LAYOUT",
      organizationId: ORG, createdById: "u1",
    });
    expect(converted?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
    expect(await repos.documentTemplates.getByIdInOrg(id("t-html"), ORG)).toBeNull();
    const original = await stored("t-html");
    expect(original?.content).toBe(HTML);
    expect(original?.deletedAt).toBeTruthy();
  });

  it("rör inte en mall som inte går att göra om, motormallar, mallar i layoutspråket, raderade rader eller andra byråer", async () => {
    const repos = setup();
    const untouched = ["t-table", "t-motor", "t-layout", "t-raderad", "t-annan"];
    const before = structuredClone(await Promise.all(untouched.map(stored)));
    await backfillLayoutTemplates(repos, [ORG], () => {});
    const after = await Promise.all(untouched.map(stored));
    expect(after).toEqual(before);
    expect((await live(repos, OTHER)).map((t) => t?.id)).toEqual(["t-annan"]);
  });

  it("är idempotent: andra körningen gör inget", async () => {
    const repos = setup();
    await backfillLayoutTemplates(repos, [ORG], () => {});
    const first = await live(repos);
    expect(await backfillLayoutTemplates(repos, [ORG], () => {})).toEqual({ converted: 0, leftInHtml: 1, failed: 0 });
    expect(await live(repos)).toEqual(first);
  });

  it("ett fel för en mall räknas och loggas med id:t, och stoppar inte de andra", async () => {
    const repos = setup();
    const getById = repos.documentTemplates.getByIdInOrg.bind(repos.documentTemplates);
    vi.spyOn(repos.documentTemplates, "getByIdInOrg").mockImplementation((tid: DocumentTemplateId, org: OrganizationId) =>
      tid === "t-table" ? Promise.reject(new Error("db borta")) : getById(tid, org));
    const errors: string[] = [];
    expect(await backfillLayoutTemplates(repos, [ORG], (m) => errors.push(m))).toEqual({ converted: 1, leftInHtml: 0, failed: 1 });
    expect(errors).toEqual(["mall t-table: Error: db borta"]);
  });

  it("en byrå vars mallar inte går att lista räknas som ett fel; nästa byrå fylls ändå", async () => {
    const repos = setup();
    const list = repos.documentTemplates.listForOrg.bind(repos.documentTemplates);
    vi.spyOn(repos.documentTemplates, "listForOrg").mockImplementation((org: OrganizationId) =>
      org === OTHER ? Promise.reject(new Error("timeout")) : list(org));
    const errors: string[] = [];
    expect(await backfillLayoutTemplates(repos, [OTHER, ORG], (m) => errors.push(m))).toEqual({ converted: 1, leftInHtml: 1, failed: 1 });
    expect(errors).toEqual(["byrå org-b: Error: timeout"]);
  });
});

describe("registret: dokumentmallar i layoutspråket", () => {
  const entry = STARTUP_BACKFILLS.find((b) => b.name === "dokumentmallar i layoutspråket");

  it("ägs av #2410 och tas bort senast 2027-03-31", () => {
    expect(entry).toMatchObject({ ownerIssue: "ulrik-s/ava#2410", removeBy: "2027-03-31" });
  });

  it("loggar bara antal, aldrig mallens namn eller innehåll", async () => {
    if (!entry) throw new Error("fyllningen saknas i registret");
    const repos = setup();
    const lines: string[] = [];
    await runStartupBackfills({ deps: { repos, organizationIds: [ORG] }, log: (m) => lines.push(m), backfills: [entry] });
    expect(lines.at(-1)).toBe("uppstartsfyllning dokumentmallar i layoutspråket: klar — 1 gjorda om, 1 kvar i HTML, 0 fel");
    expect(lines.join("\n")).not.toMatch(/Hemlig|klient\.name/);
  });
});
