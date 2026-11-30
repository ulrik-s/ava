/**
 * Resförslaget på **Tidregistrering** (#2295): formuläret är inbäddat i sidan,
 * så det döljs och nollställs först när alla steg har gått igenom, och ett fel
 * visas i formuläret. Svaren kommer ur `time-page-fixture.tsx`. Platserna är
 * påhittade.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import type { FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { expectRefreshed, page, renderTimePage, resetTimePage } from "./time-page-fixture";

beforeEach(() => {
  resetTimePage();
  page.matters = [{ id: "m1", matterNumber: "2026-0001", title: "Test" }];
  page.currentUser = { id: "u1", role: "LAWYER", mileageRate: 250 };
  page.travelPlaces = [
    { id: "p1", name: "Påhittade tingsrätten", keywords: ["påhitt"], minutes: 60, mil: 2, text: "Resa till rätten" },
    { id: "p2", name: "Annat påhitt", keywords: ["annat"], minutes: 60, mil: null, text: null },
  ];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

const spara = () => fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));

/** Öppnar formuläret, väljer ärendet och skriver beskrivningen. */
function fill(description: string): void {
  fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "2026-0001 — Test" } });
  fireEvent.change(screen.getByLabelText("Beskrivning *"), { target: { value: description } });
}

function paths(view: FakeTrpcRender): string[] {
  return view.fake.calls.filter((c) => c.type === "mutation").map((c) => c.path);
}

describe("TimePage — resförslaget (#2295)", () => {
  it("utan träff sparas arbetsposten precis som förut", async () => {
    const view = await renderTimePage();
    fill("Klientmöte");
    expect(screen.queryByRole("region", { name: "Resförslag" })).not.toBeInTheDocument();
    spara();
    await waitFor(() => expect(paths(view)).toEqual(["timeEntry.create"]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Spara$/i })).not.toBeInTheDocument());
   
    expect(paths(view)).toEqual(["timeEntry.create"]);
  });

  it("vid lika restid förvalt i namnordning, platsens egna text och sparat i ordning", async () => {
    const view = await renderTimePage();
    fill("Förhandling på påhitt, annat ärende");
    const region = screen.getByRole("region", { name: "Resförslag" });
    expect(within(region).getByLabelText("Plats")).toHaveValue("p2");
    fireEvent.change(within(region).getByLabelText("Plats"), { target: { value: "p1" } });
    expect(within(region).getAllByLabelText("Beskrivning")[0]).toHaveValue("Resa till rätten");
    spara();
    // Parkeringen saknar belopp och sparas inte.
    await waitFor(() => expect(paths(view)).toEqual(["timeEntry.create", "timeEntry.create", "expense.create"]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Spara$/i })).not.toBeInTheDocument());
    const spill = view.fake.calls.filter((c) => c.path === "timeEntry.create")[1]?.input;
    expect(spill).toMatchObject({ kind: "TIDSSPILLAN", matterId: "m1", description: "Resa till rätten" });
    expect(spill).not.toHaveProperty("hourlyRate");
    expectRefreshed(view);
  });

  it("ett fel visas i formuläret, som står kvar, och ett nytt Spara gör bara det som återstår", async () => {
    page.errors["expense.create"] = "nätet föll";
    const view = await renderTimePage();
    fill("Förhandling på påhitt");
    spara();
    expect(await screen.findByRole("alert")).toHaveTextContent("Kunde inte spara: nätet föll");
    expect(screen.getByLabelText("Beskrivning *")).toHaveValue("Förhandling på påhitt");
    delete page.errors["expense.create"];
    spara();
    await waitFor(() => expect(paths(view)).toEqual(["timeEntry.create", "timeEntry.create", "expense.create", "expense.create"]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Spara$/i })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
    expect(screen.getByLabelText("Beskrivning *")).toHaveValue("");
  });

  it("Avbryt efter ett delvis sparande: nästa post sparas och börjar från noll", async () => {
    page.errors["expense.create"] = "nätet föll";
    const view = await renderTimePage();
    fill("Förhandling på påhitt");
    spara();
    expect(await screen.findByRole("alert")).toHaveTextContent("Kunde inte spara: nätet föll");
    delete page.errors["expense.create"];
    fireEvent.click(screen.getByRole("button", { name: /^Avbryt$/i }));
    fill("Klientmöte");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    spara();
    await waitFor(() => expect(paths(view)).toEqual(["timeEntry.create", "timeEntry.create", "expense.create", "timeEntry.create"]));
    const last = view.fake.calls.filter((c) => c.path === "timeEntry.create")[2]?.input;
    expect(last).toMatchObject({ description: "Klientmöte" });
  });

  it("Avbryt utan något sparat behåller det ifyllda", async () => {
    await renderTimePage();
    fill("Klientmöte");
    fireEvent.click(screen.getByRole("button", { name: /^Avbryt$/i }));
    fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
    expect(screen.getByLabelText("Beskrivning *")).toHaveValue("Klientmöte");
  });
});
