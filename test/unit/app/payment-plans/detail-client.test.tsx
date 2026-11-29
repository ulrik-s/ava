/**
 * Test för PaymentPlanDetailClient — detaljvyn för en avbetalningsplan:
 * rubrik/status, plan-detaljer, inbetalningar (summa + utestående),
 * påminnelser och avbryt-flödet.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest-compat";
import PaymentPlanDetailClient from "@/app/payment-plans/[id]/_client";
import { callsTo } from "../../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, invalidatedPaths, never, type FakeTrpcWrapper } from "../../../helpers/trpc-fake";

// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id}>{p.render()}</div>)}</>
  ),
}));

vi.mock("@/lib/client/demo/use-route-id", () => ({ useRouteId: () => null }));
vi.mock("@/lib/client/demo/entity-link", () => ({
  EntityLink: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));

const planData = {
  id: "pp1",
  status: "ACTIVE",
  monthlyAmount: 100000, // 1 000 kr (öre)
  dayOfMonth: 28,
  startDate: "2026-01-01",
  notes: "Delas upp på 6 mån",
  invoice: {
    id: "inv1",
    amount: 600000, // 6 000 kr
    matter: { id: "m1", matterNumber: "2026-0001", title: "Tvist AB", contacts: [{ contact: { id: "c1", name: "Anna Klient" } }] },
    payments: [
      { id: "pay1", amount: 100000, paidAt: "2026-02-28", note: "feb" },
      { id: "pay2", amount: 100000, paidAt: "2026-03-28", note: null },
    ],
  },
  reminders: [{ id: "r1", dueMonth: "2026-04", type: "EMAIL", sentAt: "2026-04-01T08:00:00Z" }],
};

/** Svaret på `paymentPlan.getById` (kastar = serverns fel). */
let getById: (input: unknown) => unknown = () => planData;

/** Renderar detaljvyn under den nya tRPC-bindningen. */
function renderPlan(): FakeTrpcWrapper {
  const trpc = fakeTrpcWrapper({
    "paymentPlan.getById": (input) => getById(input),
    "paymentPlan.cancel": () => ({ id: "pp1" }),
  });
  render(<PaymentPlanDetailClient id="pp1" />, { wrapper: trpc.wrapper });
  return trpc;
}

/** Renderar detaljvyn och väntar tills planen visas. */
async function renderLoaded(): Promise<FakeTrpcWrapper> {
  const trpc = renderPlan();
  await screen.findByText("Avbetalningsplan");
  return trpc;
}

beforeEach(() => {
  vi.clearAllMocks();
  getById = () => planData;
});
afterEach(() => { vi.restoreAllMocks(); });

describe("PaymentPlanDetailClient", () => {
  it("visar laddar-tillstånd", () => {
    getById = never;
    renderPlan();
    expect(screen.getByText("Laddar…")).toBeInTheDocument();
  });

  it("frågar planen med sitt id och visar serverns fel", async () => {
    getById = () => { throw new Error("Planen finns inte"); };
    const { fake } = renderPlan();
    expect(await screen.findByText("Planen finns inte")).toBeInTheDocument();
    expect(callsTo(fake, "paymentPlan.getById")).toEqual([{ id: "pp1" }]);
  });

  it("renderar rubrik, klient och status-pill", async () => {
    await renderLoaded();
    expect(screen.getByText("Avbetalningsplan")).toBeInTheDocument();
    expect(screen.getByText(/Anna Klient/)).toBeInTheDocument();
    expect(screen.getByText("Aktiv")).toBeInTheDocument();
  });

  it("visar inbetalningar med antal, summa och utestående saldo", async () => {
    await renderLoaded();
    expect(screen.getByText(/2 st inbetalningar/)).toBeInTheDocument();
    // betalt 2 000 kr av 6 000 → utestående 4 000 kr
    expect(screen.getByText(/Utestående:/)).toBeInTheDocument();
  });

  it("visar påminnelser", async () => {
    await renderLoaded();
    expect(screen.getByText("2026-04")).toBeInTheDocument();
  });

  it("påminnelserna står som registrerade, inte skickade (#2135)", async () => {
    await renderLoaded();
    expect(screen.getByText(/^Registrerad /)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/skickad/i);
  });

  it("utan påminnelser: Inga påminnelser registrerade än (#2135)", async () => {
    getById = () => ({ ...planData, reminders: [] });
    await renderLoaded();
    expect(screen.getByText("Inga påminnelser registrerade än.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/skickad/i);
  });

  it("Avbryt-knappen (aktiv plan) → confirm → cancel.mutate med planId, sedan hämtas planen och listan om", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { fake, queryClient } = await renderLoaded();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: /Avbryt planen/ }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    expect(callsTo(fake, "paymentPlan.cancel")).toEqual([{ planId: "pp1" }]);
    expect(invalidatedPaths(invalidate)).toEqual(['paymentPlan.getById {"id":"pp1"}', "paymentPlan.list"]);
    confirmSpy.mockRestore();
  });

  it("utan bekräftelse avbryts inget", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { fake } = await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: /Avbryt planen/ }));
    expect(callsTo(fake, "paymentPlan.cancel")).toEqual([]);
  });

  it("ingen avbryt-knapp när planen inte är aktiv", async () => {
    getById = () => ({ ...planData, status: "COMPLETED" });
    await renderLoaded();
    expect(screen.queryByRole("button", { name: /Avbryt planen/ })).not.toBeInTheDocument();
    expect(screen.getByText("Slutförd")).toBeInTheDocument();
  });
});
