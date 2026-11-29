/** Standardlayouter för batch 2 (#1184) — varje panel placeras exakt en gång. */
import { describe, expect, it } from "vitest-compat";
import { jobsLayout } from "@/app/jobs/_jobs-layout";
import { paymentImportLayout } from "@/app/payments/import/_import-layout";
import { profileLayout } from "@/app/profile/_profile-layout";
import { reportsLayout } from "@/app/reports/_reports-layout";
import { settingsLayout } from "@/app/settings/_settings-layout";
import type { AddPanel, DefaultLayout } from "@/components/layout/dock-workspace";

function record(layout: DefaultLayout, screen: "laptop" | "large") {
  const calls: Array<{ id: string; opts: Parameters<AddPanel>[1] }> = [];
  layout((id, opts) => { calls.push({ id, opts }); }, screen);
  return calls;
}

const CASES: Array<[string, DefaultLayout, string[]]> = [
  ["inställningar", settingsLayout, ["atgarder", "backup", "datasource", "devices", "external", "ledger", "matter-types", "offices", "org", "resor", "tags", "views", "watchlist"]],
  ["rapporter", reportsLayout, ["ar", "chart", "matters", "summary", "unbilled", "weekly"]],
  ["jobbkö", jobsLayout, ["active", "history"]],
  ["profil", profileLayout, ["basics", "integrations"]],
  ["betalfilsimport", paymentImportLayout, ["file", "match", "receivables"]],
];

describe("standardlayouter, batch 2", () => {
  for (const [name, layout, ids] of CASES) {
    it.each(["laptop", "large"] as const)(`${name} (%s): varje panel exakt en gång`, (screen) => {
      expect(record(layout, screen).map((c) => c.id).sort()).toEqual(ids);
    });
  }

  it("inställningar på stor skärm: tre kolumner", () => {
    expect(record(settingsLayout, "large").find((c) => c.id === "atgarder")?.opts?.position).toEqual({ referencePanel: "ledger", direction: "right" });
  });

  it.each(["laptop", "large"] as const)("inställningar (%s): Frister står direkt efter Standardåtgärder (#1912)", (screen) => {
    const ids = record(settingsLayout, screen).map((c) => c.id);
    expect(ids.indexOf("watchlist")).toBe(ids.indexOf("atgarder") + 1);
  });

  it.each(["laptop", "large"] as const)("inställningar (%s): Resor står i samma grupp som Standardåtgärder (#2294)", (screen) => {
    const calls = record(settingsLayout, screen);
    const ids = calls.map((c) => c.id);
    expect(ids.indexOf("resor")).toBe(ids.indexOf("watchlist") + 1);
    expect(calls.find((c) => c.id === "resor")?.opts).toEqual(calls.find((c) => c.id === "watchlist")?.opts);
  });
});
