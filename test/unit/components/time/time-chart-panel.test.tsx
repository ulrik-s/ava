/**
 * `TimeChartPanel` (#2110) — rutan Stapeldiagram: vyval, period, staplar och
 * den valda stapelns ärenden. `timeEntry.chart` svarar över `fakeTrpcLink` och
 * sparar sina indata; svaret byggs med den riktiga `buildTimeChart`. Pilarna
 * och den sparade vyn (`prefs`, `chart.time`) kom i #2111.
 */
import { screen, fireEvent } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, it, expect, beforeEach } from "vitest-compat";
import { TimeChartPanel } from "@/components/time/time-chart-panel";
import { asId } from "@/lib/shared/schemas/ids";
import { buildTimeChart, type TimeChartEntry, type TimeChartGranularity } from "@/lib/shared/time-chart";
import { callsTo, settled } from "../../../helpers/trpc-both-fake";
import { never } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

interface ChartInput { userId?: string; from: string; to: string; granularity: TimeChartGranularity }

const state = { entries: [] as TimeChartEntry[], loading: false, pref: undefined as unknown };
let view: SeededTrpcRender;

/** Renderar rutan med personens sparade vy i cachen och väntar in diagrammet. */
async function render(ui: ReactElement): Promise<SeededTrpcRender> {
  view = renderWithSeededTrpc(ui, {
    "timeEntry.chart": (input) => state.loading ? never() : buildTimeChart({ entries: state.entries, ...(input as ChartInput) }),
    "prefs.save": () => ({}),
    "prefs.get": () => ({ user: state.pref ?? null, org: null }),
  }, (t, qc) => seedQuery(qc, t.prefs.get.queryKey({ key: "chart.time" }), { user: state.pref ?? null, org: null }));
  if (!state.loading) await settled(view);
  return view;
}

/** Klickar på knappen och väntar tills den nya perioden svarat. */
async function click(name: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name }));
  await settled(view);
}

const USER = asId<"UserId">("u1");
const M1 = { id: "m1", matterNumber: "2026-0016", title: "Bodelning" };
const M2 = { id: "m2", matterNumber: "2026-0002", title: "Vårdnad" };

function entry(date: string, minutes: number, billable: boolean, matter: TimeChartEntry["matter"]): TimeChartEntry {
  return { date: `${date}T10:00:00Z`, minutes, billable, matter };
}

function lastCall(): unknown {
  return callsTo(view.fake, "timeEntry.chart").at(-1);
}

beforeEach(() => {
  state.loading = false;
  state.pref = undefined;
  state.entries = [
    entry("2026-11-23", 390, true, M1),
    entry("2026-11-24", 180, false, M2),
    entry("2026-11-24", 60, true, M1),
    entry("2026-11-24", 30, true, null),
  ];
});

describe("TimeChartPanel", () => {
  it("visar veckan måndag–söndag med dagsstaplar som förval, med rubrik och summor", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-11-23", to: "2026-11-29", granularity: "day" });
    expect(screen.getByRole("button", { name: "Vecka" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Vecka 48 2026 · Totalt 11 h · Debiterbart 8 h");
    expect(screen.getByRole("button", { name: "Måndag 23 november: 6,5 h" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Tisdag 24 november: 4,5 h" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("button", { name: /november: 0 h$/ })).toHaveLength(5);
  });

  it("visar den valda stapelns period, summor och ärenden som länkar, utan tid per ärende", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(screen.getByText("2026-11-24")).toBeInTheDocument();
    expect(screen.getByText(/Totalt 4,5 h · Debiterbart 1,5 h/)).toBeInTheDocument();
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["2026-0002 — Vårdnad", "2026-0016 — Bodelning"]);
    expect(links[0]?.getAttribute("href")).toContain("m2");
  });

  it("ett klick på en stapel visar den stapelns ärenden", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("Måndag 23 november: 6,5 h");
    expect(screen.getByRole("button", { name: "Måndag 23 november: 6,5 h" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Totalt 6,5 h · Debiterbart 6,5 h/)).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["2026-0016 — Bodelning"]);
  });

  it("Dag visar dagen som en stapel och behåller den valda dagen", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("Dag");
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-11-24", to: "2026-11-24", granularity: "day" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^tisdag 24 november 2026 · Totalt 4,5 h/);
  });

  it("Månad visar månadens veckor och År årets månader, med samma valda dag", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("Månad");
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-11-01", to: "2026-11-30", granularity: "week" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^november 2026 · /);
    expect(screen.getByRole("button", { name: "Vecka 48: 11 h" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("2026-11-23 – 2026-11-29")).toBeInTheDocument();

    await click("År");
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-01-01", to: "2026-12-31", granularity: "month" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^2026 · /);
    expect(screen.getByRole("button", { name: "November 2026: 11 h" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("button", { name: /2026: / })).toHaveLength(12);
  });

  it("ett klick på en stapel i Månad gör stapelns första dag till vald dag", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("Månad");
    await click("Vecka 45: 0 h");
    await click("Dag");
    expect(lastCall()).toMatchObject({ from: "2026-11-02", to: "2026-11-02" });
  });

  it("en period utan tid visar Ingen tid registrerad.", async () => {
    state.entries = [];
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(screen.getByText("Ingen tid registrerad.")).toBeInTheDocument();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("visar Laddar... medan frågan laddar", async () => {
    state.loading = true;
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(screen.getByText("Laddar...")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Vecka 48 2026$/);
  });

  it("ett nytt anchorDay flyttar perioden", async () => {
    const { rerender } = await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    rerender(<TimeChartPanel userId={USER} anchorDay="2026-12-02" />);
    await settled(view);
    expect(lastCall()).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Vecka 49 2026/);
  });

  it("Vecka: Föregående dag från måndag visar förra veckan med söndagen vald", async () => {
    state.entries.push(entry("2026-11-18", 60, true, M1));
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-23" />);
    await click("Föregående dag");
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-11-16", to: "2026-11-22", granularity: "day" });
    expect(screen.getByRole("button", { name: "Söndag 22 november: 0 h" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Vecka: Nästa dag flyttar den valda stapeln inom veckan", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-23" />);
    await click("Nästa dag");
    expect(screen.getByRole("button", { name: "Tisdag 24 november: 4,5 h" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Månad: Nästa vecka från den sista veckan ger nästa månad", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-30" />);
    await click("Månad");
    await click("Nästa vecka");
    expect(lastCall()).toEqual({ userId: "u1", from: "2026-12-01", to: "2026-12-31", granularity: "week" });
  });

  it("År: Föregående månad från januari ger förra året", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-01-15" />);
    await click("År");
    await click("Föregående månad");
    expect(lastCall()).toEqual({ userId: "u1", from: "2025-01-01", to: "2025-12-31", granularity: "month" });
  });

  it("Dag: pilarna stegar en dag", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("Dag");
    await click("Föregående dag");
    expect(lastCall()).toMatchObject({ from: "2026-11-23", to: "2026-11-23" });
  });

  it("en sparad vy Månad öppnar rutan i Månad, och ett ogiltigt värde ger Vecka", async () => {
    state.pref = { view: "month" };
    const { unmount } = await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(screen.getByRole("button", { name: "Månad" })).toHaveAttribute("aria-pressed", "true");
    expect(lastCall()).toMatchObject({ from: "2026-11-01", to: "2026-11-30", granularity: "week" });
    unmount();
    state.pref = { view: "fortnight" };
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    expect(screen.getByRole("button", { name: "Vecka" })).toHaveAttribute("aria-pressed", "true");
  });

  it("utan userId går frågan utan userId och visar hela byråns tid (#2115)", async () => {
    await render(<TimeChartPanel anchorDay="2026-11-24" />);
    expect(lastCall()).toEqual({ from: "2026-11-23", to: "2026-11-29", granularity: "day" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Vecka 48 2026 · Totalt 11 h · Debiterbart 8 h");
    await click("Månad");
    expect(lastCall()).toEqual({ from: "2026-11-01", to: "2026-11-30", granularity: "week" });
  });

  it("ett byte av vy sparas under chart.time", async () => {
    await render(<TimeChartPanel userId={USER} anchorDay="2026-11-24" />);
    await click("År");
    expect(callsTo(view.fake, "prefs.save")).toEqual([{ key: "chart.time", prefs: { view: "year" } }]);
  });
});
