/**
 * Test för EditUserPage — laddar användare, sparar, tar bort.
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import EditUserClient from "@/app/users/[id]/_edit-client";
import { invalidatedPaths, never } from "../../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../../../helpers/trpc-seeded";

// Vi testar klient-komponenten direkt. Den async server-wrappern (page.tsx)
// går inte att rendera i jsdom ("async Client Component"-fel) och gör bara
// `await params → <EditUserClient id>`.
vi.mock("@/lib/client/demo/use-route-id", () => ({ useRouteId: () => "u1" }));

const routerPush = vi.fn();
/** Användaren i cachen; `undefined` = frågan går till `userReply`. */
let userData: Record<string, unknown> | undefined;
let userReply: () => unknown = never;
let updateReply: () => unknown = () => ({});
let view: SeededTrpcRender | undefined;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

/** Renderar sidan under den nya tRPC-bindningen, med användaren och byråns timpriser i cachen. */
function renderPage(): SeededTrpcRender {
  view = renderWithSeededTrpc(<EditUserClient id="u1" />, {
    "user.getById": () => userReply(),
    "user.update": () => updateReply(),
    "user.delete": () => ({}),
  }, (t, qc) => {
    seedQuery(qc, t.organization.getSettings.queryKey(), { hourlyRates: { ARBETE: 200000, TIDSSPILLAN: 148700 } });
    if (userData) seedQuery(qc, t.user.getById.queryKey({ id: "u1" }), userData);
  });
  return view;
}

/** Indata till en procedur, i ordning. */
function inputs(path: string): Array<Record<string, unknown>> {
  return (view?.fake.calls ?? []).filter((c) => c.path === path).map((c) => c.input as Record<string, unknown>);
}

/** Väntar in det första `user.update`. */
async function firstUpdate(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(inputs("user.update")).toHaveLength(1));
  return inputs("user.update")[0] ?? {};
}

beforeEach(() => {
  vi.clearAllMocks();
  // Lösenordsfälten finns bara utan OIDC (#1109) → dessa tester gäller demon.
  localStorage.setItem("ava.firma", JSON.stringify({ tier: "demo" }));
  userData = {
    id: "u1",
    name: "Anna",
    title: "Advokat",
    email: "anna@x.se",
    role: "LAWYER",
    hourlyRates: { ARBETE: 250000 }, // öre = 2 500 kr/h
    mileageRate: 250, // öre/km = 25 kr/mil
  };
  userReply = never;
  updateReply = () => ({});
  view = undefined;
});
afterEach(() => { vi.restoreAllMocks(); });

describe("EditUserPage", () => {
  it("visar laddartext under fetch", async () => {
    userData = undefined;
    renderPage();
    expect(await screen.findByText(/Laddar/i)).toBeInTheDocument();
  });

  it("visar fel om query misslyckas", async () => {
    userData = undefined;
    userReply = () => { throw new Error("Kunde inte hämta"); };
    renderPage();
    expect(await screen.findByText(/Kunde inte hämta/i)).toBeInTheDocument();
  });

  it("renderar formulär med användardata", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: /Redigera användare/i })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Anna")).toBeInTheDocument();
    expect(screen.getByDisplayValue("anna@x.se")).toBeInTheDocument();
  });

  it("submit anropar updateUser.mutate", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(await firstUpdate()).toMatchObject({
      id: "u1",
      name: "Anna",
      email: "anna@x.se",
      role: "LAWYER",
    });
  });

  it("visar milersättningen i kr/mil och sparar tillbaka i öre/km (#1527)", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    expect(screen.getByLabelText(/Milersättning \(kr\/mil\)/)).toHaveValue("25");
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(await firstUpdate()).toMatchObject({ mileageRate: 250 });
  });

  it("tomt milersättningsfält sparar inget värde", async () => {
    userData = { ...userData, mileageRate: null };
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    expect(screen.getByLabelText(/Milersättning/)).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect((await firstUpdate()).mileageRate).toBeUndefined();
  });

  it("delete-knapp anropar deleteUser efter bekräftelse", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort$/i }));
    await waitFor(() => expect(inputs("user.delete")).toEqual([{ id: "u1" }]));
    confirmSpy.mockRestore();
  });

  it("visar fel om nytt lösenord inte matchar", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    const passwordInputs = document.querySelectorAll('input[type="password"]');
    fireEvent.change(passwordInputs[0]!, { target: { value: "abc" } });
    fireEvent.change(passwordInputs[1]!, { target: { value: "xyz" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(screen.getByText(/matchar inte/i)).toBeInTheDocument();
    expect(inputs("user.update")).toEqual([]);
  });

  it("ändrar roll och timpriser, submittar med nya värden", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    const roleSelect = screen.getByRole<HTMLSelectElement>("combobox");
    expect(roleSelect.value).toBe("LAWYER");
    fireEvent.change(roleSelect, { target: { value: "ADMIN" } });
    const hourlyInput = screen.getByDisplayValue<HTMLInputElement>("2500");
    fireEvent.change(hourlyInput, { target: { value: "3000" } });
    fireEvent.change(screen.getByLabelText(/^Tidsspillan helg\/kväll/), { target: { value: "975" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    const arg = await firstUpdate();
    expect(arg.role).toBe("ADMIN");
    // kr/h lagras i öre, som tidsposterna (#1206: en karta per kategori).
    expect(arg.hourlyRates).toEqual({ ARBETE: 300000, TIDSSPILLAN_OVRIG_TID: 97500 });
  });

  it("tomma timprisfält visar vad som ärvs från byrån (#1206)", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    // Byråns tidsspillan går före juristens eget timarvode …
    expect(screen.getByLabelText<HTMLInputElement>(/^Tidsspillan \(kr/).placeholder).toMatch(/^ärvs: 1\s487\skr\/h$/);
    // … men utan byråpris ärvs juristens timarvode.
    expect(screen.getByLabelText<HTMLInputElement>(/^Timarvode helg\/kväll/).placeholder).toMatch(/^ärvs: 2\s500\skr\/h$/);
  });

  it("inkluderar lösenord i submit när matchande", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    const passwordInputs = document.querySelectorAll('input[type="password"]');
    fireEvent.change(passwordInputs[0]!, { target: { value: "samelpass" } });
    fireEvent.change(passwordInputs[1]!, { target: { value: "samelpass" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect((await firstUpdate()).password).toBe("samelpass");
  });

  it("delete avbryts när confirm ger false", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort$/i }));
    expect(inputs("user.delete")).toEqual([]);
    confirmSpy.mockRestore();
  });

  it("visar updateError när satt", async () => {
    updateReply = () => { throw new Error("Internt fel"); };
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(await screen.findByText(/Internt fel/)).toBeInTheDocument();
  });

  it("sparad användare hämtar om listan och användaren och går till /users", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/users"));
    if (view) expect(invalidatedPaths(view.invalidate)).toEqual(['user.getById {"id":"u1"}', "user.list"]);
  });

  it("borttagen användare hämtar om listan och går till /users", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    await screen.findByRole("heading", { name: /Redigera användare/i });
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort$/i }));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/users"));
    if (view) expect(invalidatedPaths(view.invalidate)).toEqual(["user.list"]);
  });
});
