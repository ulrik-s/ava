/**
 * Test för ReportsPage. Fältet Advokat följer rollen (#2116): förvald är den
 * inloggade, en Advokat har bara sig själv, en Admin har Alla överst.
 */

import { screen, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import ReportsPage from "@/app/reports/page";
import { TrpcProviders } from "@/components/shell/trpc-providers";
import { asId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { rowOrder, rowWith, sortColumn } from "../../../helpers/data-table";
import { callsTo, DATA_TABLE_HANDLERS } from "../../../helpers/trpc-both-fake";
import { fakeTrpcClient, fakeTrpcLink, never, type FakeTrpcLink } from "../../../helpers/trpc-fake";
import { seededQueryClient, seedQuery } from "../../../helpers/trpc-seeded";

/** `user.list`; `undefined` = listan laddar fortfarande. */
let usersData: Record<string, unknown> | undefined;
/** Den inloggade (`user.current`); `undefined` = rollen är inte känd än. */
let currentUser: { id: string; role: string } | undefined;
/** `reports.perLawyer`; `undefined` = rapporten laddar fortfarande. */
let reportData: Record<string, unknown> | null | undefined;
/** Satt = `reports.perLawyer` svarar med felet. */
let reportError: string | null;
let fake: FakeTrpcLink | undefined;

/** Rapportens svar: felet, eller datat (inget data = laddar). */
function perLawyerReply(): unknown {
  if (reportError) throw new Error(reportError);
  return reportData === undefined ? never() : reportData;
}

/** Svar som laddar för evigt när datat saknas. */
const orNever = (data: unknown): unknown => (data === undefined ? never() : data);

// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id}>{p.render()}</div>)}</>
  ),
}));

/** Periodens första ritning: årets första dag till i dag, som sidan väljer. */
function defaultPeriod(): { from: string; to: string } {
  const to = stockholmDay(new Date());
  return { from: `${to.slice(0, 4)}-01-01`, to };
}

/**
 * Renderar som den inloggade under båda tRPC-bindningarna (diagrammet läser
 * ännu den klassiska), med användarna, den inloggade och rapporten i cachen
 * så att första ritningen visar dem (som den gamla mocken gav).
 */
function renderAsViewer(ui: React.ReactElement): ReturnType<typeof render> {
  const link = fakeTrpcLink({
    ...DATA_TABLE_HANDLERS,
    "user.current": () => orNever(currentUser),
    "user.list": () => orNever(usersData),
    "reports.perLawyer": perLawyerReply,
    // Kundfordringarna saknas (null): sektionen ritar bara rubriken.
    "reports.arSummary": () => null,
    "timeEntry.chart": () => ({ totalMinutes: 0, billableMinutes: 0, bars: [] }),
    "reports.travelClaim": () => never(),
  });
  fake = link;
  const queryClient = seededQueryClient(link, (t, qc) => {
    if (currentUser) seedQuery(qc, t.user.current.queryKey(), currentUser);
    if (usersData) seedQuery(qc, t.user.list.queryKey({}), usersData);
    if (currentUser && reportData !== undefined) {
      seedQuery(qc, t.reports.perLawyer.queryKey({ ...defaultPeriod(), userId: asId<"UserId">(currentUser.id) }), reportData);
    }
  });
  const trpcClient = fakeTrpcClient(link.link);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TrpcProviders trpcClient={trpcClient} queryClient={queryClient}>{children}</TrpcProviders>
  );
  return render(ui, { wrapper });
}

/** Indata till en procedur, i ordning. */
const inputsTo = (path: string): unknown[] => (fake ? callsTo(fake, path) : []);
const lastInput = (path: string): unknown => inputsTo(path).at(-1);

beforeEach(() => {
  vi.clearAllMocks();
  fake = undefined;
  currentUser = { id: "u1", role: "ADMIN" };
  usersData = { users: [{ id: "u1", name: "Anna" }, { id: "u2", name: "Bo" }] };
  reportData = undefined;
  reportError = null;
});

const sampleReport = {
  scope: "lawyer",
  user: { id: "u1", name: "Anna" },
  totals: {
    totalMinutes: 600,
    billableMinutes: 480,
    workValueOre: 1200000,
    expenseOre: 50000,
  },
  matters: [
    {
      matterId: "m1",
      matterNumber: "2026-0001",
      title: "Bodelning",
      client: "Klient A",
      paymentMethod: "RATTSHJALP",
      totalMinutes: 300,
      billableMinutes: 240,
      workValueOre: 600000,
      expenseOre: 25000,
    },
  ],
  weeklyRows: [
    {
      isoYear: 2026,
      week: 1,
      start: "2026-01-01",
      end: "2026-01-07",
      totalMinutes: 600,
      billableMinutes: 480,
      workValueOre: 1200000,
    },
  ],
  unbilled: {
    rows: [
      {
        matterId: "m2",
        matterNumber: "2026-0002",
        title: "Tvist",
        client: "Klient B",
        paymentMethod: "PRIVAT",
        timeOre: 800000,
        expenseOre: 0,
        total: 800000,
      },
    ],
    total: 800000,
  },
};

describe("ReportsPage", () => {
  it("renderar rubrik och period-formulär", () => {
    renderAsViewer(<ReportsPage />);
    expect(screen.getByRole("heading", { name: /Rapporter/i })).toBeInTheDocument();
    expect(screen.getByText(/Från/i)).toBeInTheDocument();
    expect(screen.getByText(/Till/i)).toBeInTheDocument();
    expect(screen.getByText(/Advokat/i)).toBeInTheDocument();
  });

  it("visar Laddar... i select när users inte är laddade", async () => {
    usersData = undefined;
    renderAsViewer(<ReportsPage />);
    // Diagrammet (egen fråga) visar också "Laddar..." tills dess svar kommit.
    await waitFor(() => expect(screen.getByText(/Laddar\.\.\./i)).toBeInTheDocument());
  });

  it("listar advokater i select", () => {
    renderAsViewer(<ReportsPage />);
    const options = screen.getAllByRole<HTMLOptionElement>("option");
    const names = options.map((o) => o.textContent);
    expect(names).toContain("Anna");
    expect(names).toContain("Bo");
  });

  it("visar Laddar rapport... när report.isLoading", () => {
    // Utan rapportdata svarar servern aldrig: frågan står kvar som laddande.
    renderAsViewer(<ReportsPage />);
    expect(screen.getAllByText(/Laddar rapport/i).length).toBeGreaterThan(0); // en per rapportpanel (#1184)
  });

  it("rapporten felar → panelerna visar felet, inte \"Välj jurist och period.\" (#1303)", async () => {
    reportError = "w.getUTCFullYear is not a function";
    renderAsViewer(<ReportsPage />);
    await waitFor(() => expect(screen.getAllByText(/Rapporten kunde inte hämtas: w.getUTCFullYear is not a function/).length).toBe(4));
    expect(screen.queryByText("Välj jurist och period.")).toBeNull();
  });

  it("advokaten finns inte (null) → säger det (#1303)", () => {
    reportData = null;
    renderAsViewer(<ReportsPage />);
    expect(screen.getAllByText("Advokaten hittades inte.").length).toBe(4);
    expect(screen.queryByText("Välj jurist och period.")).toBeNull();
  });

  it("innan rollen är känd: Laddar... och ingen rapport, inga kundfordringar och inget diagram (#2116)", () => {
    currentUser = undefined;
    renderAsViewer(<ReportsPage />);
    expect(screen.getByRole("option", { name: "Laddar..." })).toBeInTheDocument();
    // Avstängd fråga (enabled: false) når aldrig servern.
    expect(inputsTo("reports.perLawyer")).toHaveLength(0);
    expect(inputsTo("reports.arSummary")).toHaveLength(0);
    expect(inputsTo("timeEntry.chart")).toHaveLength(0);
    // Rapportpanelerna, kundfordringarna och diagrammet väntar.
    expect(screen.getAllByText("Välj jurist och period.").length).toBe(6);
  });

  it("förvald är den inloggade, också när den inte står först i listan (#2116)", async () => {
    currentUser = { id: "u2", role: "ADMIN" };
    renderAsViewer(<ReportsPage />);
    expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("u2");
    await waitFor(() => expect(lastInput("reports.perLawyer")).toMatchObject({ userId: "u2" }));
  });

  it("en Advokat har bara sig själv i listan (#2116)", async () => {
    currentUser = { id: "u2", role: "LAWYER" };
    renderAsViewer(<ReportsPage />);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Bo"]);
    await waitFor(() => expect(lastInput("reports.perLawyer")).toMatchObject({ userId: "u2" }));
  });

  it("en Admin har Alla överst; med Alla gäller allt hela byrån (#2116)", async () => {
    reportData = {
      ...sampleReport, scope: "firm", user: null,
    };
    renderAsViewer(<ReportsPage />);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Alla", "Anna", "Bo"]);
    fireEvent.change(screen.getByRole<HTMLSelectElement>("combobox"), { target: { value: "ALLA" } });

    // Byråns rapport hämtas på nytt (ny nyckel utan userId).
    expect(await screen.findByText("Alla", { selector: "div" })).toBeInTheDocument();
    expect(lastInput("reports.perLawyer")).not.toHaveProperty("userId");
    await waitFor(() => expect(inputsTo("reports.arSummary").length).toBeGreaterThan(1));
    expect(lastInput("reports.arSummary")).not.toHaveProperty("userId");
    await waitFor(() => expect(inputsTo("timeEntry.chart").length).toBeGreaterThan(1));
    expect(lastInput("timeEntry.chart")).not.toHaveProperty("userId");
    expect(screen.queryByText(/andel för/)).toBeNull();
    expect(screen.getByText("Ärenden där någon på byrån har registrerat tid eller utlägg.")).toBeInTheDocument();
    expect(screen.getByText(/Debiterbar tid och utlägg för hela byrån inom perioden som/)).toBeInTheDocument();
  });

  it("för en vald advokat: namnet i texterna och kundfordringarna för advokaten", async () => {
    reportData = sampleReport;
    renderAsViewer(<ReportsPage />);
    expect(screen.getByText("Ärenden där Anna har registrerat tid eller utlägg.")).toBeInTheDocument();
    expect(screen.getByText(/Debiterbar tid och utlägg för Anna inom perioden/)).toBeInTheDocument();
    await waitFor(() => expect(lastInput("reports.arSummary")).toMatchObject({ userId: "u1" }));
  });

  it("renderar SummaryCard, MattersTable, WeeklyTable och UnbilledTable när data finns", () => {
    reportData = sampleReport;
    renderAsViewer(<ReportsPage />);
    expect(screen.getByText(/Ärenden under perioden/)).toBeInTheDocument();
    expect(screen.getByText(/Timdebitering per vecka/)).toBeInTheDocument();
    expect(screen.getByText(/Upparbetat, icke fakturerat/)).toBeInTheDocument();
    expect(screen.getByText(/2026-0001 — Bodelning/)).toBeInTheDocument();
    expect(screen.getByText(/2026-0002 — Tvist/)).toBeInTheDocument();
  });

  it("tid visas i decimaltimmar med enhet i rubrikerna (#1542)", () => {
    reportData = sampleReport;
    renderAsViewer(<ReportsPage />);
    expect(screen.getByText("10 h")).toBeInTheDocument(); // totalt 600 min
    expect(screen.getByText("8 h")).toBeInTheDocument(); // debiterbart 480 min
    expect(screen.getAllByRole("columnheader", { name: /^Tid \(h\)/ }).length).toBe(2);
    expect(screen.getAllByRole("columnheader", { name: /^Deb\. tid \(h\)/ }).length).toBe(2);
    expect(screen.queryByText(/\b\d+:\d\d\b/)).toBeNull();
  });

  it("visar tomtmeddelande när matters är tom lista", () => {
    reportData = {
      ...sampleReport,
      matters: [],
      weeklyRows: [
        { ...sampleReport.weeklyRows[0], totalMinutes: 0, billableMinutes: 0, workValueOre: 0 },
      ],
      unbilled: { rows: [], total: 0 },
    };
    renderAsViewer(<ReportsPage />);
    expect(screen.getByText(/Inga ärenden i vald period/i)).toBeInTheDocument();
    expect(screen.getByText(/Ingen tid registrerad i vald period/i)).toBeInTheDocument();
    expect(screen.getByText(/Inget ofakturerat i vald period/i)).toBeInTheDocument();
  });

  it("byter period via from/to-input", () => {
    const { container } = renderAsViewer(<ReportsPage />);
    const inputs = container.querySelectorAll('input[type="date"]');
    fireEvent.change(inputs[0]!, { target: { value: "2026-03-01" } });
    fireEvent.change(inputs[1]!, { target: { value: "2026-04-01" } });
    expect((inputs[0] as HTMLInputElement).value).toBe("2026-03-01");
    expect((inputs[1] as HTMLInputElement).value).toBe("2026-04-01");
  });

  it("byter advokat via select", () => {
    renderAsViewer(<ReportsPage />);
    const select = screen.getByRole<HTMLSelectElement>("combobox");
    fireEvent.change(select, { target: { value: "u2" } });
    expect(select.value).toBe("u2");
  });

  it("Reseräkning gäller vald jurist och är avstängd vid Alla (#2296)", async () => {
    renderAsViewer(<ReportsPage />);
    const button = screen.getByRole("button", { name: "Reseräkning" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Reseräkning – Anna" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    fireEvent.change(screen.getByRole<HTMLSelectElement>("combobox"), { target: { value: "ALLA" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Reseräkning" })).toBeDisabled());
  });

  it("Reseräkning är avstängd innan rollen är känd (#2296)", () => {
    currentUser = undefined;
    renderAsViewer(<ReportsPage />);
    expect(screen.getByRole("button", { name: "Reseräkning" })).toBeDisabled();
  });

  it("Exportera Excel-knapp är inaktiv tills rapport finns", () => {
    renderAsViewer(<ReportsPage />);
    const btn = screen.getByRole("button", { name: /Exportera Excel/i });
    expect(btn).toBeDisabled();
  });

  it("Exportera Excel laddar ner rapporten som CSV byggd i klienten, utan nätverksanrop (#1793)", async () => {
    reportData = sampleReport;
    const fetchMock = vi.fn();
    global.fetch = fetchMock; // fetch får aldrig anropas
    const blobs: Blob[] = [];
    global.URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return "blob:url"; });
    global.URL.revokeObjectURL = vi.fn();
    const downloads: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });

    const { container } = renderAsViewer(<ReportsPage />);
    const from = (container.querySelector('input[type="date"]') as HTMLInputElement).value;
    const btn = screen.getByRole("button", { name: /Exportera Excel/i });
    expect(btn).not.toBeDisabled();
    expect(btn.getAttribute("title")).toMatch(/CSV-fil som öppnas i Excel/);
    fireEvent.click(btn);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatch(new RegExp(`^tidsrapport_${from}_\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    expect(blobs[0]?.type).toBe("text/csv;charset=utf-8");
    const csv = await blobs[0]!.text();
    const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines.indexOf("Ärenden under perioden")).toBe(0);
    expect(lines).toContain("Timdebitering per vecka");
    expect(lines).toContain("Upparbetat, icke fakturerat");
    expect(lines).toContain("2026-0001 — Bodelning;Klient A;Rättshjälp;5,00;4,00;6000,00;250,00");
    click.mockRestore();
  });

  it("rutan Stapeldiagram visar veckan som innehåller Till för vald advokat, och ett nytt Till flyttar den (#2110)", async () => {
    const { container } = renderAsViewer(<ReportsPage />);
    expect(container.querySelector('[data-panel="chart"]')).not.toBeNull();
    fireEvent.change(screen.getByLabelText("Till"), { target: { value: "2026-04-01" } });
    await waitFor(() => expect(lastInput("timeEntry.chart")).toEqual({ userId: "u1", from: "2026-03-30", to: "2026-04-05", granularity: "day" }));
    expect(screen.getByRole("heading", { name: /^Vecka 14 2026/ })).toBeInTheDocument();

    fireEvent.change(screen.getByRole<HTMLSelectElement>("combobox"), { target: { value: "u2" } });
    await waitFor(() => expect(lastInput("timeEntry.chart")).toMatchObject({ userId: "u2", from: "2026-03-30" }));
  });
});

// ── Tabellernas sortering (#1907) ─────────────────────────────────────────

/** Två rader där varje kolumn ger en egen ordning. */
const sortableReport = (over: Record<string, unknown>): Record<string, unknown> => ({
  ...sampleReport,
  matters: [],
  weeklyRows: [{ ...sampleReport.weeklyRows[0], totalMinutes: 0 }],
  unbilled: { rows: [], total: 0 },
  ...over,
});

const ALL_SORTS = ["asc", "desc"] as const;

describe("ReportsPage — sortering per kolumn (#1907)", () => {
  it("Ärenden under perioden sorterar på varje kolumn", () => {
    reportData = sortableReport({
      matters: [
        { matterId: "m1", matterNumber: "2026-0001", title: "Alfa", client: null, paymentMethod: "PRIVAT",
          totalMinutes: 60, billableMinutes: 120, workValueOre: 300, expenseOre: 0 },
        { matterId: "m2", matterNumber: "2026-0002", title: "Beta", client: "Klient B", paymentMethod: "RATTSHJALP",
          totalMinutes: 120, billableMinutes: 60, workValueOre: 100, expenseOre: 500 },
      ],
    });
    renderAsViewer(<ReportsPage />);
    const order = (): string[] => rowOrder(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Ärende", "desc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Klient", "asc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Betalning", "desc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Tid (h)", "asc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Deb. tid (h)", "asc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Arbetsvärde", "desc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Utlägg", "desc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    // Utan klient står "—", och utlägg 0 visas som "—".
    expect(within(rowWith("2026-0001 — Alfa")).getAllByText("—")).toHaveLength(2);
  });

  it("Timdebitering per vecka sorterar på varje kolumn", () => {
    reportData = sortableReport({
      weeklyRows: [
        { isoYear: 2026, week: 2, start: "2026-01-05", end: "2026-01-11", totalMinutes: 60, billableMinutes: 0, workValueOre: 0 },
        { isoYear: 2026, week: 10, start: "2026-03-02", end: "2026-03-08", totalMinutes: 0, billableMinutes: 0, workValueOre: 0 },
        { isoYear: 2026, week: 3, start: "2026-01-12", end: "2026-01-18", totalMinutes: 120, billableMinutes: 90, workValueOre: 500 },
      ],
    });
    renderAsViewer(<ReportsPage />);
    const order = (): string[] => rowOrder(["01-05 – 01-11", "03-02 – 03-08", "01-12 – 01-18"]);
    // Vecka sorterar på år och tvåsiffrig vecka: v. 10 efter v. 3.
    sortColumn("Vecka", "asc");
    expect(order()).toEqual(["01-05 – 01-11", "01-12 – 01-18", "03-02 – 03-08"]);
    sortColumn("Period", "desc");
    expect(order()).toEqual(["03-02 – 03-08", "01-12 – 01-18", "01-05 – 01-11"]);
    sortColumn("Tid (h)", "desc");
    expect(order()).toEqual(["01-12 – 01-18", "01-05 – 01-11", "03-02 – 03-08"]);
    for (const dir of ALL_SORTS) {
      sortColumn("Deb. tid (h)", dir);
      sortColumn("Arbetsvärde", dir);
      expect(order()[dir === "asc" ? 2 : 0]).toBe("01-12 – 01-18");
    }
  });

  it("Upparbetat, icke fakturerat sorterar på varje kolumn och varnar för hög risk", () => {
    reportData = sortableReport({
      unbilled: {
        rows: [
          { matterId: "m1", matterNumber: "2026-0001", title: "Alfa", client: "Klient A", paymentMethod: "RATTSHJALP",
            timeOre: 0, expenseOre: 900, total: 900 },
          { matterId: "m2", matterNumber: "2026-0002", title: "Beta", client: null, paymentMethod: "PRIVAT",
            timeOre: 500, expenseOre: 0, total: 500 },
        ],
        total: 1400,
      },
    });
    renderAsViewer(<ReportsPage />);
    const order = (): string[] => rowOrder(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Ärende", "desc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Klient", "desc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Betalning", "asc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Tid", "asc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    sortColumn("Utlägg", "asc");
    expect(order()).toEqual(["2026-0002 — Beta", "2026-0001 — Alfa"]);
    sortColumn("Summa", "desc");
    expect(order()).toEqual(["2026-0001 — Alfa", "2026-0002 — Beta"]);
    expect(screen.getByText(/av det ofakturerade\s+arbetet ligger under hög eller okänd kreditrisk/)).toBeInTheDocument();
  });
});
