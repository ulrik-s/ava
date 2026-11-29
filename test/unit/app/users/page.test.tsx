/**
 * Test för UsersPage (lista).
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import UsersPage from "@/app/users/page";
import { loadFirmaConfig } from "@/lib/client/firma/firma-config";
import { rowOrder, sortColumn } from "../../../helpers/data-table";
import { invalidatedPaths, never } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

/** Listan i cachen; `undefined` = frågan laddar fortfarande. */
let usersData: { users: Array<Record<string, unknown>> } | undefined;
let currentUser: { id: string; role: string } = { id: "admin", role: "ADMIN" };

/** Renderar listan under den nya tRPC-bindningen, med användarna och den inloggade i cachen. */
function renderPage(): SeededTrpcRender {
  return renderWithSeededTrpc(<UsersPage />, { "user.list": never, "user.deactivate": () => ({}) }, (t, qc) => {
    seedDataTable("list.users", undefined, currentUser)(t, qc);
    if (usersData) seedQuery(qc, t.user.list.queryKey(), usersData);
  });
}

/** Indata till `user.deactivate`, i ordning. */
const deactivations = (view: SeededTrpcRender): unknown[] =>
  view.fake.calls.filter((c) => c.path === "user.deactivate").map((c) => c.input);

beforeEach(() => {
  usersData = { users: [] };
  currentUser = { id: "admin", role: "ADMIN" };
});
afterEach(() => { vi.restoreAllMocks(); });

const sampleUser = {
  id: "u1", name: "Anna Karlsson", title: "Advokat", email: "anna@x.se",
  role: "LAWYER", hourlyRates: { ARBETE: 300000 }, mileageRate: 2500,
};

describe("UsersPage", () => {
  it("renderar rubrik + Ny användare-länk", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: /Användare/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /\+ Ny användare/i })).toBeInTheDocument();
  });

  it("listar användare med korrekt roll-label", () => {
    usersData = {
      users: [
        {
          id: "u1",
          name: "Anna Karlsson",
          title: "Advokat",
          email: "anna@x.se",
          role: "LAWYER",
          hourlyRates: { ARBETE: 300000 },
          mileageRate: 250, // öre/km
        },
        {
          id: "u2",
          name: "Sofia Bergström",
          title: "Biträdande jurist",
          email: "sofia@x.se",
          role: "ASSISTANT",
          hourlyRates: {},
          mileageRate: null,
        },
      ],
    };
    renderPage();
    // Eget timarvode visas; saknas det följer juristen byråns (#1206).
    expect(screen.getByText(/^3\s000 kr\/h$/)).toBeInTheDocument();
    expect(screen.getByText("byråns")).toBeInTheDocument();
    expect(screen.getByText("Anna Karlsson")).toBeInTheDocument();
    expect(screen.getByText("Sofia Bergström")).toBeInTheDocument();
    // "Advokat" finns både som roll och titel — matcha minst en
    expect(screen.getAllByText("Advokat").length).toBeGreaterThan(0);
    expect(screen.getByText("Assistent")).toBeInTheDocument();
    // Svenskt decimalkomma (#1309); kr/mil som Skatteverket (#1527) — förr "2,50 kr/km".
    expect(screen.getByText(/^25,00\s?kr\/mil$/)).toBeInTheDocument();
  });
});

describe("UsersPage — behörighet + inaktivera + status", () => {
  it("icke-admin: visar notis + döljer Ny användare-länk + actions", () => {
    currentUser = { id: "u9", role: "LAWYER" };
    usersData = { users: [sampleUser] };
    renderPage();
    expect(screen.getByText(/Endast administratörer/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /\+ Ny användare/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Inaktivera")).not.toBeInTheDocument();
  });

  it("admin: Inaktivera med confirm → deactivate.mutate med id", async () => {
    usersData = { users: [sampleUser] }; // id "u1" ≠ current "admin"
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = renderPage();
    fireEvent.click(screen.getByText("Inaktivera"));
    await waitFor(() => expect(deactivations(view)).toEqual([{ id: "u1" }]));
    confirmSpy.mockRestore();
  });

  it("admin: Inaktivera med avbruten confirm → ingen mutation", () => {
    usersData = { users: [sampleUser] };
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = renderPage();
    fireEvent.click(screen.getByText("Inaktivera"));
    expect(deactivations(view)).toEqual([]);
    confirmSpy.mockRestore();
  });

  it("egen rad får ingen Inaktivera-knapp (kan inte inaktivera sig själv)", () => {
    usersData = { users: [{ ...sampleUser, id: "admin" }] }; // = current user
    renderPage();
    expect(screen.queryByText("Inaktivera")).not.toBeInTheDocument();
  });

  it("laddar-tillstånd visar 'Laddar...'", () => {
    usersData = undefined;
    renderPage();
    expect(screen.getByText("Laddar...")).toBeInTheDocument();
  });
});

describe("UsersPage — Bli denna (#1109)", () => {
  it("demo: admin kan byta principal till en annan användare", () => {
    localStorage.setItem("ava.firma", JSON.stringify({ tier: "demo" }));
    usersData = { users: [sampleUser] };
    renderPage();
    expect(screen.getByText("Bli denna")).toBeInTheDocument();
  });

  it("OIDC: ingen Bli denna — principalen är serverns inloggade användare", () => {
    localStorage.setItem("ava.firma", JSON.stringify({ tier: "self-hosted" }));
    usersData = { users: [sampleUser] };
    renderPage();
    expect(screen.queryByText("Bli denna")).not.toBeInTheDocument();
    expect(screen.getByText("Inaktivera")).toBeInTheDocument();
  });
});

// ── Kolumnerna, Bli denna och inaktiveringens svar (#1904) ──────────────

/** Tre användare där varje kolumn ger en egen ordning. */
const sortableUsers = (): Array<Record<string, unknown>> => [
  { id: "a", name: "Alva", title: "Delägare", email: "c@x.se", role: "LAWYER",
    hourlyRates: { ARBETE: 200000 }, mileageRate: 300 },
  { id: "b", name: "Bertil", title: null, email: "a@x.se", role: "ASSISTANT",
    hourlyRates: {}, mileageRate: null },
  { id: "c", name: "Cecilia", title: "Biträdande jurist", email: "b@x.se", role: "OKÄND",
    hourlyRates: { ARBETE: 100000 }, mileageRate: 250 },
];

describe("UsersPage — kolumnerna sorterar på det som visas (#1904)", () => {
  beforeEach(() => {
    usersData = { users: sortableUsers() };
  });

  const names = ["Alva", "Bertil", "Cecilia"];

  it("Namn, Titel och E-post", () => {
    renderPage();
    sortColumn("Namn", "desc");
    expect(rowOrder(names)).toEqual(["Cecilia", "Bertil", "Alva"]);
    sortColumn("Titel", "asc");
    expect(rowOrder(names)).toEqual(["Bertil", "Cecilia", "Alva"]);
    sortColumn("E-post", "asc");
    expect(rowOrder(names)).toEqual(["Bertil", "Cecilia", "Alva"]);
  });

  it("Roll sorterar på etiketten och okänd roll på koden", () => {
    renderPage();
    sortColumn("Roll", "desc");
    expect(rowOrder(names)).toEqual(["Cecilia", "Bertil", "Alva"]);
    expect(screen.getByText("OKÄND")).toBeInTheDocument();
  });

  it("Timarvode och Milersättning sorterar på beloppet, saknat belopp först", () => {
    renderPage();
    sortColumn("Timarvode", "asc");
    expect(rowOrder(names)).toEqual(["Bertil", "Cecilia", "Alva"]);
    sortColumn("Milersättning", "desc");
    expect(rowOrder(names)).toEqual(["Alva", "Cecilia", "Bertil"]);
  });
});

describe("UsersPage — Bli denna och inaktiveringens svar (#1904)", () => {
  it("Bli denna med confirm byter användare och laddar om startsidan", () => {
    localStorage.setItem("ava.firma", JSON.stringify({ tier: "demo" }));
    usersData = { users: [sampleUser] };
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const replaceSpy = vi.spyOn(window.location, "replace").mockImplementation(() => undefined);
    renderPage();
    fireEvent.click(screen.getByText("Bli denna"));
    expect(confirmSpy).toHaveBeenCalledWith("Logga in som Anna Karlsson?");
    expect(loadFirmaConfig()).toMatchObject({
      principalId: "u1", authorName: "Anna Karlsson", authorEmail: "anna@x.se",
    });
    expect(replaceSpy).toHaveBeenCalledWith("/");
    confirmSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it("Bli denna med avbruten confirm byter inte användare", () => {
    localStorage.setItem("ava.firma", JSON.stringify({ tier: "demo" }));
    usersData = { users: [sampleUser] };
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const replaceSpy = vi.spyOn(window.location, "replace").mockImplementation(() => undefined);
    renderPage();
    fireEvent.click(screen.getByText("Bli denna"));
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(loadFirmaConfig().principalId).toBeUndefined();
    confirmSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it("när användaren inaktiverats laddas listan om", async () => {
    usersData = { users: [sampleUser] };
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = renderPage();
    fireEvent.click(screen.getByText("Inaktivera"));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(["user.list"]));
  });
});
