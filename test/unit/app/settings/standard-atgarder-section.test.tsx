/**
 * `StandardAtgarderSection` (#956) — admin underhåller byråns standardåtgärder.
 * Listan är byråkonfiguration: den sparas som en ENHET, så en borttagen åtgärd
 * försvinner ur den sparade listan. Avställning finns för åtgärder som redan
 * använts i ärenden — de får inte bara raderas, då tappar historiken sin referens.
 */

import { screen, fireEvent, within, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest-compat";
import { StandardAtgarderSection } from "@/app/settings/_standard-atgarder-section";
import { columnHeader, rowOrder, sortColumn } from "../../../helpers/data-table";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

const settings = {
  standardAtgarder: [
    { id: "inledande-atgarder", description: "Inledande åtgärder och genomgång av handlingar", minutes: 30, kind: "ARBETE", stage: "OPENING", paymentMethods: [], billable: true, active: true },
    { id: "gammal", description: "Gammal åtgärd", minutes: 15, kind: "ARBETE", stage: "ANY", paymentMethods: [], billable: true, active: false },
  ],
};
let view: SeededTrpcRender | undefined;

/** Renderar sektionen med byråns inställningar och tabellens vy-val i cachen (#1146). */
function renderSection(): SeededTrpcRender {
  view = renderWithSeededTrpc(<StandardAtgarderSection />, { "organization.updateSettings": () => ({}) }, (t, qc) => {
    seedDataTable("list.standard-atgarder", undefined, { id: "u1", role: "LAWYER" })(t, qc);
    seedQuery(qc, t.organization.getSettings.queryKey(), settings);
  });
  return view;
}

/** Indata till `organization.updateSettings`, i ordning. */
function updates(): unknown[] {
  return (view?.fake.calls ?? []).filter((c) => c.path === "organization.updateSettings").map((c) => c.input);
}

/** Den första sparade listan, när den kommit fram till länken. */
async function firstSaved<T>(): Promise<T> {
  await waitFor(() => expect(updates()).toHaveLength(1));
  return updates()[0] as T;
}

beforeEach(() => { view = undefined; });
afterEach(() => { vi.restoreAllMocks(); });

describe("StandardAtgarderSection", () => {
  it("listar byråns åtgärder med tid, skede och kategori", () => {
    renderSection();
    // Skede-/kategori-etiketterna finns även i lägg-till-formulärets dropdowns,
    // så tabellen frågas ut för sig.
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Inledande åtgärder och genomgång av handlingar")).toBeInTheDocument();
    expect(table.getByText("0,5")).toBeInTheDocument(); // decimaltimmar (#1542)
    expect(table.getByRole("columnheader", { name: /Tid \(h\)/ })).toBeInTheDocument();
    expect(table.getByText("Inledande — vid uppdragets början")).toBeInTheDocument();
    // Avställda visas kvar (historiken refererar dem) men märks med Aktivera.
    expect(table.getByText("Gammal åtgärd")).toBeInTheDocument();
    expect(screen.getByLabelText("Aktivera Gammal åtgärd")).toBeInTheDocument();
  });

  it("ny åtgärd får ett läsbart slug-id ur beskrivningen", async () => {
    renderSection();
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "Avslutande åtgärder inklusive dom" } });
    fireEvent.change(screen.getByLabelText("Tid (h)"), { target: { value: "0,75" } });
    fireEvent.change(screen.getByLabelText("Skede"), { target: { value: "CLOSING" } });
    fireEvent.click(screen.getByText("Lägg till"));

    const saved = await firstSaved<{ standardAtgarder: Array<Record<string, unknown>> }>();
    expect(updates()).toHaveLength(1);
    expect(saved.standardAtgarder).toHaveLength(3); // befintliga bevarade
    expect(saved.standardAtgarder[2]).toMatchObject({
      id: "avslutande-atgarder-inklusive-dom", // å/ä/ö → a/a/o, inte bortkastade
      description: "Avslutande åtgärder inklusive dom",
      minutes: 45, stage: "CLOSING", active: true,
    });
  });

  it("id-kollision bryts med löpnummer i stället för att skriva över", async () => {
    renderSection();
    // "Gammal åtgärd" slug:as till "gammal-atgard"; skriv en beskrivning vars
    // slug blir exakt ett BEFINTLIGT id ("gammal") → kollision.
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "Gammal" } });
    fireEvent.click(screen.getByText("Lägg till"));
    const saved = await firstSaved<{ standardAtgarder: Array<{ id: string }> }>();
    expect(saved.standardAtgarder.map((a) => a.id)).toEqual(["inledande-atgarder", "gammal", "gammal-2"]);
  });

  it("avställning växlar active utan att röra övriga åtgärder", async () => {
    renderSection();
    fireEvent.click(screen.getByLabelText("Avställ Inledande åtgärder och genomgång av handlingar"));
    const saved = await firstSaved<{ standardAtgarder: Array<{ id: string; active: boolean }> }>();
    expect(saved.standardAtgarder).toEqual([
      expect.objectContaining({ id: "inledande-atgarder", active: false }),
      expect.objectContaining({ id: "gammal", active: false }),
    ]);
  });

  it("borttagning sparar listan UTAN åtgärden (hela listan ersätts)", async () => {
    renderSection();
    fireEvent.click(screen.getByLabelText("Ta bort Gammal åtgärd"));
    const saved = await firstSaved<{ standardAtgarder: Array<{ id: string }> }>();
    expect(saved.standardAtgarder.map((a) => a.id)).toEqual(["inledande-atgarder"]);
  });

  it("tom beskrivning eller 0 minuter går inte att spara", () => {
    renderSection();
    const button = screen.getByText("Lägg till");
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "   " } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "Åtgärd" } });
    fireEvent.change(screen.getByLabelText("Tid (h)"), { target: { value: "0" } });
    expect(button).toBeDisabled();
  });

  it("en otillåten tid (0,33) visar ett fel och går inte att lägga till (#1545)", () => {
    renderSection();
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "Åtgärd" } });
    fireEvent.change(screen.getByLabelText("Tid (h)"), { target: { value: "0,33" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Ändra värdet");
    expect(screen.getByText("Lägg till")).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("Beskrivning"), { key: "Enter" });
    expect(updates()).toEqual([]);
    fireEvent.change(screen.getByLabelText("Tid (h)"), { target: { value: "0,75" } });
    expect(screen.getByText("Lägg till")).toBeEnabled();
  });

  it("kategorin väljs i formuläret och följer med den nya åtgärden (#1907)", async () => {
    renderSection();
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "Restid till tingsrätten" } });
    fireEvent.change(screen.getByLabelText("Kategori"), { target: { value: "TIDSSPILLAN" } });
    fireEvent.keyDown(screen.getByLabelText("Beskrivning"), { key: "Enter" });
    expect(await firstSaved()).toMatchObject({
      standardAtgarder: [{ id: "inledande-atgarder" }, { id: "gammal" }, { id: "restid-till-tingsratten", kind: "TIDSSPILLAN" }],
    });
  });

  it("sparade åtgärder hämtar om byråns inställningar (#1907)", async () => {
    const { invalidate } = renderSection();
    fireEvent.click(screen.getByLabelText("Ta bort Gammal åtgärd"));
    await waitFor(() => expect(invalidatedPaths(invalidate)).toEqual(["organization.getSettings"]));
  });

  it("tabellen sorterar på beskrivning, tid, skede och kategori (#1907)", () => {
    renderSection();
    const inledande = "Inledande åtgärder och genomgång av handlingar";
    const order = (): string[] => rowOrder([inledande, "Gammal åtgärd"]);
    sortColumn("Beskrivning", "asc");
    expect(order()).toEqual(["Gammal åtgärd", inledande]);
    sortColumn("Tid (h)", "desc");
    expect(order()).toEqual([inledande, "Gammal åtgärd"]);
    // Skedet sorterar på etiketten: "Inledande …" före "Löpande …".
    sortColumn("Skede", "desc");
    expect(order()).toEqual(["Gammal åtgärd", inledande]);
    sortColumn("Skede", "asc");
    expect(order()).toEqual([inledande, "Gammal åtgärd"]);
    // Båda är Arbete: kolumnen markeras som sorterad.
    sortColumn("Kategori", "desc");
    expect(columnHeader("Kategori").textContent).toContain("↓");
  });
});
