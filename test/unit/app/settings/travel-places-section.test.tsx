/**
 * `TravelPlacesSection` (#2294) — admin underhåller byråns reseplatser under
 * Inställningar → Resor. Listan sparas som en ENHET med
 * `organization.updateSettings({ travelPlaces })`, som standardåtgärderna.
 */

import { screen, fireEvent, within, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest-compat";
import { TravelPlacesSection } from "@/app/settings/_travel-places-section";
import type { TravelPlace } from "@/lib/shared/travel-places";
import { isUuid } from "@/lib/shared/uuid";
import { rowOrder, sortColumn } from "../../../helpers/data-table";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

const TINGSRATTEN: TravelPlace = { id: "p1", name: "Tingsrätten", keywords: ["tingsrätt", "TR"], minutes: 90, mil: 4.5, text: null };
const HAKTET: TravelPlace = { id: "p2", name: "Häktet", keywords: ["häkte"], minutes: 60, mil: null, text: "Besök på häktet" };

let places: TravelPlace[] = [];
let reply: (input: unknown) => unknown = () => ({});
let view: SeededTrpcRender | undefined;

function renderSection(): SeededTrpcRender {
  view = renderWithSeededTrpc(<TravelPlacesSection />, { "organization.updateSettings": (input) => reply(input) }, (t, qc) => {
    seedDataTable("list.travel-places", undefined, { id: "u1", role: "ADMIN" })(t, qc);
    seedQuery(qc, t.organization.getSettings.queryKey(), { travelPlaces: places });
  });
  return view;
}

/** Listorna som skickats till `organization.updateSettings`, i ordning. */
function saved(): TravelPlace[][] {
  return (view?.fake.calls ?? [])
    .filter((c) => c.path === "organization.updateSettings")
    .map((c) => (c.input as { travelPlaces: TravelPlace[] }).travelPlaces);
}

async function firstSaved(): Promise<TravelPlace[]> {
  await waitFor(() => expect(saved()).toHaveLength(1));
  return saved()[0] ?? [];
}

const type = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

beforeEach(() => { view = undefined; places = [TINGSRATTEN, HAKTET]; reply = () => ({}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("TravelPlacesSection", () => {
  it("listar platserna med sökord, restid, mil och egen text", () => {
    renderSection();
    const table = within(screen.getByRole("table"));
    for (const header of ["Namn", "Sökord", "Restid t/r (h)", "Mil t/r", "Egen text", "Ta bort"]) {
      expect(table.getByRole("columnheader", { name: new RegExp(header.replace(/[()/]/g, "\\$&")) })).toBeInTheDocument();
    }
    expect(table.getByText("tingsrätt, TR")).toBeInTheDocument();
    expect(table.getByText("1,5")).toBeInTheDocument();
    expect(table.getByText("4,5")).toBeInTheDocument();
    expect(table.getByText("—")).toBeInTheDocument();
    expect(table.getByText("Besök på häktet")).toBeInTheDocument();
  });

  it("utan platser visas en tom text", () => {
    places = [];
    renderSection();
    expect(screen.getByText("Inga platser ännu.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("Lägg till: sökordet förifylls med namnet och hela listan skickas", async () => {
    renderSection();
    type("Namn", "  Hovrätten ");
    expect(screen.getByLabelText("Sökord")).toHaveValue("  Hovrätten ");
    type("Restid t/r inkl. ställtid (h)", "2,5");
    type("Mil t/r", "12,5");
    fireEvent.click(screen.getByText("Lägg till"));

    const list = await firstSaved();
    expect(list.slice(0, 2)).toEqual([TINGSRATTEN, HAKTET]);
    expect(list[2]).toMatchObject({ name: "Hovrätten", keywords: ["Hovrätten"], minutes: 150, mil: 12.5, text: null });
    expect(isUuid(list[2]?.id ?? "")).toBe(true);
    // Formuläret töms efter tillägget.
    expect(screen.getByLabelText("Namn")).toHaveValue("");
  });

  it("egna sökord (kommaseparerade) ersätter namnet, och egen text följer med", async () => {
    renderSection();
    type("Namn", "Polisstationen");
    type("Sökord", "polis, , station ");
    type("Namn", "Polishuset");
    expect(screen.getByLabelText("Sökord")).toHaveValue("polis, , station ");
    type("Egen text", "  Förhör hos polisen ");
    fireEvent.keyDown(screen.getByLabelText("Namn"), { key: "Enter" });

    const list = await firstSaved();
    expect(list[2]).toMatchObject({ name: "Polishuset", keywords: ["polis", "station"], text: "Förhör hos polisen" });
  });

  it("tom mil (och 0 mil) skickas som null", async () => {
    renderSection();
    type("Namn", "Rättspsyk");
    type("Mil t/r", "0");
    fireEvent.click(screen.getByText("Lägg till"));
    expect((await firstSaved())[2]?.mil).toBeNull();
  });

  it("tomt namn eller otillåten restid går inte att lägga till", () => {
    renderSection();
    const button = screen.getByText("Lägg till");
    expect(button).toBeDisabled();
    type("Namn", "   ");
    expect(button).toBeDisabled();
    type("Namn", "Hovrätten");
    expect(button).toBeEnabled();
    type("Restid t/r inkl. ställtid (h)", "0,33");
    expect(button).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("Namn"), { key: "Enter" });
    type("Restid t/r inkl. ställtid (h)", "0");
    expect(button).toBeDisabled();
    expect(saved()).toEqual([]);
  });

  it("Ta bort sparar listan utan platsen och hämtar om inställningarna", async () => {
    const { invalidate } = renderSection();
    fireEvent.click(screen.getByLabelText("Ta bort Häktet"));
    expect(await firstSaved()).toEqual([TINGSRATTEN]);
    await waitFor(() => expect(invalidatedPaths(invalidate)).toEqual(["organization.getSettings"]));
  });

  it("ett fel från servern visas under listan", async () => {
    reply = () => { throw new Error("Endast administratörer får ändra byråns inställningar"); };
    renderSection();
    fireEvent.click(screen.getByLabelText("Ta bort Häktet"));
    expect(await screen.findByText(/Kunde inte spara platserna: Endast administratörer/)).toBeInTheDocument();
  });

  it("tabellen sorterar på namn, restid och mil", () => {
    renderSection();
    const order = (): string[] => rowOrder(["Tingsrätten", "Häktet"]);
    sortColumn("Namn", "asc");
    expect(order()).toEqual(["Häktet", "Tingsrätten"]);
    sortColumn("Restid t/r (h)", "asc");
    expect(order()).toEqual(["Häktet", "Tingsrätten"]);
    sortColumn("Mil t/r", "desc");
    expect(order()).toEqual(["Tingsrätten", "Häktet"]);
  });
});
