/**
 * Tester för byråns ordlistor i inställningarna: `DocumentKindsSection`
 * (ADR 0038, byråns egna dokumenttyper) och `MatterTypesSection`.
 * Verifierar add/remove → `organization.updateSettings` och att inställningarna
 * hämtas om, mot den nya tRPC-bindningen (ADR 0041).
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest-compat";
import { DocumentKindsSection, MatterTypesSection } from "@/app/settings/_vocabulary-sections";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

let documentKinds: string[] = ["Sekretess"];
let matterTypes: string[] = ["Bodelning"];
let publicAssignmentMatterTypes: string[] | null = null;
let view: SeededTrpcRender | undefined;

/** Renderar med byråns inställningar i cachen; `updateSettings` svarar tomt. */
function render(ui: ReactElement): SeededTrpcRender {
  view = renderWithSeededTrpc(ui, { "organization.updateSettings": () => ({}) }, (t, qc) => {
    seedQuery(qc, t.organization.getSettings.queryKey(), { documentKinds, matterTypes, publicAssignmentMatterTypes });
  });
  return view;
}

/** Indata till `organization.updateSettings`, i ordning. */
function updates(): unknown[] {
  return (view?.fake.calls ?? []).filter((c) => c.path === "organization.updateSettings").map((c) => c.input);
}

/** Väntar tills `updateSettings` anropats med `input`, och att inställningarna hämtas om. */
async function expectUpdate(input: unknown): Promise<void> {
  await waitFor(() => expect(updates()).toEqual([input]));
  if (view) {
    const spy = view.invalidate;
    await waitFor(() => expect(invalidatedPaths(spy)).toEqual(["organization.getSettings"]));
  }
}

beforeEach(() => {
  documentKinds = ["Sekretess"];
  matterTypes = ["Bodelning"];
  publicAssignmentMatterTypes = null;
  view = undefined;
});
afterEach(() => { vi.restoreAllMocks(); });

describe("DocumentKindsSection", () => {
  it("renderar byråns egna typer som chips och nämner de inbyggda", () => {
    render(<DocumentKindsSection />);
    expect(screen.getByText("Sekretess")).toBeInTheDocument();
    expect(screen.getByText(/De inbyggda finns alltid: Stämning, Kallelse/)).toBeInTheDocument();
  });

  it("lägga till typ anropar updateSettings med utökad lista", async () => {
    render(<DocumentKindsSection />);
    fireEvent.change(screen.getByPlaceholderText(/Ny dokumenttyp/), { target: { value: "Original" } });
    fireEvent.click(screen.getByRole("button", { name: "Lägg till" }));
    await expectUpdate({ documentKinds: ["Sekretess", "Original"] });
  });

  it("dubblett läggs inte till", () => {
    render(<DocumentKindsSection />);
    fireEvent.change(screen.getByPlaceholderText(/Ny dokumenttyp/), { target: { value: "Sekretess" } });
    fireEvent.click(screen.getByRole("button", { name: "Lägg till" }));
    expect(updates()).toEqual([]);
  });

  it("ta bort typ anropar updateSettings utan den", async () => {
    documentKinds = ["Sekretess", "Original"];
    render(<DocumentKindsSection />);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort Sekretess" }));
    await expectUpdate({ documentKinds: ["Original"] });
  });

  it("tom vokabulär → visar tomtext", () => {
    documentKinds = [];
    render(<DocumentKindsSection />);
    expect(screen.getByText("Inga egna dokumenttyper ännu.")).toBeInTheDocument();
  });
});

describe("MatterTypesSection", () => {
  it("lägga till ärendetyp anropar updateSettings med utökad lista", async () => {
    render(<MatterTypesSection />);
    expect(screen.getByText("Bodelning")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Ny ärendetyp/), { target: { value: "God man" } });
    fireEvent.click(screen.getByRole("button", { name: "Lägg till" }));
    await expectUpdate({ matterTypes: ["Bodelning", "God man"] });
  });

  it("tom lista → visar tomtext", () => {
    matterTypes = [];
    render(<MatterTypesSection />);
    expect(screen.getByText("Inga ärendetyper ännu.")).toBeInTheDocument();
  });
});

describe("MatterTypesSection — offentligt uppdrag (#1638)", () => {
  const checkbox = (tag: string): HTMLInputElement =>
    screen.getByRole("checkbox", { name: `Offentligt uppdrag: ${tag}` });

  it("varje ärendetyp har en kryssruta som speglar markeringen (aldrig satt = ingen ikryssad)", () => {
    matterTypes = ["Bodelning", "Offentlig försvarare"];
    const { unmount } = render(<MatterTypesSection />);
    expect(checkbox("Bodelning").checked).toBe(false);
    expect(checkbox("Offentlig försvarare").checked).toBe(false);
    unmount();
    publicAssignmentMatterTypes = ["Offentlig försvarare"];
    render(<MatterTypesSection />);
    expect(checkbox("Bodelning").checked).toBe(false);
    expect(checkbox("Offentlig försvarare").checked).toBe(true);
  });

  it("kryssa i sparar listan med typen tillagd", async () => {
    matterTypes = ["Bodelning", "Offentlig försvarare", "Målsägandebiträde"];
    publicAssignmentMatterTypes = ["Offentlig försvarare"];
    render(<MatterTypesSection />);
    fireEvent.click(checkbox("Målsägandebiträde"));
    await expectUpdate({ publicAssignmentMatterTypes: ["Offentlig försvarare", "Målsägandebiträde"] });
  });

  it("kryssa i när markeringen aldrig satts ger en lista med bara den typen", async () => {
    render(<MatterTypesSection />);
    fireEvent.click(checkbox("Bodelning"));
    await expectUpdate({ publicAssignmentMatterTypes: ["Bodelning"] });
  });

  it("kryssa ur sparar listan utan typen", async () => {
    matterTypes = ["Bodelning", "Offentlig försvarare"];
    publicAssignmentMatterTypes = ["Offentlig försvarare", "Bodelning"];
    render(<MatterTypesSection />);
    fireEvent.click(checkbox("Offentlig försvarare"));
    await expectUpdate({ publicAssignmentMatterTypes: ["Bodelning"] });
  });

  it("ta bort en markerad ärendetyp tar också bort den ur markeringen", async () => {
    matterTypes = ["Bodelning", "Offentlig försvarare"];
    publicAssignmentMatterTypes = ["Offentlig försvarare"];
    render(<MatterTypesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort Offentlig försvarare" }));
    await expectUpdate({ matterTypes: ["Bodelning"], publicAssignmentMatterTypes: [] });
  });

  it("ta bort en omarkerad ärendetyp rör inte markeringen", async () => {
    matterTypes = ["Bodelning", "Offentlig försvarare"];
    publicAssignmentMatterTypes = ["Offentlig försvarare"];
    render(<MatterTypesSection />);
    fireEvent.click(screen.getByRole("button", { name: "Ta bort Bodelning" }));
    await expectUpdate({ matterTypes: ["Offentlig försvarare"] });
  });

  it("dokumenttyperna har ingen kryssruta", () => {
    render(<DocumentKindsSection />);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
