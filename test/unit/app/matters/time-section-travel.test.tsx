/**
 * Resförslaget i ärendets **Registrera tid** (#2295): det visas för en ny post
 * när beskrivningen nämner en av byråns platser, aldrig i Ändra, och Spara gör
 * arbetsposten, tidsspillan och utläggen i ordning utan att dubblera något
 * efter ett fel. Platserna är påhittade.
 */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { type FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { forMatter, renderTimeSection } from "./time-section-fixture";

const PLACES = [
  { id: "p1", name: "Påhittade tingsrätten", keywords: ["påhitt"], minutes: 90, mil: 4, text: null },
  { id: "p2", name: "Påhittade häktet", keywords: ["påhitt", "häktet"], minutes: 120, mil: null, text: null },
];

/** Gånger `expense.create` ska fela innan det går igenom. */
let expenseFailures = 0;

function handlers(places = PLACES) {
  return {
    "organization.getSettings": () => ({ standardAtgarder: [], travelPlaces: places }),
    // 250 öre/km = 25 kr/mil i profilen.
    "user.current": () => ({ id: "u1", name: "Anna", role: "LAWYER", mileageRate: 250 }),
    "timeEntry.list": () => ({
      entries: [{ id: "t1", date: "2026-03-01", minutes: 60, description: "Förhandling på påhitt", billable: true, user: { name: "Anna" } }],
      totalMinutes: 60,
    }),
    "expense.create": () => {
      if (expenseFailures > 0) { expenseFailures -= 1; throw new Error("nätet föll"); }
      return { id: "e-ny" };
    },
  };
}

beforeEach(() => {
  expenseFailures = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

function openCreate(description: string): HTMLElement {
  fireEvent.click(screen.getByText("+ Registrera tid"));
  const dialog = screen.getByRole("dialog", { name: "Registrera tid" });
  fireEvent.change(within(dialog).getByLabelText("Beskrivning *"), { target: { value: description } });
  return dialog;
}

/** Bara den första platsen: bil med milersättning och parkering. */
async function renderOnePlace(): Promise<FakeTrpcRender> {
  const first = PLACES[0];
  return renderTimeSection(handlers(first ? [first] : []));
}

/** Anropen till ändringarna, i ordning. */
function mutationOrder(view: FakeTrpcRender): Array<{ path: string; input: unknown }> {
  return view.fake.calls.filter((c) => c.type === "mutation").map((c) => ({ path: c.path, input: c.input }));
}

describe("TimeSection — resförslaget (#2295)", () => {
  it("visas inte utan en plats i beskrivningen", async () => {
    await renderOnePlace();
    openCreate("Genomgång av handlingar");
    expect(screen.queryByRole("region", { name: "Resförslag" })).not.toBeInTheDocument();
  });

  it("visas för en ny post när beskrivningen nämner en plats, och följer texten", async () => {
    await renderOnePlace();
    const dialog = openCreate("Förhandling på Påhittade");
    const region = within(dialog).getByRole("region", { name: "Resförslag" });
    expect(within(region).getByText("Resa – Påhittade tingsrätten")).toBeInTheDocument();
    expect(within(region).getByLabelText("Färdsätt")).toHaveValue("BIL");
    expect(within(region).queryByLabelText("Plats")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Beskrivning *"), { target: { value: "Förhandling" } });
    expect(within(dialog).queryByRole("region", { name: "Resförslag" })).not.toBeInTheDocument();
  });

  it("visas aldrig i Ändra", async () => {
    await renderOnePlace();
    fireEvent.click(screen.getByText("Ändra"));
    const dialog = screen.getByRole("dialog", { name: "Ändra tidregistrering" });
    expect(within(dialog).getByLabelText("Beskrivning *")).toHaveValue("Förhandling på påhitt");
    expect(within(dialog).queryByRole("region", { name: "Resförslag" })).not.toBeInTheDocument();
  });

  it("flera träffar: Plats med längst restid förvald, och ett byte fyller raderna på nytt", async () => {
    await renderTimeSection(handlers());
    const region = within(openCreate("Besök på påhitt")).getByRole("region", { name: "Resförslag" });
    expect(within(region).getByLabelText("Plats")).toHaveValue("p2");
    expect(within(region).queryByText("Milersättning")).not.toBeInTheDocument();
    fireEvent.change(within(region).getByLabelText("Plats"), { target: { value: "p1" } });
    expect(within(region).getByText("Resa – Påhittade tingsrätten")).toBeInTheDocument();
    expect(within(region).getByText("Milersättning")).toBeInTheDocument();
  });

  it("Spara: arbetsposten, tidsspillan utan timpris och utläggen i ordning; Tid och Utlägg läses om", async () => {
    const view = await renderOnePlace();
    const dialog = openCreate("Förhandling på påhitt");
    fireEvent.change(within(dialog).getByLabelText("Belopp (SEK, exkl. moms)"), { target: { value: "40" } });
    fireEvent.click(within(dialog).getByText("Spara"));
    await waitFor(() => expect(mutationOrder(view)).toHaveLength(4));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrera tid" })).not.toBeInTheDocument());
    const calls = mutationOrder(view);
    expect(calls.map((c) => c.path)).toEqual(["timeEntry.create", "timeEntry.create", "expense.create", "expense.create"]);
    expect(calls[0]?.input).toMatchObject({ description: "Förhandling på påhitt", matterId: "m1" });
    expect(calls[1]?.input).toMatchObject({ kind: "TIDSSPILLAN", minutes: 90, billable: true, matterId: "m1" });
    expect(calls[1]?.input).not.toHaveProperty("hourlyRate");
    expect(calls[2]?.input).toMatchObject({ amount: 10_000, trip: { from: "Kontoret", to: "Påhittade tingsrätten", mil: 4, krPerMil: 25 } });
    expect(calls[3]?.input).toMatchObject({ amount: 4000, description: "Parkeringsavgift", vatRate: 2500, billable: true });
    expect(invalidatedPaths(view.invalidate)).toEqual(expect.arrayContaining([forMatter("timeEntry.list", "m1"), forMatter("expense.list", "m1")]));
  });

  it("en urkryssad rad och en rad utan belopp sparas inte", async () => {
    const view = await renderOnePlace();
    const dialog = openCreate("Förhandling på påhitt");
    fireEvent.click(within(dialog).getByLabelText("Ta med Milersättning"));
    fireEvent.click(within(dialog).getByText("Spara"));
    await waitFor(() => expect(mutationOrder(view).map((c) => c.path)).toEqual(["timeEntry.create", "timeEntry.create"]));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrera tid" })).not.toBeInTheDocument());
  });

  it("ett fel efter arbetsposten visas, och ett nytt Spara skapar inte arbetsposten igen", async () => {
    expenseFailures = 1;
    const view = await renderOnePlace();
    const dialog = openCreate("Förhandling på påhitt");
    fireEvent.change(within(dialog).getByLabelText("Färdsätt"), { target: { value: "TAG" } });
    fireEvent.change(within(dialog).getByLabelText("Belopp (SEK, exkl. moms)"), { target: { value: "300" } });
    fireEvent.click(within(dialog).getByText("Spara"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Kunde inte spara: nätet föll");
    expect(screen.getByRole("dialog", { name: "Registrera tid" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("Spara"));
    await waitFor(() => expect(mutationOrder(view)).toHaveLength(4));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrera tid" })).not.toBeInTheDocument());
    const paths = mutationOrder(view).map((c) => c.path);
    expect(paths).toEqual(["timeEntry.create", "timeEntry.create", "expense.create", "expense.create"]);
    expect(mutationOrder(view)[3]?.input).toMatchObject({ amount: 30_000, vatRate: 600, description: "Tågbiljett – Påhittade tingsrätten t/r" });
  });

});

/** Byråns enda standardåtgärd, föreslagen när domen är registrerad (#958). */
const AVSLUTANDE = {
  id: "avslutande", description: "Avslutande åtgärder", minutes: 45, kind: "ARBETE",
  stage: "CLOSING", paymentMethods: [], billable: true, active: true,
};

/** Spara med en resrad som felar: arbetsposten och tidsspillan står sparade. */
async function savePartially(): Promise<HTMLElement> {
  expenseFailures = 1;
  const dialog = openCreate("Förhandling på påhitt");
  fireEvent.click(within(dialog).getByText("Spara"));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Kunde inte spara: nätet föll");
  return dialog;
}

describe("TimeSection — nästa post efter ett delvis sparande (#2295)", () => {
  it("Avbryt och en ny post: arbetsposten sparas, och formuläret börjar från noll", async () => {
    const view = await renderOnePlace();
    fireEvent.click(within(await savePartially()).getByText("Avbryt"));
    const dialog = openCreate("");
    expect(within(dialog).getByLabelText("Beskrivning *")).toHaveValue("");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Beskrivning *"), { target: { value: "Genomgång av handlingar" } });
    fireEvent.click(within(dialog).getByText("Spara"));
    await waitFor(() => expect(mutationOrder(view)).toHaveLength(4));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrera tid" })).not.toBeInTheDocument());
    expect(mutationOrder(view)[3]).toMatchObject({ path: "timeEntry.create", input: { description: "Genomgång av handlingar" } });
  });

  it("utan något sparat står det ifyllda kvar när dialogen stängs", async () => {
    await renderOnePlace();
    fireEvent.click(within(openCreate("Utkast")).getByText("Avbryt"));
    expect(within(openCreate("Utkast")).queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Beskrivning *")).toHaveValue("Utkast");
  });

  it("en vald standardåtgärd efter ett delvis sparande sparas som en ny arbetspost", async () => {
    const view = await renderTimeSection({
      ...handlers(PLACES.slice(0, 1)),
      "organization.getSettings": () => ({ standardAtgarder: [AVSLUTANDE], travelPlaces: PLACES.slice(0, 1) }),
      "billingRun.list": () => ({ runs: [{ type: "KOSTNADSRAKNING", awardedOre: 500_000 }] }),
    }, { paymentMethod: "RATTSHJALP", matterStatus: "ACTIVE" });
    await savePartially();
    fireEvent.click(screen.getByRole("button", { name: /Avslutande åtgärder/ }));
    const dialog = screen.getByRole("dialog", { name: "Registrera tid" });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByText("Spara"));
    await waitFor(() => expect(mutationOrder(view)).toHaveLength(4));
    expect(mutationOrder(view)[3]).toMatchObject({ path: "timeEntry.create", input: { standardAtgardId: "avslutande", minutes: 45 } });
  });
});
