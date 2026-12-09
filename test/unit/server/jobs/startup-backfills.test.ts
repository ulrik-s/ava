/**
 * Uppstartsfyllningarna (#2177): registret (namn, ägar-issue, slutdatum) och
 * runnern. En post vars `removeBy` har passerats fäller testet, så en gammal
 * fyllning tvingas bort i stället för att köras vid varje start för alltid.
 */
import { describe, expect, it } from "vitest-compat";
import { LocalStore } from "@/lib/server/data-store/in-memory/local-store";
import {
  runStartupBackfills, STARTUP_BACKFILLS, type StartupBackfill, type StartupBackfillDeps,
} from "@/lib/server/jobs/startup-backfills";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import { prebakeJoins } from "@/lib/shared/demo-source";
import { asId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-a");
const repos = buildInMemoryRepositories(new LocalStore(prebakeJoins({ organizations: [{ id: ORG, name: "Byrån", matterTypes: [] }] }), async () => {}));
const deps = { repos, organizationIds: [ORG] };

/** Dagens datum som `YYYY-MM-DD` (UTC). */
const today = (): string => new Date().toISOString().slice(0, 10);

function backfill(name: string, run: StartupBackfill["run"]): StartupBackfill {
  return { name, run, ownerIssue: "ulrik-s/ava#2177", removeBy: "2099-12-31" };
}

describe("STARTUP_BACKFILLS", () => {
  it.each(STARTUP_BACKFILLS.map((b) => [b.name, b] as const))("%s har inte passerat sitt slutdatum — ta bort den", (_name, b) => {
    expect(b.removeBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(b.removeBy))).toBe(false);
    expect(b.removeBy >= today()).toBe(true);
  });

  it("varje post har ett unikt namn och ett ägar-issue", () => {
    const names = STARTUP_BACKFILLS.map((b) => b.name);
    expect(new Set(names).size).toBe(names.length);
    for (const b of STARTUP_BACKFILLS) {
      expect(b.ownerIssue).toMatch(/^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+|[\w.-]+\/[\w.-]+#\d+)$/);
    }
  });

  it("flytten av frister är borttagen; raderna raderas av migration 0058 (#2214)", () => {
    expect(STARTUP_BACKFILLS.map((b) => b.name)).not.toContain("frister");
  });

  it("kundförlust är borttagen; inga BAD_DEBT-fakturor saknar post längre (#2326)", () => {
    expect(STARTUP_BACKFILLS.map((b) => b.name)).not.toContain("kundförlust");
  });

  it("registret kör dokumenttyper, låsen, slutregleringens kostnadsräkning och dokumentmallarna mot byrån", async () => {
    const lines: string[] = [];
    await runStartupBackfills({ deps, log: (m) => lines.push(m) });
    expect(lines.filter((l) => l.includes(": klar — "))).toEqual([
      "uppstartsfyllning dokumenttyper: klar — 0 dokument, 0 byråer flyttade, 0 fel",
      "uppstartsfyllning kostnadsräkningslås: klar — 0 tidsposter och 0 utlägg upplåsta i 0 kostnadsräkningar, 0 hoppade över (utan periodTo), 0 fel",
      "uppstartsfyllning slutregleringens kostnadsräkning: klar — 0 kopplade, 0 lämnade, 0 fel",
      "uppstartsfyllning dokumentmallar i layoutspråket: klar — 0 gjorda om, 0 kvar i HTML, 0 fel",
    ]);
  });

  it("kostnadsräkningslås ägs av #2356 och tas bort senast 2027-03-31", () => {
    expect(STARTUP_BACKFILLS.find((b) => b.name === "kostnadsräkningslås")).toMatchObject({
      ownerIssue: "ulrik-s/ava#2356", removeBy: "2027-03-31",
    });
  });
});

describe("runStartupBackfills", () => {
  it("loggar start och resultat, och fel per rad med fyllningens namn", async () => {
    const lines: string[] = [];
    let seen: StartupBackfillDeps | undefined;
    const ok = backfill("prov", (d) => {
      seen = d;
      d.onError("rad 7: trasig");
      d.log("KR-2026-0001: 2 rader");
      return Promise.resolve("3 rader");
    });
    await runStartupBackfills({ deps, log: (m) => lines.push(m), backfills: [ok] });
    expect(lines).toEqual([
      "uppstartsfyllning prov: startar (tas bort senast 2099-12-31, ulrik-s/ava#2177)",
      "uppstartsfyllning prov: rad 7: trasig",
      "uppstartsfyllning prov: KR-2026-0001: 2 rader",
      "uppstartsfyllning prov: klar — 3 rader",
    ]);
    expect(seen?.repos).toBe(repos);
    expect(seen?.organizationIds).toEqual([ORG]);
  });

  it("en fyllning som kastar loggas och stoppar inte nästa; runnern avvisas aldrig", async () => {
    const lines: string[] = [];
    const order: string[] = [];
    const broken = backfill("trasig", () => { order.push("trasig"); return Promise.reject(new Error("db borta")); });
    const next = backfill("nästa", () => { order.push("nästa"); return Promise.resolve("klart"); });
    await expect(runStartupBackfills({ deps, log: (m) => lines.push(m), backfills: [broken, next] })).resolves.toBeUndefined();
    expect(order).toEqual(["trasig", "nästa"]);
    expect(lines).toContain("uppstartsfyllning trasig: misslyckades — Error: db borta");
    expect(lines).toContain("uppstartsfyllning nästa: klar — klart");
  });

  it("en fyllning som kastar synkront fångas också", async () => {
    const lines: string[] = [];
    const sync = backfill("synk", () => { throw new Error("direkt"); });
    await runStartupBackfills({ deps, log: (m) => lines.push(m), backfills: [sync] });
    expect(lines.at(-1)).toBe("uppstartsfyllning synk: misslyckades — Error: direkt");
  });
});
