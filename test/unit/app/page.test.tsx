/**
 * Test för Dashboard — Frister + tidrapportering + senaste ärenden, med
 * dagsväxlare (#1167). Kalendern är borttagen (#1623).
 */

import { screen, fireEvent, within, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import Dashboard from "@/app/page";
import { callsTo, renderWithFakeTrpc, settled, type FakeTrpcRender } from "../../helpers/trpc-both-fake";
import { invalidatedPaths, never } from "../../helpers/trpc-fake";

/** Svaret på `timeEntry.list` (båda korten). */
let timeData: unknown = { entries: [], totalMinutes: 0 };
/** Den inloggade; `undefined` = `user.current` svarar aldrig. */
let meData: unknown = { id: "u1", name: "Anna" };
/** "Frister" (#1062, #1735) — tom lista → panelen säger att det är lugnt (#1184). */
let watchlistData: unknown = { items: [] };

/**
 * Renderar startsidan under appens egna tRPC-providers (`renderWithFakeTrpc`)
 * och väntar in frågorna.
 */
async function renderDashboard(): Promise<FakeTrpcRender> {
  const view = renderWithFakeTrpc(<Dashboard />, {
    "user.current": () => (meData === undefined ? never() : meData),
    "timeEntry.list": () => timeData,
    "timeEntry.chart": () => ({ totalMinutes: 0, billableMinutes: 0, bars: [] }),
    "watchlist.list": () => watchlistData,
    "prefs.get": () => null,
    "task.complete": () => ({ ok: true }),
  });
  if (meData !== undefined) await settled(view);
  return view;
}

/** Det Stapeldiagrammet frågades efter (#2112). */
function chartCalls(view: FakeTrpcRender): Array<{ from: string; to: string }> {
  return callsTo(view.fake, "timeEntry.chart") as Array<{ from: string; to: string }>;
}

/** Sidhuvudets pil — Stapeldiagrammet har egna pilar med samma namn (#2112). */
function headerArrow(name: "Föregående dag" | "Nästa dag"): HTMLElement {
  const header = screen.getByRole("heading", { name: /Startsida/i }).parentElement?.parentElement;
  if (!header) throw new Error("sidhuvudet saknas");
  return within(header).getByRole("button", { name });
}

// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode; fill?: boolean }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id} data-fill={String(p.fill)}>{p.render()}</div>)}</>
  ),
}));

beforeEach(() => {
  meData = { id: "u1", name: "Anna" };
  timeData = { entries: [], totalMinutes: 0 };
  watchlistData = { items: [] };
});

describe("Dashboard", () => {
  it("renderar rubrik + panelerna", async () => {
    await renderDashboard();
    expect(screen.getByRole("heading", { name: /Startsida/i })).toBeInTheDocument();
    expect(screen.queryByText(/Att göra/)).not.toBeInTheDocument(); // samma lista som Frister, borttagen
    expect(screen.getByText(/Tidrapportering/i)).toBeInTheDocument();
    expect(screen.getByText(/Senaste ärenden/i)).toBeInTheDocument();
    expect(screen.getByText("Inga frister just nu.")).toBeInTheDocument();
    expect(screen.queryByText(/Att bevaka/)).not.toBeInTheDocument();
  });

  it("varje ruta är en avdelning ut till kanten (fill, #1844)", async () => {
    const { container } = await renderDashboard();
    const fills = [...container.querySelectorAll("[data-panel]")].map((el) => el.getAttribute("data-fill"));
    expect(fills).toEqual(["true", "true", "true", "true"]);
  });

  it("har ingen Kalender-ruta (#1623)", async () => {
    const { container } = await renderDashboard();
    expect([...container.querySelectorAll("[data-panel]")].map((e) => e.getAttribute("data-panel"))).toEqual(["watch", "time", "recent", "chart"]);
    expect(screen.queryByText(/Kalender/)).not.toBeInTheDocument();
  });

  it("visar dagsväxlare och växlar valt datum", async () => {
    await renderDashboard();
    const group = screen.getByRole("group", { name: "Dag" });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Idag" })).toHaveAttribute("aria-pressed", "true");
    const igår = screen.getByRole("button", { name: "Igår" });
    fireEvent.click(igår);
    expect(igår).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Idag" })).toHaveAttribute("aria-pressed", "false");
  });

  it("dagsväxlaren: ett annat datum i fältet ger inget valt alternativ (#1805)", async () => {
    const { container } = await renderDashboard();
    const dateInput = container.querySelector('input[type="date"]');
    if (!(dateInput instanceof HTMLInputElement)) throw new Error("datumfältet saknas");
    fireEvent.change(dateInput, { target: { value: "2001-01-01" } });
    expect(dateInput.value).toBe("2001-01-01");
    for (const name of ["Igår", "Idag", "Imorgon"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("Frister: rutan heter Frister och tidsfrist kan bockas av direkt på startsidan", async () => {
    watchlistData = { items: [{ kind: "deadline", severity: "passed", title: "Tidsfrist passerad: Svaromål", detail: "d", matterId: "m1", matterNumber: "2026-0001", at: "2026-01-01", amountOre: null, link: { route: "matters", id: "m1" }, taskId: "t9" }] };
    const view = await renderDashboard();
    expect(screen.getByRole("heading", { name: /🔔 Frister/ })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/FÖRSENAD/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Markera klar: Tidsfrist passerad: Svaromål" }));
    await waitFor(() => expect(callsTo(view.fake, "task.complete")).toEqual([{ id: "t9" }]));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(["task.listForMatter", "watchlist.list"]));
  });

  it("visar tomt-läge för tidrapportering när inga entries", async () => {
    timeData = { entries: [], totalMinutes: 0 };
    await renderDashboard();
    expect(screen.getByText(/Ingen tid registrerad idag/i)).toBeInTheDocument();
  });

  it("listar tidsposter och total", async () => {
    timeData = {
      entries: [
        { id: "te1", minutes: 60, description: "Möte med klient", billable: true,
          matter: { id: "m1", matterNumber: "2026-0001", title: "Tvist" }, date: new Date() },
      ],
      totalMinutes: 60,
    };
    await renderDashboard();
    expect(screen.getByText("Möte med klient")).toBeInTheDocument();
    // Decimaltimmar (#1542): raden "1 h" och totalen i headern "(1 h)".
    expect(screen.getByText("1 h")).toBeInTheDocument();
    expect(screen.getByText("(1 h)")).toBeInTheDocument();
  });

  it("tidsumman ärver rubrikens utseende, Fristers räknare är oförändrad (#1673)", async () => {
    timeData = { entries: [], totalMinutes: 60 };
    watchlistData = { items: [{ kind: "deadline", severity: "passed", title: "Tidsfrist passerad: Svaromål", detail: "d", matterId: "m1", matterNumber: "2026-0001", at: "2026-01-01", amountOre: null, link: { route: "matters", id: "m1" }, taskId: "t9" }] };
    await renderDashboard();
    const sum = screen.getByText("(1 h)");
    expect(sum.className).toBe("");
    expect(sum.closest("h2")?.className).toContain("font-semibold text-gray-900");
    expect(screen.getByText("(1, 1 passerade)").className).toBe("text-xs font-normal text-gray-600");
  });

  it("dedupar 'Senaste ärenden' från timeEntries", async () => {
    timeData = {
      entries: [
        { id: "te1", minutes: 30, description: "X", billable: true,
          matter: { id: "m1", matterNumber: "2026-0001", title: "Tvist" }, date: new Date() },
        { id: "te2", minutes: 60, description: "Y", billable: true,
          matter: { id: "m1", matterNumber: "2026-0001", title: "Tvist" }, date: new Date() },
        { id: "te3", minutes: 90, description: "Z", billable: true,
          matter: { id: "m2", matterNumber: "2026-0002", title: "Annat" }, date: new Date() },
      ],
      totalMinutes: 180,
    };
    await renderDashboard();
    // "Senaste ärenden"-listan ska visa varje matter en gång (oavsett dubbletter i entries)
    expect(screen.getAllByText(/2026-0001 — Tvist/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2026-0002 — Annat/).length).toBeGreaterThan(0);
  });

  it("'Senaste ärenden' visar ärendetypen sist på raden, och utan typ som förut (#2384)", async () => {
    timeData = {
      entries: [
        { id: "te1", minutes: 30, description: "X", billable: true,
          matter: { id: "m1", matterNumber: "2026-0001", title: "Tvist", matterType: "LVU" }, date: new Date("2026-03-02T12:00:00Z") },
        { id: "te2", minutes: 60, description: "Y", billable: true,
          matter: { id: "m2", matterNumber: "2026-0002", title: "Annat", matterType: null }, date: new Date("2026-03-01T12:00:00Z") },
      ],
      totalMinutes: 90,
    };
    await renderDashboard();
    const panel = document.querySelector<HTMLElement>('[data-panel="recent"]');
    if (!panel) throw new Error("rutan Senaste ärenden saknas");
    const typed = within(panel).getByText("2026-0001 — Tvist — LVU");
    expect(typed).toHaveClass("text-sm", "font-medium", "text-gray-900");
    expect(typed.nextElementSibling).toHaveTextContent("Senast: 2026-03-02");
    expect(within(panel).getByText("2026-0002 — Annat").nextElementSibling).toHaveTextContent("Senast: 2026-03-01");
  });
});

describe("Dashboard — pilarna stegar en dag i taget (#2095)", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
  });
  afterEach(() => {
    vi.setSystemTime();
  });

  const prev = (): HTMLElement => headerArrow("Föregående dag");
  const next = (): HTMLElement => headerArrow("Nästa dag");
  const heading = (): HTMLElement => {
    const label = screen.getByRole("heading", { name: /Startsida/i }).nextElementSibling;
    if (!(label instanceof HTMLElement)) throw new Error("dagnamnet saknas");
    return label;
  };
  const dateInput = (container: HTMLElement): HTMLInputElement => {
    const input = container.querySelector('input[type="date"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("datumfältet saknas");
    return input;
  };
  const pressed = (): string[] =>
    ["Igår", "Idag", "Imorgon"].filter((name) => screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true");
  const follows = (a: Node, b: Node): boolean => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("‹ står före dagsvalet och › efter datumfältet", async () => {
    const { container } = await renderDashboard();
    expect(follows(prev(), screen.getByRole("group", { name: "Dag" }))).toBe(true);
    expect(follows(dateInput(container), next())).toBe(true);
    expect(heading()).toHaveTextContent("Idag");
    expect(heading()).toHaveClass("capitalize");
  });

  it("‹ ger Igår, sedan veckodagen; › tre gånger därifrån ger Imorgon", async () => {
    const { container, fake } = await renderDashboard();
    fireEvent.click(prev());
    expect(heading()).toHaveTextContent("Igår");
    expect(pressed()).toEqual(["Igår"]);
    expect(dateInput(container).value).toBe("2026-11-23");
    await waitFor(() => {
      const inputs = callsTo(fake, "timeEntry.list") as Array<{ from?: Date }>;
      const dayQueries = inputs.map((input) => input.from).filter((from) => from !== undefined);
      expect(dayQueries.at(-1)).toEqual(new Date("2026-11-23T00:00:00"));
    });
    fireEvent.click(prev());
    expect(heading()).toHaveTextContent("söndag 22 november 2026");
    expect(pressed()).toEqual([]);
    fireEvent.click(next());
    fireEvent.click(next());
    fireEvent.click(next());
    expect(pressed()).toEqual(["Imorgon"]);
  });

  it("pilarna stegar från ett datum som valts i fältet", async () => {
    const { container } = await renderDashboard();
    fireEvent.change(dateInput(container), { target: { value: "2001-01-01" } });
    fireEvent.click(next());
    expect(dateInput(container).value).toBe("2001-01-02");
  });

  it("ett tömt datumfält stänger av pilarna och lämnar dagnamnet tomt", async () => {
    const { container } = await renderDashboard();
    fireEvent.change(dateInput(container), { target: { value: "" } });
    expect(prev()).toBeDisabled();
    expect(next()).toBeDisabled();
    expect(heading()).toHaveTextContent("");
  });
});

describe("Dashboard — Stapeldiagram med egna tider från i dag (#2112)", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
  });
  afterEach(() => {
    vi.setSystemTime();
  });

  it("rutan finns och frågar efter den inloggades vecka som innehåller i dag", async () => {
    const view = await renderDashboard();
    expect(view.container.querySelector('[data-panel="chart"]')).not.toBeNull();
    expect(chartCalls(view).at(-1)).toEqual({ userId: "u1", from: "2026-11-23", to: "2026-11-29", granularity: "day" });
  });

  it("ingen fråga innan user.current har svarat — rutan säger Laddar...", async () => {
    meData = undefined;
    const view = await renderDashboard();
    expect(chartCalls(view)).toHaveLength(0);
    expect(view.container.querySelector('[data-panel="chart"]')).toHaveTextContent("Laddar...");
  });

  it("dagväljaren i sidhuvudet ändrar inte diagrammets fråga", async () => {
    const view = await renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Igår" }));
    fireEvent.click(headerArrow("Föregående dag"));
    await settled(view);
    const periods = new Set(chartCalls(view).map((c) => `${c.from}..${c.to}`));
    expect([...periods]).toEqual(["2026-11-23..2026-11-29"]);
  });
});

describe("Dashboard — Tidrapportering visar ärendetypen sist på raden (#2383)", () => {
  /** Rutan Tidrapportering. */
  function timePanel(): HTMLElement {
    const panel = document.querySelector<HTMLElement>('[data-panel="time"]');
    if (!panel) throw new Error("rutan Tidrapportering saknas");
    return panel;
  }
  const timePanelText = (): string => timePanel().textContent;

  it("med ärendetyp: nummer — titel — typ, och kortas som förut", async () => {
    timeData = {
      entries: [{ id: "te1", minutes: 60, description: "Möte", billable: true,
        matter: { id: "m1", matterNumber: "2026-0012", title: "Klient A", matterType: "LVU" }, date: new Date() }],
      totalMinutes: 60,
    };
    await renderDashboard();
    expect(within(timePanel()).getByText("2026-0012 — Klient A — LVU")).toHaveClass("truncate");
  });

  it("utan ärendetyp (null eller tom): nummer — titel som förut", async () => {
    timeData = {
      entries: [
        { id: "te1", minutes: 60, description: "Möte", billable: true,
          matter: { id: "m1", matterNumber: "2026-0012", title: "Klient A", matterType: null }, date: new Date() },
        { id: "te2", minutes: 30, description: "Brev", billable: true,
          matter: { id: "m2", matterNumber: "2026-0013", title: "Klient B", matterType: "" }, date: new Date() },
      ],
      totalMinutes: 90,
    };
    await renderDashboard();
    expect(timePanelText()).toContain("2026-0012 — Klient A");
    expect(timePanelText()).not.toContain("2026-0012 — Klient A —");
    expect(timePanelText()).toContain("2026-0013 — Klient B");
    expect(timePanelText()).not.toContain("2026-0013 — Klient B —");
  });
});
