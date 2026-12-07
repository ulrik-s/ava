/**
 * TimePage — listans kolumner, period, dag och tittare (#1904, #2096, #2097,
 * #2114). Listans indata läses ur frågan sidan visar (`shownInput`), och
 * svaren kommer ur `time-page-fixture.tsx` (#1928).
 */

import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import { periodFrom, periodTo } from "@/lib/client/time-filter";
import { rowOrder, sortColumn } from "../../../helpers/data-table";
import { callsTo, type FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { page, renderTimePage, resetTimePage, shownInput, shownList } from "./time-page-fixture";

beforeEach(() => {
  // Fast klocka (#2096): listan öppnas på idag = 2026-11-24 i Stockholm.
  vi.setSystemTime(new Date("2026-11-24T12:00:00Z"));
  resetTimePage();
});

afterEach(() => {
  vi.setSystemTime();
});

/** Väntar tills listan som visas frågar efter `fields`. */
async function expectShown(view: FakeTrpcRender, fields: Record<string, unknown>): Promise<void> {
  await waitFor(() => expect(shownInput(view)).toMatchObject(fields));
}

/** Tre poster där varje kolumn ger en egen ordning. */
const sortableEntries = (): Array<Record<string, unknown>> => [
  { id: "a", date: "2026-03-01", minutes: 30, description: "Bbb", billable: true,
    matter: { id: "m1", matterNumber: "2026-0002", title: "X", matterType: "LVU" }, user: { name: "Cecilia" } },
  { id: "b", date: "2026-01-01", minutes: 90, description: "Ccc", billable: false,
    matter: { id: "m2", matterNumber: "2026-0003", title: "Y" }, user: null },
  { id: "c", date: "2026-02-01", minutes: 60, description: "Aaa", billable: true,
    matter: { id: "m3", matterNumber: "2026-0001", title: "Z" }, user: { name: "Bo" } },
];
const descriptions = ["Aaa", "Bbb", "Ccc"];

describe("TimePage — kolumnerna sorterar på det som visas (#1904)", () => {
  beforeEach(() => {
    page.timeData = { entries: sortableEntries(), total: 3, pages: 1, totalMinutes: 180 };
  });

  it("Datum, Ärende och Advokat", async () => {
    await renderTimePage();
    sortColumn("Datum", "asc");
    expect(rowOrder(descriptions)).toEqual(["Ccc", "Aaa", "Bbb"]);
    sortColumn("Ärende", "asc");
    expect(rowOrder(descriptions)).toEqual(["Aaa", "Bbb", "Ccc"]);
    sortColumn("Advokat", "desc");
    expect(rowOrder(descriptions)).toEqual(["Bbb", "Aaa", "Ccc"]);
  });

  it("Tid, Beskrivning och Deb.", async () => {
    await renderTimePage();
    sortColumn("Tid (h)", "desc");
    expect(rowOrder(descriptions)).toEqual(["Ccc", "Aaa", "Bbb"]);
    sortColumn("Beskrivning", "desc");
    expect(rowOrder(descriptions)).toEqual(["Ccc", "Bbb", "Aaa"]);
    sortColumn("Deb.", "asc");
    expect(rowOrder(descriptions)[0]).toBe("Ccc");
  });

  it("Ärende visar typen sist när ärendet har en, och raden utan typ annars (#2383)", async () => {
    await renderTimePage();
    expect(screen.getByRole("link", { name: "2026-0002 — X — LVU" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2026-0003 — Y" })).toBeInTheDocument();
  });

  it("summaraden räknar ihop tiden på raderna", async () => {
    await renderTimePage();
    expect(screen.getByText("3")).toHaveClass("font-mono");
  });
});

describe("TimePage — periodfiltret (#1904)", () => {
  it("Från och Till begränsar listan och går till första sidan; Rensa tar bort perioden", async () => {
    page.timeData = { entries: [], total: 100, pages: 3, totalMinutes: 0 };
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    expect(shownInput(view)?.page).toBe(2);
    fireEvent.change(screen.getByLabelText("Från"), { target: { value: "2026-01-01" } });
    expect(shownInput(view)).toMatchObject({ page: 1, from: new Date("2026-01-01T00:00:00.000") });
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    fireEvent.change(screen.getByLabelText("Till"), { target: { value: "2026-01-31" } });
    expect(shownInput(view)).toMatchObject({ page: 1, to: new Date("2026-01-31T23:59:59.999") });
    fireEvent.click(screen.getByRole("button", { name: "Rensa" }));
    // Utan period visar listan åter dagen (#2096).
    expect(shownInput(view)).toMatchObject({ page: 1, from: periodFrom("2026-11-24"), to: periodTo("2026-11-24") });
    expect(screen.queryByRole("button", { name: "Rensa" })).toBeNull();
  });

  it("Föregående går tillbaka en sida", async () => {
    page.timeData = { entries: [], total: 100, pages: 3, totalMinutes: 0 };
    await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    fireEvent.click(await screen.findByRole("button", { name: "Föregående" }));
    expect(await screen.findByText(/Sida 1 av 3/)).toBeInTheDocument();
  });
});

describe("TimePage — en dag i taget (#2096)", () => {
  const dayRange = (day: string) => ({ from: periodFrom(day), to: periodTo(day) });
  const step = (name: "Föregående dag" | "Nästa dag") => fireEvent.click(screen.getByRole("button", { name }));

  it("öppnas på idag, med Idag mellan pilarna", async () => {
    const view = await renderTimePage();
    expect(callsTo(view.fake, "timeEntry.list")).toEqual([expect.objectContaining({ page: 1, pageSize: 50, ...dayRange("2026-11-24") })]);
    expect(screen.getByText("Idag")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Föregående dag" })).toBeInTheDocument();
  });

  it("pilarna byter dag och dagens namn", async () => {
    const view = await renderTimePage();
    step("Föregående dag");
    expect(shownInput(view)).toMatchObject(dayRange("2026-11-23"));
    expect(screen.getByText("Igår")).toBeInTheDocument();
    step("Nästa dag");
    expect(screen.getByText("Idag")).toBeInTheDocument();
    step("Nästa dag");
    expect(screen.getByText("Imorgon")).toBeInTheDocument();
    step("Nästa dag");
    expect(screen.getByText("torsdag 26 november 2026")).toBeInTheDocument();
    await expectShown(view, dayRange("2026-11-26"));
    expect(callsTo(view.fake, "timeEntry.list").at(-1)).toMatchObject(dayRange("2026-11-26"));
  });

  it("dagbyte går till första sidan", async () => {
    page.timeData = { entries: [], total: 100, pages: 3, totalMinutes: 0 };
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    expect(await screen.findByText("Sida 2 av 3")).toBeInTheDocument();
    step("Föregående dag");
    expect(await screen.findByText("Sida 1 av 3")).toBeInTheDocument();
    expect(shownInput(view)).toMatchObject({ page: 1, ...dayRange("2026-11-23") });
  });

  it("Totalt: visar frågans summa", async () => {
    page.timeData.totalMinutes = 150;
    await renderTimePage();
    expect(screen.getByText("Totalt: 2,5 h")).toBeInTheDocument();
  });

  it("bara Från ger perioden och döljer pilarna och dagens namn", async () => {
    const view = await renderTimePage();
    fireEvent.change(screen.getByLabelText("Från"), { target: { value: "2026-01-01" } });
    expect(shownInput(view)).toMatchObject({ from: periodFrom("2026-01-01"), to: undefined });
    expect(screen.queryByText("Idag")).toBeNull();
    expect(screen.queryByRole("button", { name: "Föregående dag" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nästa dag" })).toBeNull();
  });

  it("bara Till ger perioden och döljer pilarna", async () => {
    const view = await renderTimePage();
    fireEvent.change(screen.getByLabelText("Till"), { target: { value: "2026-01-31" } });
    expect(shownInput(view)).toMatchObject({ from: undefined, to: periodTo("2026-01-31") });
    expect(screen.queryByRole("button", { name: "Nästa dag" })).toBeNull();
  });

  it("Rensa visar åter samma dag som innan perioden valdes", async () => {
    const view = await renderTimePage();
    step("Föregående dag");
    fireEvent.change(screen.getByLabelText("Från"), { target: { value: "2026-01-01" } });
    expect(screen.queryByText("Igår")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Rensa" }));
    expect(screen.getByText("Igår")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Föregående dag" })).toBeInTheDocument();
    expect(shownInput(view)).toMatchObject({ page: 1, ...dayRange("2026-11-23") });
  });

  it("en dag utan poster visar tomtexten", async () => {
    await renderTimePage();
    expect(screen.getByText("Inga tidsposter.")).toBeInTheDocument();
  });
});

describe("TimePage — pilarna vid formulärets Datum * (#2097)", () => {
  /** Öppnar + Registrera tid och ger formuläret, där pilarna avgränsas. */
  async function openForm(): Promise<{ form: HTMLElement; view: FakeTrpcRender }> {
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
    const form = view.container.querySelector("form");
    if (!form) throw new Error("formuläret saknas");
    return { form, view };
  }
  const dateOf = (form: HTMLElement) => within(form).getByLabelText<HTMLInputElement>(/Datum \*/).value;

  it("stegar formulärets datum utan att skicka formuläret eller byta listans dag", async () => {
    const { form, view } = await openForm();
    expect(dateOf(form)).toBe("2026-11-24");
    fireEvent.click(within(form).getByRole("button", { name: "Föregående dag" }));
    expect(dateOf(form)).toBe("2026-11-23");
    fireEvent.click(within(form).getByRole("button", { name: "Nästa dag" }));
    fireEvent.click(within(form).getByRole("button", { name: "Nästa dag" }));
    expect(dateOf(form)).toBe("2026-11-25");
    expect(screen.getByText("Idag")).toBeInTheDocument();
    expect(callsTo(view.fake, "timeEntry.create")).toEqual([]);
  });

  it("Spara skickar det stegade datumet", async () => {
    const { form, view } = await openForm();
    fireEvent.click(within(form).getByRole("button", { name: "Föregående dag" }));
    fireEvent.change(within(form).getByLabelText<HTMLInputElement>(/Beskrivning/i), { target: { value: "Möte" } });
    fireEvent.click(within(form).getByRole("button", { name: /^Spara$/i }));
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.create")).toEqual([expect.objectContaining({ date: "2026-11-23" })]));
  });

  it("formuläret börjar på idag fast listan visar igår", async () => {
    await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Föregående dag" }));
    expect(screen.getByText("Igår")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
    expect(screen.getByLabelText<HTMLInputElement>(/Datum \*/).value).toBe("2026-11-24");
  });

  it("efter Spara börjar formuläret åter på idag", async () => {
    const { form, view } = await openForm();
    fireEvent.click(within(form).getByRole("button", { name: "Föregående dag" }));
    fireEvent.click(within(form).getByRole("button", { name: /^Spara$/i }));
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.create")).toHaveLength(1));
    await waitFor(() => expect(view.container.querySelector("form")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));
    expect(screen.getByLabelText<HTMLInputElement>(/Datum \*/).value).toBe("2026-11-24");
  });

  it("ett tömt datumfält stänger av formulärets pilar", async () => {
    const { form } = await openForm();
    fireEvent.change(within(form).getByLabelText(/Datum \*/), { target: { value: "" } });
    expect(within(form).getByRole("button", { name: "Föregående dag" })).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Nästa dag" })).toBeDisabled();
  });
});

describe("TimePage — egna tider för den som inte är Admin (#2114)", () => {
  it("en Advokat frågar bara efter sina egna poster", async () => {
    const view = await renderTimePage();
    expect(shownList(view)).toMatchObject({ input: { userId: "u1" }, enabled: true });
    expect(callsTo(view.fake, "timeEntry.list")).toEqual([expect.objectContaining({ userId: "u1" })]);
  });

  it("en Assistent frågar bara efter sina egna poster", async () => {
    page.currentUser = { id: "u7", role: "ASSISTANT" };
    const view = await renderTimePage();
    expect(shownInput(view)).toMatchObject({ userId: "u7" });
  });

  it("en Admin frågar efter allas poster, som förut", async () => {
    page.currentUser = { id: "u2", role: "ADMIN" };
    const view = await renderTimePage();
    expect(shownInput(view)).not.toHaveProperty("userId");
    expect(shownList(view)?.enabled).toBe(true);
    expect(callsTo(view.fake, "timeEntry.list")).toHaveLength(1);
  });

  it("innan user.current har svarat går ingen fråga iväg", async () => {
    page.currentUser = undefined;
    const view = await renderTimePage();
    expect(shownList(view)?.enabled).toBe(false);
    expect(shownInput(view)).not.toHaveProperty("userId");
    expect(callsTo(view.fake, "timeEntry.list")).toEqual([]);
  });

  it("dagbläddringen behåller personen i frågan", async () => {
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Föregående dag" }));
    expect(shownInput(view)).toMatchObject({ userId: "u1", from: periodFrom("2026-11-23") });
  });
});
