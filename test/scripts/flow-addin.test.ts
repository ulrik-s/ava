/**
 * Påminnelsen om Outlook-tillägget (tooling/scripts/flow/addin.ts): minnet i
 * statussidans text, när en release kräver att tillägget uppdateras, och
 * raderna som statussidan visar.
 */
import { describe, expect, it } from "vitest-compat";
import {
  type AddinMemory,
  addinLines,
  addinMarker,
  manifestChanged,
  nextAddin,
  readAddinMemory,
} from "../../tooling/scripts/flow/addin";
import type { ChangedFiles } from "../../tooling/scripts/flow/github";
import type { AddinSettings } from "../../tooling/scripts/flow/schema";

const settings: AddinSettings = {
  manifest_url: "https://ava-crm.io/addin/manifest.xml",
  paths: ["office-addin/manifests/outlook-manifest.xml", "office-addin/manifest.ts"],
};
const paths = settings.paths;
const files = (...f: string[]): ChangedFiles => ({ files: f, complete: true });
const memory = (acked: string | null, row: AddinMemory["row"] = null): AddinMemory => ({ acked, row });
const never = (): ChangedFiles => {
  throw new Error("ska inte jämföra");
};

describe("nextAddin", () => {
  it("första körningen (ingen markör, ingen rad) kvitterar den senaste releasen utan påminnelse", () => {
    expect(nextAddin(memory(null), "v0.7.95", never, paths)).toEqual({ acked: "v0.7.95", pending: null, isNew: false });
  });

  it("samma release som den kvitterade ger inget att göra", () => {
    expect(nextAddin(memory("v0.7.95"), "v0.7.95", never, paths)).toEqual({ acked: "v0.7.95", pending: null, isNew: false });
  });

  it("ändrad outlook-manifest.xml ger en ny rad för den senaste releasen", () => {
    const seen: string[] = [];
    const changedSince = (from: string): ChangedFiles => {
      seen.push(from);
      return files("office-addin/manifests/outlook-manifest.xml");
    };
    expect(nextAddin(memory("v0.7.94"), "v0.7.95", changedSince, paths)).toEqual({ acked: "v0.7.94", pending: "v0.7.95", isNew: true });
    expect(seen).toEqual(["v0.7.94"]);
  });

  it("ändrad manifest.ts ger också en ny rad", () => {
    expect(nextAddin(memory("v0.7.94"), "v0.7.95", () => files("office-addin/manifest.ts"), paths).isNew).toBe(true);
  });

  it("bara word-manifestet ändrat ger ingen rad och flyttar markören", () => {
    expect(nextAddin(memory("v0.7.94"), "v0.7.95", () => files("office-addin/manifests/word-manifest.xml"), paths))
      .toEqual({ acked: "v0.7.95", pending: null, isNew: false });
  });

  it("ny release med väntande rad och ny ändring flyttar raden utan isNew, jämfört från radens release", () => {
    const seen: string[] = [];
    const changedSince = (from: string): ChangedFiles => {
      seen.push(from);
      return files("office-addin/manifest.ts");
    };
    const before = memory("v0.7.90", { tag: "v0.7.94", ticked: false });
    expect(nextAddin(before, "v0.7.95", changedSince, paths)).toEqual({ acked: "v0.7.90", pending: "v0.7.95", isNew: false });
    expect(seen).toEqual(["v0.7.94"]);
  });

  it("ny release med väntande rad utan ändring låter raden stå", () => {
    const before = memory("v0.7.90", { tag: "v0.7.94", ticked: false });
    expect(nextAddin(before, "v0.7.95", () => files("src/app/page.tsx"), paths)).toEqual({ acked: "v0.7.90", pending: "v0.7.94", isNew: false });
  });

  it("väntande rad för den senaste releasen står kvar", () => {
    const before = memory("v0.7.90", { tag: "v0.7.95", ticked: false });
    expect(nextAddin(before, "v0.7.95", never, paths)).toEqual({ acked: "v0.7.90", pending: "v0.7.95", isNew: false });
  });

  it("en ibockad ruta blir kvittens och raden försvinner", () => {
    const before = memory("v0.7.90", { tag: "v0.7.95", ticked: true });
    expect(nextAddin(before, "v0.7.95", never, paths)).toEqual({ acked: "v0.7.95", pending: null, isNew: false });
  });

  it("en ibockad ruta för en äldre release jämförs från den", () => {
    const before = memory("v0.7.90", { tag: "v0.7.94", ticked: true });
    expect(nextAddin(before, "v0.7.95", () => files("office-addin/manifest.ts"), paths))
      .toEqual({ acked: "v0.7.94", pending: "v0.7.95", isNew: true });
  });
});

describe("manifestChanged", () => {
  it("träff på en bevakad sökväg", () => {
    expect(manifestChanged(files("README.md", "office-addin/manifest.ts"), paths)).toBe(true);
  });

  it("ingen träff", () => {
    expect(manifestChanged(files("README.md"), paths)).toBe(false);
  });

  it("namnbyte: filesBetween ger både det nya och det gamla namnet (previous_filename)", () => {
    expect(manifestChanged(files("office-addin/manifests/outlook.xml", "office-addin/manifests/outlook-manifest.xml"), paths)).toBe(true);
  });

  it("en ofullständig lista räknas som ändring", () => {
    expect(manifestChanged({ files: ["README.md"], complete: false }, paths)).toBe(true);
  });
});

describe("addinLines", () => {
  it("kryssrutan med release och manifestversion, och de tre stegen med länken ur inställningen", () => {
    expect(addinLines("v0.7.95", settings)).toEqual([
      "- [ ] Uppdatera Outlook-tillägget i admin center (v0.7.95, manifestversion 1.7.95)",
      "   1. Microsoft 365 admin center → Inställningar → Integrerade appar → AVA → Uppdatera tillägget, med manifestet https://ava-crm.io/addin/manifest.xml",
      "   2. Kontrollera att admin center visar manifestversion 1.7.95 eller senare, och att användarna får den nya versionen. Det kan ta 24–72 timmar.",
      "   3. Outlook för Mac: uppdateras det inte, töm hela Wef-mappen (inte enskilda filer).",
    ]);
  });
});

describe("readAddinMemory", () => {
  const page = (box: string): string =>
    [addinMarker("v0.7.90"), "## Väntar på dig", ...addinLines("v0.7.95", settings).map((l) => l.replace("[ ]", box))].join("\n");

  it("läser tillbaka markören och en obockad ruta", () => {
    expect(readAddinMemory(page("[ ]"))).toEqual({ acked: "v0.7.90", row: { tag: "v0.7.95", ticked: false } });
  });

  it("läser tillbaka en ibockad ruta", () => {
    expect(readAddinMemory(page("[x]"))).toEqual({ acked: "v0.7.90", row: { tag: "v0.7.95", ticked: true } });
  });

  it("en tom sida har inget minne", () => {
    expect(readAddinMemory("# Agentkedjans status")).toEqual({ acked: null, row: null });
  });
});
