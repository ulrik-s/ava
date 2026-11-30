/**
 * Test för SuggestionsPanel — rendering, accept/reject, dedup-grupper.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest-compat";
import { SuggestionsPanel } from "@/components/matter/suggestions-panel";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../helpers/trpc-both-fake";
import { fakeTrpcLink, invalidatedPaths, never, TrpcTestProvider } from "../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../helpers/trpc-seeded";

type Group = {
  key: string;
  name: string;
  contactType: string;
  roles: string[];
  personalNumber: string | null;
  orgNumber: string | null;
  email: string | null;
  phone: string | null;
  notes: string[];
  documents: Array<{ title: string | null; fileName: string }>;
  suggestionIds: string[];
};

let groups: Group[] = [];

const M = asId<"MatterId">("m1");

/** Invalideringarna efter ett godkännande eller avvisande. */
const REFRESHED = [
  `document.pendingSuggestions {"matterId":"${M}"}`,
  `document.pendingSuggestionsGrouped {"matterId":"${M}"}`,
  `matter.getById {"id":"${M}"}`,
];

/** Renderar med förslagsgrupperna redan i cachen, som efter första hämtningen. */
function renderPanel(): SeededTrpcRender {
  return renderWithSeededTrpc(<SuggestionsPanel matterId={M} />, {
    "document.pendingSuggestionsGrouped": () => groups,
    "document.acceptSuggestionGroup": () => ({}),
    "document.rejectSuggestionGroup": () => ({}),
  }, (t, qc) => seedQuery(qc, t.document.pendingSuggestionsGrouped.queryKey({ matterId: M }), groups));
}

beforeEach(() => { groups = []; });

const baseGroup = (overrides: Partial<Group> = {}): Group => ({
  key: "g1",
  name: "Anna Andersson",
  contactType: "PERSON",
  roles: ["KLIENT"],
  personalNumber: "19800101-1234",
  orgNumber: null,
  email: "anna@example.com",
  phone: "070-000",
  notes: [],
  documents: [{ title: "Stämning", fileName: "x.pdf" }],
  suggestionIds: ["s1"],
  ...overrides,
});

describe("SuggestionsPanel", () => {
  it("renderar inget vid isLoading", () => {
    const fake = fakeTrpcLink({ "document.pendingSuggestionsGrouped": never });
    const { container } = render(<TrpcTestProvider link={fake.link}><SuggestionsPanel matterId={M} /></TrpcTestProvider>);
    expect(container).toBeEmptyDOMElement();
  });

  it("visar ett förklarande tomtillstånd när inga förslag finns (#1213)", () => {
    groups = [];
    renderPanel();
    expect(screen.getByText("Inga föreslagna parter. AVA föreslår parter ur dokument som laddas upp.")).toBeInTheDocument();
  });

  it("renderar gruppnamn, roll och kontaktdata", () => {
    groups = [baseGroup()];
    renderPanel();
    expect(screen.getByText("Anna Andersson")).toBeInTheDocument();
    expect(screen.getByText(/Klient/i)).toBeInTheDocument();
    expect(screen.getByText(/19800101-1234/)).toBeInTheDocument();
    expect(screen.getByText(/anna@example.com/)).toBeInTheDocument();
  });

  it("visar antal i headern matchande list.length", () => {
    groups = [baseGroup({ key: "a" }), baseGroup({ key: "b", name: "B" })];
    renderPanel();
    expect(screen.getByText("(2)")).toBeInTheDocument();
  });

  it("visar källdokument-titel när det finns", () => {
    groups = [baseGroup()];
    renderPanel();
    expect(screen.getByText(/Från: Stämning/)).toBeInTheDocument();
  });

  it("visar flera roller på samma kontakt (dedup-fall)", () => {
    groups = [baseGroup({ roles: ["KLIENT", "MOTPART"] })];
    renderPanel();
    // Knapptexten reflekterar antal roller
    expect(screen.getByRole("button", { name: /Godkänn \(2 roller\)/ }))
      .toHaveAttribute("title", "Skapar/återanvänder part och länkar 2 roller till ärendet");
  });

  it("rubriken säger \"parter\" (#1647)", () => {
    groups = [baseGroup()];
    renderPanel();
    expect(screen.getByText(/Föreslagna parter från dokumentanalys/)).toBeInTheDocument();
  });

  it("klick på Godkänn anropar acceptSuggestionGroup med suggestionIds och hämtar om", async () => {
    groups = [baseGroup({ suggestionIds: ["s1", "s2"] })];
    const view = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Godkänn/ }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(REFRESHED));
    expect(callsTo(view.fake, "document.acceptSuggestionGroup")).toEqual([{ suggestionIds: ["s1", "s2"] }]);
  });

  it("klick på Avvisa anropar rejectSuggestionGroup och hämtar om", async () => {
    groups = [baseGroup({ suggestionIds: ["s1"] })];
    const view = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Avvisa/ }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(REFRESHED));
    expect(callsTo(view.fake, "document.rejectSuggestionGroup")).toEqual([{ suggestionIds: ["s1"] }]);
  });

  it("renderar notes som listpunkter", () => {
    groups = [baseGroup({ notes: ["Noterad i avtal", "Bekräftad via mail"] })];
    renderPanel();
    expect(screen.getByText("Noterad i avtal")).toBeInTheDocument();
    expect(screen.getByText("Bekräftad via mail")).toBeInTheDocument();
  });

  it("visar orgNumber när contactType=COMPANY", () => {
    groups = [
      baseGroup({
        contactType: "COMPANY",
        personalNumber: null,
        orgNumber: "556123-4567",
      }),
    ];
    renderPanel();
    expect(screen.getByText(/Orgnr: 556123-4567/)).toBeInTheDocument();
  });
});
