/**
 * Test för `ExtractTextDispatcherRegistrar` (#27, #988). Integrationstest mot
 * den RIKTIGA extract-text-dispatchern (ingen mock av dispatch-modulen): mount
 * registrerar en dispatcher som (1) dispatchar `ava:document-text-extracted`
 * och (2) skapar kontakt-/händelseförslag ur texten; unmount avregistrerar.
 *
 * Punkt 2 är klient-tier:ernas enda väg in i `SuggestionsPanel`/`EventsPanel`
 * — bytes:en når aldrig servern där, så förslagen måste utgå från texten
 * browsern just läst.
 */
import { render } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest-compat";
import { ExtractTextDispatcherRegistrar } from "@/components/documents/extract-text-dispatcher-registrar";
import { dispatchExtractText, setExtractTextDispatcher } from "@/lib/client/jobs/extract-text-dispatch";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, invalidatedPaths, type TrpcHandlers } from "../../helpers/trpc-fake";

const SUGGEST_OK: TrpcHandlers = { "document.suggestFromText": () => ({ parties: 2, events: 1 }) };

/** Monterar registraren under den nya bindningen, med spion på invalideringarna. */
function mount(handlers: TrpcHandlers = SUGGEST_OK) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper(handlers);
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  return { ...render(<ExtractTextDispatcherRegistrar />, { wrapper }), fake, invalidate };
}

afterEach(() => setExtractTextDispatcher(null));

describe("ExtractTextDispatcherRegistrar", () => {
  it("mount registrerar dispatcher → dispatchExtractText dispatchar event; unmount avregistrerar", async () => {
    const events: CustomEvent[] = [];
    const listener = (e: Event) => events.push(e as CustomEvent);
    window.addEventListener("ava:document-text-extracted", listener);

    const { unmount } = mount();
    await dispatchExtractText({ documentId: asId<"DocumentId">("d1"), text: "hej världen" });
    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toEqual({ documentId: "d1", text: "hej världen" });

    unmount();
    await expect(dispatchExtractText({ documentId: asId<"DocumentId">("d2"), text: "x" }))
      .rejects.toThrow(/Ingen extract-text-dispatcher/);

    window.removeEventListener("ava:document-text-extracted", listener);
  });

  it("texten skickas till document.suggestFromText → panelerna invalideras (#988)", async () => {
    const { fake, invalidate } = mount();
    await dispatchExtractText({ documentId: asId<"DocumentId">("d1"), text: "Kärande: Anna Andersson" });

    expect(callsTo(fake, "document.suggestFromText")).toEqual([{ documentId: "d1", text: "Kärande: Anna Andersson" }]);
    expect(invalidatedPaths(invalidate)).toEqual(["document.events", "document.pendingSuggestionsGrouped"]);
  });

  it("ett fel i förslagsskrivningen förlorar INTE den extraherade texten", async () => {
    // Texten är huvudsaken — den dispatchas först och skrivs till FSA. Att
    // förslagen misslyckas (offline, 500) får inte fälla jobbet med den.
    const seen: CustomEvent[] = [];
    const listener = (e: Event) => seen.push(e as CustomEvent);
    window.addEventListener("ava:document-text-extracted", listener);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { invalidate } = mount({ "document.suggestFromText": () => { throw new Error("nätverk nere"); } });
    await dispatchExtractText({ documentId: asId<"DocumentId">("d1"), text: "text" });

    expect(seen).toHaveLength(1);
    expect(invalidate).not.toHaveBeenCalled();
    warn.mockRestore();

    window.removeEventListener("ava:document-text-extracted", listener);
  });
});
