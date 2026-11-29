/**
 * Test för TimePage — listrendering, nytt-tidsregistreringsflöde, ändra, ta
 * bort och flytta. Kolumnerna, perioden, dagen och tittaren testas i
 * `page-list.test.tsx`. Svaren kommer ur `time-page-fixture.tsx` (#1928).
 */

import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import { callsTo, type FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { expectNotRefreshed, expectRefreshed, hold, page, renderTimePage, resetTimePage } from "./time-page-fixture";

beforeEach(() => {
  resetTimePage();
  // Ett misslyckat sparande loggas (#1170); håll testutskriften ren.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Väntar på att ändringen anropats en gång med fälten. */
async function expectCalled(view: FakeTrpcRender, path: string, fields: Record<string, unknown>): Promise<void> {
  await waitFor(() => expect(callsTo(view.fake, path)).toEqual([expect.objectContaining(fields)]));
}

const openForm = () => fireEvent.click(screen.getByRole("button", { name: /\+ Registrera tid/i }));

describe("TimePage", () => {
  it("renderar Tidregistrering-rubrik och totalsumma", async () => {
    page.timeData.totalMinutes = 90;
    await renderTimePage();
    expect(screen.getByRole("heading", { name: /Tidregistrering/i })).toBeInTheDocument();
    expect(screen.getByText("Totalt: 1,5 h")).toBeInTheDocument();
  });

  it("listar tidsposter", async () => {
    page.timeData = {
      entries: [
        {
          id: "t1",
          date: new Date("2026-04-15"),
          minutes: 60,
          description: "Möte med klient",
          billable: true,
          user: { id: "u1", name: "Anna" },
          matter: { id: "m1", matterNumber: "2026-0001", title: "X" },
        },
      ],
      total: 1,
      pages: 1,
      totalMinutes: 60,
    };
    await renderTimePage();
    expect(screen.getByText("Möte med klient")).toBeInTheDocument();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    // Lång beskrivning bryter rad i stället för att rinna in i grannkolumnen (#1197).
    expect(screen.getByText("Möte med klient").closest("td")).toHaveClass("whitespace-normal");
  });

  it("öppnar Ny-form vid klick", async () => {
    await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny tidregistrering|\+ Ny|\+ Registrera/i }));
    expect(screen.getByRole("button", { name: /Spara|Skapa/i })).toBeInTheDocument();
  });

  it("submittar formulär med vald matter, beskrivning, minuter", async () => {
    page.matters = [{ id: "m1", matterNumber: "2026-0001", title: "Test" }];
    const view = await renderTimePage();
    openForm();
    // MatterCombobox är en sökbar <input>+<datalist> — välj via exakt etikett
    // ("<nr> — <titel>") → komponenten anropar onChange(matterId).
    const matterInput = screen.getByRole<HTMLInputElement>("combobox");
    fireEvent.change(matterInput, { target: { value: "2026-0001 — Test" } });
    const desc = screen.getByLabelText<HTMLInputElement>(/Beskrivning/i);
    fireEvent.change(desc, { target: { value: "Klientmöte" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    await expectCalled(view, "timeEntry.create", { matterId: "m1", description: "Klientmöte", billable: true });
  });

  it("togglar debiterbar-checkbox", async () => {
    await renderTimePage();
    openForm();
    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: "Debiterbar" });
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
  });

  it("ändrar tiden i timmar via text-input (utan spinner, #798, #1545)", async () => {
    await renderTimePage();
    openForm();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    const numberInput = screen.getByLabelText<HTMLInputElement>(/Tid \(h\)/);
    fireEvent.change(numberInput, { target: { value: "2,5" } });
    expect(numberInput.value).toBe("2,5");
  });

  it("registrerar 1,5 timmar som 90 minuter; 1,33 ger fel och sparas inte (#1545)", async () => {
    const view = await renderTimePage();
    openForm();
    const hours = screen.getByLabelText<HTMLInputElement>(/Tid \(h\)/);
    fireEvent.change(hours, { target: { value: "1,33" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Ändra värdet");
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(callsTo(view.fake, "timeEntry.create")).toEqual([]);
    fireEvent.change(hours, { target: { value: "1,5" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    await expectCalled(view, "timeEntry.create", { minutes: 90 });
  });

  it("Avbryt stänger formuläret", async () => {
    await renderTimePage();
    openForm();
    expect(screen.getByRole("button", { name: /^Spara$/i })).toBeInTheDocument();
    // toggle får nu texten "Avbryt"
    fireEvent.click(screen.getByRole("button", { name: /^Avbryt$/i }));
    expect(screen.queryByRole("button", { name: /^Spara$/i })).not.toBeInTheDocument();
  });

  it("paginering: Nästa ökar sidnumret", async () => {
    page.timeData = { entries: [], total: 100, pages: 3, totalMinutes: 0 };
    await renderTimePage();
    expect(screen.getByText(/Sida 1 av 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    expect(await screen.findByText(/Sida 2 av 3/)).toBeInTheDocument();
  });
});

const ENTRY = {
  id: "t1", date: "2026-09-20", minutes: 45, description: "Genomgång av avtal",
  billable: true, kind: "ARBETE", matterId: "m1",
  matter: { id: "m1", matterNumber: "UA2026-0001", title: "Avtalstvist" },
  user: { name: "Cecilia" },
};
const TWO_MATTERS = [
  { id: "m1", matterNumber: "UA2026-0001", title: "Avtalstvist" },
  { id: "m2", matterNumber: "UA2026-0002", title: "Hyrestvist" },
];
const withRows = (...entries: Array<Record<string, unknown>>) => {
  page.timeData = { entries, total: entries.length, pages: 1, totalMinutes: 45 };
};
const editDialog = () => screen.getByRole("dialog", { name: /Ändra tidregistrering/ });
const queryEditDialog = () => screen.queryByRole("dialog", { name: /Ändra tidregistrering/ });

describe("TimePage — ändra och ta bort", () => {
  it("Ändra öppnar formuläret förifyllt; Spara skickar update med postens id", async () => {
    withRows(ENTRY);
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    const description = within(editDialog()).getByDisplayValue("Genomgång av avtal");
    fireEvent.change(description, { target: { value: "Genomgång av avtal + mejl" } });
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await expectCalled(view, "timeEntry.update", {
      id: "t1", description: "Genomgång av avtal + mejl", minutes: 45, date: "2026-09-20",
    });
  });

  it("Ta bort frågar först och tar bort vid ja", async () => {
    withRows(ENTRY);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.delete")).toEqual([{ id: "t1" }]));
  });

  it("Ta bort gör inget om man ångrar sig", async () => {
    withRows(ENTRY);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    expect(callsTo(view.fake, "timeEntry.delete")).toEqual([]);
  });

  it("en fryst post (slutfaktura/kostnadsräkning) visas som Låst utan knappar", async () => {
    withRows({ ...ENTRY, frozenAt: "2026-09-21" });
    await renderTimePage();
    expect(screen.getByText("Låst")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ändra" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ta bort" })).not.toBeInTheDocument();
  });

  it("en post med bara faktura (invoiceId) visas som Låst utan knappar, med serverns lydelse (#1863)", async () => {
    withRows({ ...ENTRY, invoiceId: "inv-1" });
    await renderTimePage();
    expect(screen.getByText("Låst")).toHaveAttribute(
      "title", "Ingår i en faktura eller kostnadsräkning och kan inte ändras eller tas bort.",
    );
    expect(screen.queryByRole("button", { name: "Ändra" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ta bort" })).not.toBeInTheDocument();
  });

  it("visar serverns fel (t.ex. låst post) för användaren", async () => {
    page.errors["timeEntry.update"] = "Tidposten ingår i en slutfaktura eller kostnadsräkning och kan inte ändras eller tas bort.";
    withRows(ENTRY);
    await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/slutfaktura/));
  });
});

describe("TimePage — flytta posten till ett annat ärende (#2042)", () => {
  beforeEach(() => {
    withRows(ENTRY);
    page.matters = TWO_MATTERS;
  });

  async function openEdit(): Promise<FakeTrpcRender> {
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    return view;
  }

  it("fältet Ärende är förvalt postens ärende; samma ärende ger bara update", async () => {
    const view = await openEdit();
    expect(within(editDialog()).getByLabelText("Ärende")).toHaveValue("UA2026-0001 — Avtalstvist");
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(queryEditDialog()).not.toBeInTheDocument());
    expect(callsTo(view.fake, "timeEntry.update")).toHaveLength(1);
    expect(callsTo(view.fake, "timeEntry.moveToMatter")).toEqual([]);
    expect(invalidatedPaths(view.invalidate)).toContain("timeEntry.list");
  });

  it("ett annat ärende: update och sedan moveToMatter med postens id", async () => {
    const view = await openEdit();
    fireEvent.change(within(editDialog()).getByLabelText("Ärende"), { target: { value: "UA2026-0002 — Hyrestvist" } });
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.moveToMatter")).toEqual([{ ids: ["t1"], matterId: "m2" }]));
    expect(callsTo(view.fake, "timeEntry.update")).toHaveLength(1);
    await waitFor(() => expect(queryEditDialog()).not.toBeInTheDocument());
  });

  it("ett fel i flytten visas för användaren", async () => {
    page.errors["timeEntry.moveToMatter"] = "Tidposten ingår i en faktura eller kostnadsräkning och kan inte ändras eller tas bort.";
    await openEdit();
    fireEvent.change(within(editDialog()).getByLabelText("Ärende"), { target: { value: "UA2026-0002 — Hyrestvist" } });
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/kostnadsräkning/));
  });
});

describe("TimePage — markera flera poster och flytta dem (#2043)", () => {
  const entries = [
    { id: "t1", date: "2026-09-20", minutes: 45, description: "Genomgång av avtal", billable: true,
      matterId: "m1", matter: { id: "m1", matterNumber: "UA2026-0001", title: "Avtalstvist" } },
    { id: "t2", date: "2026-09-21", minutes: 30, description: "Telefonsamtal", billable: true,
      matterId: "m1", matter: { id: "m1", matterNumber: "UA2026-0001", title: "Avtalstvist" } },
    { id: "t3", date: "2026-09-22", minutes: 60, description: "Fakturerat möte", billable: true, invoiceId: "inv1",
      matterId: "m1", matter: { id: "m1", matterNumber: "UA2026-0001", title: "Avtalstvist" } },
  ];
  const rowBox = (text: string) => within(screen.getByText(text).closest("tr") as HTMLElement);
  const moveDialog = () => screen.queryByRole("dialog", { name: "Flytta till ärende" });

  beforeEach(() => {
    page.timeData = { entries, total: 3, pages: 1, totalMinutes: 135 };
    page.matters = TWO_MATTERS;
  });

  it("en låst post går inte att markera, och knappen syns först när något är markerat", async () => {
    await renderTimePage();
    expect(rowBox("Fakturerat möte").queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Flytta till ärende/ })).toBeNull();
    fireEvent.click(rowBox("Genomgång av avtal").getByRole("checkbox", { name: "Markera rad" }));
    expect(screen.getByRole("button", { name: "Flytta till ärende… (1)" })).toBeInTheDocument();
  });

  it("Flytta anropar moveToMatter med de markerade, laddar om listan och tömmer markeringen", async () => {
    const release = hold("timeEntry.moveToMatter");
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Markera alla" }));
    fireEvent.click(screen.getByRole("button", { name: "Flytta till ärende… (2)" }));
    const dialog = moveDialog() as HTMLElement;
    fireEvent.change(within(dialog).getByLabelText("2 tidsposter flyttas till:"), { target: { value: "UA2026-0002 — Hyrestvist" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Flytta" }));
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.moveToMatter")).toEqual([{ ids: ["t1", "t2"], matterId: "m2" }]));
    expectNotRefreshed(view);
    release();
    await waitFor(() => expectRefreshed(view));
    expect(moveDialog()).toBeNull();
    expect(screen.queryByRole("button", { name: /Flytta till ärende/ })).toBeNull();
  });

  it("Avbryt stänger dialogen och behåller markeringen", async () => {
    const view = await renderTimePage();
    fireEvent.click(rowBox("Telefonsamtal").getByRole("checkbox", { name: "Markera rad" }));
    fireEvent.click(screen.getByRole("button", { name: "Flytta till ärende… (1)" }));
    fireEvent.click(within(moveDialog() as HTMLElement).getByRole("button", { name: "Avbryt" }));
    expect(moveDialog()).toBeNull();
    expect(screen.getByRole("button", { name: "Flytta till ärende… (1)" })).toBeInTheDocument();
    expect(callsTo(view.fake, "timeEntry.moveToMatter")).toEqual([]);
  });
});

describe("TimePage — registreringens och ändringens svar (#1904)", () => {
  it("datumet i formuläret skickas med", async () => {
    const view = await renderTimePage();
    openForm();
    fireEvent.change(screen.getByLabelText(/Datum \*/), { target: { value: "2026-05-04" } });
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(/Beskrivning/i), { target: { value: "Möte" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    await expectCalled(view, "timeEntry.create", { date: "2026-05-04" });
  });

  it("när tiden registrerats stängs formuläret, fälten töms och listan och förslagen laddas om", async () => {
    const release = hold("timeEntry.create");
    const view = await renderTimePage();
    openForm();
    fireEvent.change(screen.getByLabelText<HTMLInputElement>(/Beskrivning/i), { target: { value: "Möte" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    await expectCalled(view, "timeEntry.create", { description: "Möte" });
    expectNotRefreshed(view);
    release();
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Spara$/i })).toBeNull());
    expectRefreshed(view);
    openForm();
    expect(screen.getByLabelText<HTMLInputElement>(/Beskrivning/i).value).toBe("");
  });

  it("när ändringen sparats stängs dialogen och listan och förslagen laddas om", async () => {
    withRows(ENTRY);
    const release = hold("timeEntry.update");
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Spara" }));
    await expectCalled(view, "timeEntry.update", { id: "t1" });
    // Ändringen skickar onSuccess med anropet (#2042), inte med hooken.
    expectNotRefreshed(view);
    release();
    await waitFor(() => expectRefreshed(view));
    expect(queryEditDialog()).toBeNull();
  });

  it("Avbryt i dialogen stänger den utan att spara", async () => {
    withRows(ENTRY);
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(editDialog()).getByRole("button", { name: "Avbryt" }));
    expect(queryEditDialog()).toBeNull();
    expect(callsTo(view.fake, "timeEntry.update")).toEqual([]);
  });

  it("när posten tagits bort laddas listan och förslagen om", async () => {
    withRows(ENTRY);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const release = hold("timeEntry.delete");
    const view = await renderTimePage();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    await waitFor(() => expect(callsTo(view.fake, "timeEntry.delete")).toHaveLength(1));
    expectNotRefreshed(view);
    release();
    await waitFor(() => expectRefreshed(view));
  });
});
