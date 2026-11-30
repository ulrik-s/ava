/**
 * Jävskontrollens åtgärder i ärendet (#1246, #1354): kör om, och bedöm
 * träffarna med en motivering — bara advokat eller admin. Körs mot en riktig
 * QueryClient över `fakeTrpcLink`, med ärendet och användaren i cachen.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest-compat";
import { ConflictCheckActions } from "@/components/watchlist/conflict-check-actions";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../helpers/trpc-both-fake";
import { invalidatedPaths, never, type TrpcHandlers } from "../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../helpers/trpc-seeded";

let me: { id: string; role: string } | undefined;
/** Ärendet i `matter.getById`: listans träffar skickas med bedömningen (#1821). */
const HIT = { contactId: "c1", contactName: "Bertil Exempel", role: "MOTPART", matterId: "m-other", matterNumber: "2026-0042", matterTitle: "Tvist" };
let matterData: Record<string, unknown>;
/** Svaren utöver de förifyllda frågorna; ett test byter ut ett svar. */
let handlers: TrpcHandlers;

const M = asId<"MatterId">("m1");
beforeEach(() => {
  me = { id: "u1", role: "LAWYER" };
  matterData = { conflictCheckStatus: "HITS", conflictCheckResults: [HIT] };
  handlers = {
    "matter.checkConflicts": () => ({}),
    "matter.markConflictsReviewed": () => ({}),
    "matter.getById": () => matterData,
    "user.current": () => me,
    "watchlist.list": () => [],
    "watchlist.actionItems": () => [],
  };
});

/** Renderar med ärendet och (om satt) användaren redan i cachen. */
function renderActions(hasHits: boolean): SeededTrpcRender {
  if (!me) handlers = { ...handlers, "user.current": never };
  return renderWithSeededTrpc(<ConflictCheckActions matterId={M} hasHits={hasHits} />, handlers, (t, qc) => {
    seedQuery(qc, t.matter.getById.queryKey({ id: M }), matterData);
    if (me) seedQuery(qc, t.user.current.queryKey(), me);
  });
}

const openForm = (): SeededTrpcRender => {
  const view = renderActions(true);
  fireEvent.click(screen.getByRole("button", { name: "Bedöm träffarna" }));
  return view;
};

describe("ConflictCheckActions", () => {
  it("kör om kontrollen och hämtar om ärendet, watchlist.list och actionItems", async () => {
    const view = renderActions(false);
    fireEvent.click(screen.getByRole("button", { name: "Kör jävskontrollen igen" }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual([
      `matter.getById {"id":"${M}"}`, "watchlist.actionItems", "watchlist.list",
    ]));
    expect(callsTo(view.fake, "matter.checkConflicts")).toEqual([{ id: M }]);
  });

  it("utan träffar finns inget att bedöma och ingen länk till träffarna", () => {
    renderActions(false);
    expect(screen.queryByRole("button", { name: "Bedöm träffarna" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("med träffar: ingen länk till jävskontrollens historik (#1821)", () => {
    renderActions(true);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/Se träffarna/)).not.toBeInTheDocument();
  });

  it("bedömningen kräver en motivering, som skickas med listans träffar", async () => {
    const view = openForm();
    const save = screen.getByRole("button", { name: "Spara bedömning" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivering"), { target: { value: "  Annan person.  " } });
    fireEvent.click(save);
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toContain(`matter.getById {"id":"${M}"}`));
    expect(callsTo(view.fake, "matter.markConflictsReviewed")).toEqual([{
      id: M, note: "Annan person.", hits: [{ contactId: "c1", matterId: "m-other", role: "MOTPART" }],
    }]);
  });

  it("utan sparade träffar skickas en tom lista (#1821)", async () => {
    matterData = { conflictCheckStatus: "HITS", conflictCheckResults: null };
    const view = openForm();
    fireEvent.change(screen.getByLabelText("Motivering"), { target: { value: "Ok." } });
    fireEvent.click(screen.getByRole("button", { name: "Spara bedömning" }));
    await waitFor(() => expect(callsTo(view.fake, "matter.markConflictsReviewed")).toEqual([{ id: M, note: "Ok.", hits: [] }]));
  });

  it("nekar servern visas beskedet i felraden och ärendet hämtas om (#1821)", async () => {
    handlers = { ...handlers, "matter.markConflictsReviewed": () => { throw new Error("Kontrollen har gett nya träffar sedan du öppnade den. Bedöm igen."); } };
    const view = openForm();
    fireEvent.change(screen.getByLabelText("Motivering"), { target: { value: "Ok." } });
    fireEvent.click(screen.getByRole("button", { name: "Spara bedömning" }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual([
      `matter.getById {"id":"${M}"}`, "watchlist.actionItems", "watchlist.list",
    ]));
    fireEvent.change(screen.getByLabelText("Motivering"), { target: { value: "Ok igen." } });
    expect(await screen.findByRole("alert")).toHaveTextContent("nya träffar sedan du öppnade den");
  });

  it("Avbryt stänger formuläret", () => {
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByLabelText("Motivering")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bedöm träffarna" })).toBeInTheDocument();
  });

  it("serverns fel visas", async () => {
    handlers = { ...handlers, "matter.markConflictsReviewed": () => { throw new Error("Bara en advokat eller admin kan bedöma jävskontrollens träffar."); } };
    openForm();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Motivering"), { target: { value: "Ok." } });
    fireEvent.click(screen.getByRole("button", { name: "Spara bedömning" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/advokat eller admin/);
  });

  it("en admin får också bedöma", () => {
    me = { id: "u1", role: "ADMIN" };
    renderActions(true);
    expect(screen.getByRole("button", { name: "Bedöm träffarna" })).toBeInTheDocument();
  });

  it("en assistent ser varför bedömningen saknas", () => {
    me = { id: "u1", role: "ASSISTANT" };
    renderActions(true);
    expect(screen.queryByRole("button", { name: "Bedöm träffarna" })).not.toBeInTheDocument();
    expect(screen.getByText("Bara en advokat eller admin kan bedöma träffarna.")).toBeInTheDocument();
  });

  it("okänd roll behandlas som utan behörighet", () => {
    me = { id: "u1", role: "GUEST" };
    renderActions(true);
    expect(screen.queryByRole("button", { name: "Bedöm träffarna" })).not.toBeInTheDocument();
  });

  it("innan användaren laddats visas ingen bedömning", () => {
    me = undefined;
    renderActions(true);
    expect(screen.queryByRole("button", { name: "Bedöm träffarna" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Bara en advokat/)).not.toBeInTheDocument();
  });

  it("omkörningsknappen är låst medan ett anrop pågår", async () => {
    handlers = { ...handlers, "matter.checkConflicts": never };
    renderActions(true);
    const button = screen.getByRole("button", { name: "Kör jävskontrollen igen" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
  });
});
