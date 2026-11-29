/**
 * Test för NewUserPage — formulär för att skapa användare.
 */

import { screen, fireEvent, within, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import NewUserPage from "@/app/users/new/page";
import { USER_ROLE_LABELS } from "@/lib/shared/schemas/enums";
import { invalidatedPaths, never } from "../../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../../../helpers/trpc-seeded";

const routerPush = vi.fn();
/** Svaret på `user.create` (kastar = serverns fel). */
let createReply: (input: unknown) => unknown = () => ({ id: "ny" });
let view: SeededTrpcRender | undefined;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

/** Renderar sidan under den nya tRPC-bindningen; byrån har inga egna timpriser. */
function render(ui: React.ReactElement): SeededTrpcRender {
  view = renderWithSeededTrpc(ui, { "user.create": (input) => createReply(input) }, (t, qc) => {
    seedQuery(qc, t.organization.getSettings.queryKey(), {});
  });
  return view;
}

/** Indata till `user.create`, i ordning. */
function creates(): Array<Record<string, unknown>> {
  return (view?.fake.calls ?? []).filter((c) => c.path === "user.create").map((c) => c.input as Record<string, unknown>);
}

/** Väntar in det första `user.create`. */
async function firstCreate(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(creates()).toHaveLength(1));
  return creates()[0] ?? {};
}

/** Fyller i namn, e-post och (i demon) lösenorden, och skickar formuläret. */
function submitValid(container: HTMLElement): void {
  fireEvent.change(container.querySelectorAll("input")[0]!, { target: { value: "Anna" } });
  fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: "anna@x.se" } });
  const passwordInputs = container.querySelectorAll('input[type="password"]');
  fireEvent.change(passwordInputs[0]!, { target: { value: "secret" } });
  fireEvent.change(passwordInputs[1]!, { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: /Skapa användare/i }));
}

beforeEach(() => {
  vi.clearAllMocks();
  // Lösenordsfälten finns bara utan OIDC (#1109) → dessa tester gäller demon.
  localStorage.setItem("ava.firma", JSON.stringify({ tier: "demo" }));
  createReply = () => ({ id: "ny" });
  view = undefined;
});
afterEach(() => { vi.restoreAllMocks(); });

describe("NewUserPage", () => {
  it("renderar rubrik och formulär", () => {
    render(<NewUserPage />);
    expect(screen.getByRole("heading", { name: /Ny användare/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Skapa användare/i })).toBeInTheDocument();
  });

  it("visar fel om lösenorden inte matchar", () => {
    const { container } = render(<NewUserPage />);
    const inputs = container.querySelectorAll("input");
    // name, title, email, hourlyRate, mileageRate, password, confirm
    fireEvent.change(inputs[0]!, { target: { value: "Anna" } });
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: "anna@x.se" } });
    const passwordInputs = container.querySelectorAll('input[type="password"]');
    fireEvent.change(passwordInputs[0]!, { target: { value: "abc123" } });
    fireEvent.change(passwordInputs[1]!, { target: { value: "different" } });
    fireEvent.click(screen.getByRole("button", { name: /Skapa användare/i }));
    expect(screen.getByText(/matchar inte/i)).toBeInTheDocument();
    expect(creates()).toEqual([]);
  });

  it("anropar create-mutation med formdata vid submit", async () => {
    const { container } = render(<NewUserPage />);
    submitValid(container);
    expect(await firstCreate()).toMatchObject({
      name: "Anna",
      email: "anna@x.se",
      role: "LAWYER",
      password: "secret",
      hourlyRates: {}, // inga egna priser → ärver byråns
    });
  });

  it("visar 'Sparar...' när mutation pending", async () => {
    createReply = never;
    const { container } = render(<NewUserPage />);
    submitValid(container);
    expect(await screen.findByRole("button", { name: /Sparar/i })).toBeDisabled();
  });

  it("visar felmeddelande från servern", async () => {
    createReply = () => { throw new Error("E-post finns redan"); };
    const { container } = render(<NewUserPage />);
    submitValid(container);
    expect(await screen.findByText("E-post finns redan")).toBeInTheDocument();
  });

  it("en skapad användare hämtar om listan och går till /users", async () => {
    const { container } = render(<NewUserPage />);
    submitValid(container);
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/users"));
    if (view) expect(invalidatedPaths(view.invalidate)).toEqual(["user.list"]);
  });

  it("rollvalet listar exakt rollerna i USER_ROLE_LABELS, i samma ordning (#1990)", () => {
    render(<NewUserPage />);
    const options = within(screen.getByRole("combobox")).getAllByRole("option");
    expect(options.map((o) => [o.getAttribute("value"), o.textContent])).toEqual(Object.entries(USER_ROLE_LABELS));
    expect(options.map((o) => o.textContent)).toEqual(["Admin", "Advokat", "Assistent"]);
  });

  it("byter roll till ADMIN och submittar", async () => {
    const { container } = render(<NewUserPage />);
    fireEvent.change(container.querySelectorAll("input")[0]!, { target: { value: "B" } });
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: "b@x.se" } });
    const role = screen.getByRole("combobox");
    fireEvent.change(role, { target: { value: "ADMIN" } });
    const passwords = container.querySelectorAll('input[type="password"]');
    fireEvent.change(passwords[0]!, { target: { value: "pp" } });
    fireEvent.change(passwords[1]!, { target: { value: "pp" } });
    fireEvent.click(screen.getByRole("button", { name: /Skapa användare/i }));
    expect((await firstCreate()).role).toBe("ADMIN");
  });

  it("ändrar timpriser och milersättning", async () => {
    const { container } = render(<NewUserPage />);
    fireEvent.change(screen.getByLabelText(/^Timarvode \(kr/), { target: { value: "3500" } });
    fireEvent.change(screen.getByLabelText(/^Tidsspillan \(kr/), { target: { value: "1487" } });
    fireEvent.change(screen.getByLabelText(/Milersättning/), { target: { value: "25" } });
    fireEvent.change(container.querySelectorAll("input")[0]!, { target: { value: "X" } });
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: "x@x.se" } });
    const passwords = container.querySelectorAll('input[type="password"]');
    fireEvent.change(passwords[0]!, { target: { value: "pp" } });
    fireEvent.change(passwords[1]!, { target: { value: "pp" } });
    fireEvent.click(screen.getByRole("button", { name: /Skapa användare/i }));
    const arg = await firstCreate();
    // kr/h lagras i öre, som tidsposterna — en karta per kategori (#1206).
    expect(arg.hourlyRates).toEqual({ ARBETE: 350000, TIDSSPILLAN: 148700 });
    // Inmatat i kr/mil, lagras i öre/km (#1527): 25 kr/mil = 250 öre/km.
    expect(arg.mileageRate).toBe(250);
  });
});

describe("NewUserPage — OIDC (#1109)", () => {
  beforeEach(() => {
    localStorage.setItem("ava.firma", JSON.stringify({ tier: "self-hosted" }));
  });

  it("visar inga lösenordsfält — inloggning sker hos IdP:n", () => {
    const { container } = render(<NewUserPage />);
    expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);
  });

  it("skapar användare med bara namn + e-post, utan lösenord", async () => {
    const { container } = render(<NewUserPage />);
    fireEvent.change(container.querySelectorAll("input")[0]!, { target: { value: "Cecilia" } });
    fireEvent.change(container.querySelector('input[type="email"]')!, { target: { value: "cecilia@byra.se" } });
    fireEvent.click(screen.getByRole("button", { name: /Skapa användare/i }));
    const arg = await firstCreate();
    expect(creates()).toHaveLength(1);
    expect(arg).toMatchObject({ name: "Cecilia", email: "cecilia@byra.se" });
    expect(arg.password).toBeUndefined();
  });
});
