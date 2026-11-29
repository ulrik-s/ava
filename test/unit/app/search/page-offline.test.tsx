/**
 * Dokumentsökningen offline mot en server (#1244): sökningen körs på enheten,
 * träffarna märks "Lokal cache", och en träff öppnas via cachen på träffsidan.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import { renderWithSeededTrpc, seedDataTable, seedQuery } from "../../../helpers/trpc-seeded";

const HIT = {
  documentId: "d1", fileName: "stamning.pdf", storagePath: "documents/d1.pdf", matterId: "m1",
  matterNumber: "2026-0001", matterTitle: "Bodelning", highlight: "<mark>stämning</mark>", page: 3,
};
const searchQuery = { data: { hits: [HIT], totalHits: 1 }, isFetching: false, error: null };
let online = false;
const openMatterDocument = vi.fn(async () => undefined);

vi.mock("@/lib/client/search/use-document-search", () => ({ useDocumentSearch: () => searchQuery }));
vi.mock("@/lib/client/capabilities/use-capabilities", () => ({ useCapabilities: () => ({ sync: true }) }));
vi.mock("@/lib/client/sync/use-online-status", () => ({ useOnlineStatus: () => online }));
vi.mock("@/lib/client/firma/open-matter-document", () => ({ openMatterDocument }));
const { default: DocumentSearchPage } = await import("@/app/search/page");

/** Renderar sidan med inga dokumenttyper och listans sparade val i cachen. */
function renderPage() {
  return renderWithSeededTrpc(<DocumentSearchPage />, {}, (t, qc) => {
    seedDataTable("list.doc-search", undefined, { id: "u1", role: "LAWYER" })(t, qc);
    seedQuery(qc, t.document.listDocumentTypes.queryKey(), []);
  });
}

function search(term: string): void {
  const input = screen.getByPlaceholderText(/Sök i dokument/i);
  fireEvent.change(input, { target: { value: term } });
  fireEvent.submit(input.closest("form") as HTMLFormElement);
}

beforeEach(() => { online = false; vi.clearAllMocks(); });

describe("DocumentSearchPage offline (#1244)", () => {
  it("sökrutan går att använda, och omfånget säger vad som söks", () => {
    renderPage();
    expect(screen.getByPlaceholderText(/Sök i dokument/i)).toBeEnabled();
    expect(screen.getByText(/söker i dokumenten på den här enheten/)).toBeInTheDocument();
  });

  it("träffarna märks som lokal cache", () => {
    renderPage();
    search("stämning");
    expect(screen.getByText("Lokal cache")).toBeInTheDocument();
  });

  it("online märks träffarna inte", () => {
    online = true;
    renderPage();
    search("stämning");
    expect(screen.queryByText("Lokal cache")).not.toBeInTheDocument();
  });

  it("en träff öppnas via ärendets dokumentväg, på träffsidan", async () => {
    renderPage();
    search("stämning");
    fireEvent.click(screen.getByRole("button", { name: "stamning.pdf" }));
    await waitFor(() => expect(openMatterDocument).toHaveBeenCalledWith(
      { id: "d1", storagePath: "documents/d1.pdf", fileName: "stamning.pdf" }, 3,
    ));
  });
});
