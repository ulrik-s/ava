import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest-compat";
import ActionItemsPage from "@/app/action-items/page";
import type { WatchlistItem } from "@/lib/shared/watchlist";
import { callsTo, renderWithFakeTrpc, settled } from "../../helpers/trpc-both-fake";
import { never } from "../../helpers/trpc-fake";

/** Svaret på `watchlist.actionItems`; `undefined` = frågan svarar aldrig (laddar). */
let itemsData: unknown = { items: [] };

/** Hookens åtgärder (#2100) — sidan ska skicka just dessa till listan. */
const statusActions = { close: vi.fn(), reopen: vi.fn(), keepActive: vi.fn(), isPending: false };
vi.mock("@/components/matter/use-matter-status-actions", () => ({ useMatterStatusActions: () => statusActions }));
vi.mock("@/components/sync/stale-devices-notice", () => ({ StaleDevicesNotice: () => <p>stale-devices-stub</p> }));
vi.mock("@/components/sync/error-log-notice", () => ({ ErrorLogNotice: () => <p>error-log-stub</p> }));
vi.mock("@/components/sync/rejected-changes-notice", () => ({ RejectedChangesNotice: () => <p>rejected-changes-stub</p> }));
/** Renderar sidan under appens egna tRPC-providers (`renderWithFakeTrpc`). */
async function renderPage() {
  const view = renderWithFakeTrpc(<ActionItemsPage />, {
    "watchlist.actionItems": () => (itemsData === undefined ? never() : itemsData),
  });
  if (itemsData !== undefined) await settled(view);
  return view;
}

function item(p: Partial<WatchlistItem> = {}): WatchlistItem {
  return {
    kind: "conflictCheck", severity: "passed", title: "Jävskontroll: 2 träffar att bedöma", detail: "d",
    matterId: "m1", matterNumber: "2026-0001", at: null,
    amountOre: null, link: { route: "matters", id: "m1" }, ...p,
  };
}

beforeEach(() => {
  itemsData = { items: [] };
});

describe("Att åtgärda-sidan (#1734)", () => {
  it("visar rubriken och synkrutorna", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { name: "Att åtgärda" })).toBeInTheDocument();
    expect(screen.getByText("stale-devices-stub")).toBeInTheDocument();
    expect(screen.getByText("rejected-changes-stub")).toBeInTheDocument();
  });

  it("gårdagens fel står under enhetsrutan (#2344)", async () => {
    await renderPage();
    const stale = screen.getByText("stale-devices-stub");
    const errors = screen.getByText("error-log-stub");
    expect(stale.compareDocumentPosition(errors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("säger att inget behöver åtgärdas", async () => {
    await renderPage();
    expect(screen.getByText("0 poster.")).toBeInTheDocument();
    expect(screen.getByText("Inget att åtgärda just nu.")).toBeInTheDocument();
  });

  it("visar Hämtar… medan frågan laddar", async () => {
    itemsData = undefined;
    await renderPage();
    expect(screen.getByText("Hämtar…")).toBeInTheDocument();
  });

  it("listar posterna med länk till ärendet", async () => {
    itemsData = { items: [item(), item({ kind: "coverageCap", title: "Rättshjälpstaket nära", matterId: "m2", link: { route: "matters", id: "m2" } })] };
    await renderPage();
    expect(screen.getByText("2 poster.")).toBeInTheDocument();
    expect(screen.getByText(/Jävskontroll: 2 träffar att bedöma/)).toBeInTheDocument();
    expect(screen.getByText(/Rättshjälpstaket nära/)).toBeInTheDocument();
    const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.includes("m1"))).toBe(true);
    expect(hrefs.some((h) => h.includes("m2"))).toBe(true);
  });

  it("Bara mina ärenden är förvald och går att slå av", async () => {
    const { fake } = await renderPage();
    expect(callsTo(fake, "watchlist.actionItems")).toEqual([{ mine: true }]);
    fireEvent.click(screen.getByLabelText(/Bara mina ärenden/i));
    await waitFor(() => expect(callsTo(fake, "watchlist.actionItems").at(-1)).toEqual({ mine: false }));
  });

  it("Ska ärendet markeras som avslutat? har hookens knappar (#2100)", async () => {
    itemsData = { items: [item({
      kind: "closeSuggestion", severity: "approaching", title: "Ska ärendet markeras som avslutat?",
      detail: "Ingen tid registrerad sedan 2026-09-25.",
      closeSuggestion: { matterTitle: "Vårdnadstvist", noTimeSince: "2026-09-25", documents: [] },
    })] };
    await renderPage();
    expect(screen.getByText("1 poster.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Avsluta ärendet" }));
    expect(statusActions.close).toHaveBeenCalledWith({ id: "m1", title: "Vårdnadstvist" });
    fireEvent.click(screen.getByRole("button", { name: "Behåll som aktivt" }));
    expect(statusActions.keepActive).toHaveBeenCalledWith("m1");
  });

  it("en avbetalning som ligger efter visas, räknas och länkar till planen (#2137)", async () => {
    itemsData = { items: [item(), item({
      kind: "paymentPlan", title: "Delbetalning förfallen 3 dagar", detail: "Förföll 2026-11-24.",
      at: "2026-11-24", amountOre: 100_000, link: { route: "payment-plans", id: "pp1" },
    })] };
    await renderPage();
    expect(screen.getByText("2 poster.")).toBeInTheDocument();
    expect(screen.getByText(/Delbetalning förfallen 3 dagar/)).toBeInTheDocument();
    const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.includes("/payment-plans/") && h.includes("id=pp1"))).toBe(true);
  });
});
