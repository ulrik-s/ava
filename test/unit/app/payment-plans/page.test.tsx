/**
 * Test för PaymentPlansPage — utestående-kolumnen (ADR 0007): total − inbetalt
 * − avskrivet via ledgern.
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest-compat";

import PaymentPlansPage, { formatScanResult } from "@/app/payment-plans/page";
import { rowOrder, sortColumn } from "../../../helpers/data-table";
import { callsTo, DATA_TABLE_HANDLERS, renderWithFakeTrpc, settled, type FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths, never } from "../../../helpers/trpc-fake";

// Kuvertform sedan #1014. `setRows` håller svarets form på ETT ställe, så
// testerna fortsätter tilldela rader utan att upprepa kuvertet.
/** Planerna i `paymentPlan.list`; `undefined` = frågan laddar fortfarande. */
let rows: unknown[] | undefined;
const setRows = (next: unknown[] | undefined): void => {
  rows = next;
};
/** Svaret på `paymentPlan.scanDueReminders` (kastar = serverns fel). */
let scanReply: (input: unknown) => unknown = () => ({ scanned: 0, planned: 0, due: 0, overdue: 0 });

/** Renderar sidan under tRPC-bindningarna, med listan och skanningen ur svaren ovan. */
function renderPage(): FakeTrpcRender {
  return renderWithFakeTrpc(<PaymentPlansPage />, {
    ...DATA_TABLE_HANDLERS,
    "paymentPlan.list": () => (rows === undefined ? never() : { items: rows, total: rows.length }),
    "paymentPlan.scanDueReminders": (input) => scanReply(input),
  });
}

/** Renderar sidan och väntar in alla svar. */
async function renderLoaded(): Promise<FakeTrpcRender> {
  const view = renderPage();
  await settled(view);
  return view;
}

const pushSpy = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushSpy }) }));

beforeEach(() => {
  vi.clearAllMocks();
  setRows([]);
  scanReply = () => ({ scanned: 0, planned: 0, due: 0, overdue: 0 });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("PaymentPlansPage — utestående", () => {
  it("visar utestående = total − inbetalt − avskrivet", async () => {
    setRows([
      {
        id: "pp1", status: "ACTIVE", monthlyAmount: 10_000, dayOfMonth: 15, startDate: new Date(),
        invoice: {
          amount: 100_000,
          payments: [{ amount: 30_000 }],
          writeOffs: [{ amount: 20_000 }],
          matter: { matterNumber: "2026-0001", title: "Tvist", contacts: [{ contact: { id: "c1", name: "Anna" } }] },
        },
      },
    ]);
    await renderLoaded();
    // Radens status i singular (#1309) — "Aktiva" är filterknappen.
    expect(screen.getByText("Aktiv")).toBeInTheDocument();
    // 100 000 − 30 000 betalt − 20 000 avskrivet = 50 000 öre = 500 kr utestående
    expect(screen.getByText("Utestående")).toBeInTheDocument();
    // formatKr(50000) → "500,00 kr" (sv-SE). Matcha siffran robust.
    expect(screen.getByText(/500,00/)).toBeInTheDocument();
  });
});

describe("formatScanResult (#71)", () => {
  it("noll planerade → 'inga nya'", () => {
    expect(formatScanResult({ scanned: 5, planned: 0, due: 0, overdue: 0 })).toBe("Inga nya påminnelser (skannade 5 aktiva planer).");
  });
  it("planerade → antal registrerade + förfaller/försenade (#2135)", () => {
    expect(formatScanResult({ scanned: 4, planned: 3, due: 2, overdue: 1 }))
      .toBe("3 påminnelser registrerade — 2 förfaller, 1 försenade (av 4 planer).");
  });
});

describe("PaymentPlansPage — Registrera påminnelser (#71, #2135)", () => {
  it("knappen kör scanDueReminders med {}", async () => {
    const view = await renderLoaded();
    fireEvent.click(screen.getByTestId("send-reminders"));
    await waitFor(() => expect(callsTo(view.fake, "paymentPlan.scanDueReminders")).toEqual([{}]));
  });

  it("visar resultat + invaliderar listan vid onSuccess", async () => {
    scanReply = () => ({ scanned: 3, planned: 2, due: 1, overdue: 1 });
    const view = await renderLoaded();
    fireEvent.click(screen.getByTestId("send-reminders"));
    expect((await screen.findByTestId("scan-result")).textContent).toContain("2 påminnelser registrerade");
    expect(invalidatedPaths(view.invalidate)).toEqual(["paymentPlan.list"]);
  });

  it("knappen heter Registrera påminnelser, och sidan säger inte att något skickas", async () => {
    await renderLoaded();
    expect(screen.getByTestId("send-reminders").textContent).toBe("Registrera påminnelser");
    expect(document.body.textContent).not.toMatch(/skicka/i);
  });

  it("disablad + 'Registrerar…' medan mutationen körs", async () => {
    scanReply = never;
    await renderLoaded();
    const btn = screen.getByTestId<HTMLButtonElement>("send-reminders");
    fireEvent.click(btn);
    await waitFor(() => expect(btn.disabled).toBe(true));
    expect(btn.textContent).toBe("Registrerar…");
  });

  it("fel → Kunde inte registrera: <fel>", async () => {
    scanReply = () => { throw new Error("nätverket"); };
    await renderLoaded();
    fireEvent.click(screen.getByTestId("send-reminders"));
    expect(await screen.findByText("Kunde inte registrera: nätverket")).toBeInTheDocument();
  });
});

describe("PaymentPlansPage — filter, sök, rad-klick", () => {
  const planRow = {
    id: "pp1", status: "ACTIVE", monthlyAmount: 10_000, dayOfMonth: 15, startDate: new Date(),
    invoice: {
      amount: 100_000, payments: [], writeOffs: [],
      matter: { matterNumber: "2026-0001", title: "Tvist", contacts: [{ contact: { id: "c1", name: "Anna" } }] },
    },
  };

  it("status-filter: klick på Slutförda/Avbrutna sätter aria-pressed", async () => {
    const view = await renderLoaded();
    const completed = screen.getByRole("button", { name: "Slutförda" });
    fireEvent.click(completed);
    expect(completed).toHaveAttribute("aria-pressed", "true");
    const cancelled = screen.getByRole("button", { name: "Avbrutna" });
    fireEvent.click(cancelled);
    expect(cancelled).toHaveAttribute("aria-pressed", "true");
    expect(completed).toHaveAttribute("aria-pressed", "false");
    await settled(view);
    expect(callsTo(view.fake, "paymentPlan.list")).toEqual([
      { status: "ACTIVE" }, { status: "COMPLETED" }, { status: "CANCELLED" },
    ]);
  });

  it("status-filtret är en knappgrupp med namnet Status (#1805)", async () => {
    await renderLoaded();
    const group = screen.getByRole("group", { name: "Status" });
    expect(group).toHaveTextContent("AktivaSlutfördaAvbrutna");
    expect(screen.getByRole("button", { name: "Aktiva" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sökfältet uppdaterar värdet och listans sökning", async () => {
    const view = await renderLoaded();
    const search = screen.getByPlaceholderText<HTMLInputElement>(/Sök på klient/);
    fireEvent.change(search, { target: { value: "Anna" } });
    expect(search.value).toBe("Anna");
    await waitFor(() => expect(callsTo(view.fake, "paymentPlan.list")).toContainEqual({ status: "ACTIVE", search: "Anna" }));
  });

  it("rad-klick navigerar till plan-detaljen (router.push)", async () => {
    setRows([planRow]);
    await renderLoaded();
    fireEvent.click(screen.getByText("Tvist"));
    expect(pushSpy).toHaveBeenCalled();
  });

  it("laddar-tillstånd visar 'Laddar…'", () => {
    setRows(undefined);
    renderPage();
    expect(screen.getByText("Laddar…")).toBeInTheDocument();
  });
});

describe("PaymentPlansPage — Förfallen N dagar (#2136)", () => {
  const behind = (paid: number[]) => ({
    id: "pp1", status: "ACTIVE", monthlyAmount: 10_000, dayOfMonth: 25, startDate: "2026-11-01T09:00:00.000Z",
    invoice: {
      amount: 100_000, payments: paid.map((amount) => ({ amount })), writeOffs: [],
      matter: { matterNumber: "2026-0001", title: "Tvist", contacts: [] },
    },
  });

  beforeEach(() => vi.setSystemTime(new Date("2026-11-28T10:00:00Z")));
  afterEach(() => vi.setSystemTime());

  it("en plan som ligger efter visar Förfallen 3 dagar efter statusmärket", async () => {
    setRows([behind([])]);
    await renderLoaded();
    expect(screen.getByText("Förfallen 3 dagar")).toBeInTheDocument();
    expect(screen.getByText("Aktiv")).toBeInTheDocument();
  });

  it("en plan som är ikapp visar ingen markering", async () => {
    setRows([behind([10_000])]);
    await renderLoaded();
    expect(screen.queryByText(/^Förfallen/)).toBeNull();
  });
});

describe("PaymentPlansPage — sortering per kolumn (#1907)", () => {
  const plan = (id: string, status: string, monthlyAmount: number, invoice?: Record<string, unknown>) => ({
    id, status, monthlyAmount, dayOfMonth: 1, startDate: "2099-01-01", ...(invoice ? { invoice } : {}),
  });
  const rows = () => [
    plan("p1", "ACTIVE", 5_000, {
      amount: 100_000, payments: [{ amount: 75_000 }], writeOffs: [],
      matter: { matterNumber: "2026-0002", title: "Beta", contacts: [{ contact: { id: "c1", name: "Örjan" } }] },
    }),
    plan("p2", "CANCELLED", 20_000, {
      amount: 400_000, payments: [{ amount: 100_000 }], writeOffs: [{ amount: 200_000 }],
      matter: { matterNumber: "2026-0001", title: "Alfa", contacts: [{ contact: { id: "c2", name: "Anna" } }] },
    }),
    // Utan faktura: tomma fält sorteras först och visas som "—", andelen 0 %.
    plan("p3", "COMPLETED", 10_000),
  ];
  const order = (): string[] => rowOrder(["Beta", "Alfa", "Slutförd"]);

  it("varje kolumn sorterar på det som visas", async () => {
    setRows(rows());
    await renderLoaded();
    sortColumn("Ärendenr", "asc");
    expect(order()).toEqual(["Slutförd", "Alfa", "Beta"]);
    sortColumn("Titel", "desc");
    expect(order()).toEqual(["Beta", "Alfa", "Slutförd"]);
    sortColumn("Klient", "asc");
    expect(order()).toEqual(["Slutförd", "Alfa", "Beta"]);
    sortColumn("Status", "asc");
    expect(order()).toEqual(["Beta", "Alfa", "Slutförd"]);
    sortColumn("Per månad", "desc");
    expect(order()).toEqual(["Alfa", "Slutförd", "Beta"]);
    sortColumn("Inbetalt", "asc");
    expect(order()).toEqual(["Slutförd", "Beta", "Alfa"]);
    sortColumn("Totalt", "desc");
    expect(order()).toEqual(["Alfa", "Beta", "Slutförd"]);
    sortColumn("Utestående", "desc");
    expect(order()).toEqual(["Alfa", "Beta", "Slutförd"]);
    sortColumn("Andel", "desc");
    expect(order()).toEqual(["Beta", "Alfa", "Slutförd"]);
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(3);
  });
});
