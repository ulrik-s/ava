/**
 * Test för ContactDetailPage — visning, redigering, kontaktpersoner, ärenden.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import ContactDetailPage from "@/app/contacts/[id]/_client";
import { fakeTrpcWrapper, invalidatedPaths, never, type FakeTrpcLink, type InvalidateSpy } from "../../../../helpers/trpc-fake";

const routerPush = vi.fn();
/** Svaret från `contacts.getById`: en kontakt, eller ett fel / ett svar som aldrig kommer. */
let getContact: () => unknown;

// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode; fill?: boolean }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id} data-fill={String(p.fill)}>{p.render()}</div>)}</>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  // useRouteId() läser usePathname; null → faller tillbaka till prop-id:t.
  usePathname: () => null,
  // useRouteId() läser även useSearchParams; tom → faller tillbaka till prop-id:t.
  useSearchParams: () => new URLSearchParams(),
}));

/** Anropsloggen och spionen på invalideringar för den senaste renderingen. */
let fake: FakeTrpcLink;
let invalidate: InvalidateSpy;

function renderPage() {
  const w = fakeTrpcWrapper({
    "contacts.getById": () => getContact(),
    "contacts.update": () => ({ id: "c1" }),
    "contacts.delete": () => ({ id: "c1" }),
    "contacts.addChild": () => ({ id: "child-ny" }),
  });
  fake = w.fake;
  invalidate = vi.spyOn(w.queryClient, "invalidateQueries");
  return render(
    <Suspense fallback={<div>loading-suspense</div>}>
      <ContactDetailPage id="c1" />
    </Suspense>,
    { wrapper: w.wrapper },
  );
}

/** Indata till den första ändringen på `path`, när den har gått iväg. */
async function mutationInput(path: string): Promise<Record<string, unknown>> {
  await waitFor(() => expect(fake.calls.some((c) => c.path === path)).toBe(true));
  return fake.calls.find((c) => c.path === path)?.input as Record<string, unknown>;
}

const personContact = {
  id: "c1",
  name: "Anna Andersson",
  contactType: "PERSON",
  personalNumber: "19850225-6655",
  orgNumber: null,
  email: "anna@x.se",
  phone: "070-1",
  address: "Storgatan 1",
  notes: "VIP",
  parent: null,
  children: [],
  matterLinks: [],
};

const orgContact = {
  id: "c2",
  name: "Acme AB",
  contactType: "FORETAG",
  personalNumber: null,
  orgNumber: "556677-8899",
  email: null,
  phone: null,
  address: null,
  notes: null,
  parent: null,
  children: [
    { id: "child1", name: "Bo Boman", email: "bo@acme.se", phone: "08-2", notes: "VD" },
  ],
  matterLinks: [
    {
      id: "ml1",
      role: "KLIENT",
      matter: { id: "m1", matterNumber: "2026-001", title: "Tvist", status: "ACTIVE" },
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  getContact = () => personContact;
});

describe("ContactDetailPage", () => {
  it("visar laddartext", async () => {
    getContact = never;
    renderPage();
    expect(await screen.findByText(/Laddar/i)).toBeInTheDocument();
  });

  it("visar fel om query misslyckas", async () => {
    getContact = () => { throw new Error("Nope"); };
    renderPage();
    expect(await screen.findByText(/Nope/i)).toBeInTheDocument();
  });

  it("renderar persondetaljer", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Anna Andersson" })).toBeInTheDocument();
    expect(screen.getByText("anna@x.se")).toBeInTheDocument();
    expect(screen.getByText("VIP")).toBeInTheDocument();
    expect(screen.getByText(/Inte kopplad till några ärenden/i)).toBeInTheDocument();
  });

  it("öppnar redigeringsformulär", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    expect(screen.getByDisplayValue("Anna Andersson")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Spara$/i })).toBeInTheDocument();
  });

  it("submit i editform anropar update, läser om kontakten och lämnar redigeringen", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect(await mutationInput("contacts.update")).toMatchObject({ id: "c1", name: "Anna Andersson" });
    expect(fake.calls.filter((c) => c.path === "contacts.update")).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Spara$/i })).not.toBeInTheDocument());
    expect(invalidatedPaths(invalidate)).toEqual(['contacts.getById {"id":"c1"}']);
  });

  it("delete-knapp kallar delete efter confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort$/i }));
    expect(confirmSpy).toHaveBeenCalledWith("Är du säker på att du vill ta bort denna part? Parten tas bort från alla ärenden.");
    expect(await mutationInput("contacts.delete")).toEqual({ id: "c1" });
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/contacts"));
    expect(invalidatedPaths(invalidate)).toEqual(["contacts.list"]);
    confirmSpy.mockRestore();
  });

  it("visar kontaktpersoner och ärenden för organisation", async () => {
    getContact = () => orgContact;
    renderPage();
    expect(await screen.findByRole("heading", { name: "Acme AB" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Kontaktpersoner/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Tillbaka till parter" })).toHaveAttribute("href", "/contacts");
    expect(screen.getByText("Bo Boman")).toBeInTheDocument();
    expect(screen.getByText(/2026-001/)).toBeInTheDocument();
    expect(screen.getByText(/Tvist/)).toBeInTheDocument();
  });

  it("Kontaktpersoner och Ärenden går ut till rutans kant, Uppgifter får rutans luft (fill, #1846)", async () => {
    getContact = () => orgContact;
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "Acme AB" });
    const fills = [...container.querySelectorAll("[data-panel]")].map((el) => [el.getAttribute("data-panel"), el.getAttribute("data-fill")]);
    expect(fills).toEqual([["details", "undefined"], ["people", "true"], ["matters", "true"]]);
  });

  it("öppnar formulär för att lägga till kontaktperson", async () => {
    getContact = () => orgContact;
    renderPage();
    await screen.findByRole("heading", { name: "Acme AB" });
    fireEvent.click(screen.getByRole("button", { name: /Lägg till/i }));
    fireEvent.change(screen.getByPlaceholderText(/Namn \*/), { target: { value: "Cecilia" } });
    fireEvent.click(screen.getByRole("button", { name: /^Lägg till$/i }));
    expect(await mutationInput("contacts.addChild")).toMatchObject({ parentId: "c1", name: "Cecilia" });
    expect(fake.calls.filter((c) => c.path === "contacts.addChild")).toHaveLength(1);
    await waitFor(() => expect(screen.queryByPlaceholderText(/Namn \*/)).not.toBeInTheDocument());
    expect(invalidatedPaths(invalidate)).toEqual(['contacts.getById {"id":"c1"}']);
  });

  it("Avbryt vid redigering återgår till visningsläget", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    expect(screen.getByDisplayValue("Anna Andersson")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Avbryt/i }));
    expect(screen.queryByDisplayValue("Anna Andersson")).not.toBeInTheDocument();
  });

  it("ändrar e-post i edit-formulär och submittar", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    const emailInput = screen.getByDisplayValue("anna@x.se");
    fireEvent.change(emailInput, { target: { value: "ny@x.se" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    expect((await mutationInput("contacts.update")).email).toBe("ny@x.se");
  });

  it("delete avbryts när confirm returnerar false", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort$/i }));
    expect(fake.calls.some((c) => c.path === "contacts.delete")).toBe(false);
    confirmSpy.mockRestore();
  });

  it("renderar antal ärenden-badge för organisation", async () => {
    getContact = () => orgContact;
    renderPage();
    await screen.findByRole("heading", { name: "Acme AB" });
    expect(screen.getByText(/1 ärenden/)).toBeInTheDocument();
  });

  it("Avbryt i kontaktperson-formuläret stänger den", async () => {
    getContact = () => orgContact;
    renderPage();
    await screen.findByRole("heading", { name: "Acme AB" });
    const toggle = screen.getByRole("button", { name: /Lägg till/i });
    fireEvent.click(toggle);
    expect(screen.getByPlaceholderText(/Namn/)).toBeInTheDocument();
    // Toggle nu Avbryt
    fireEvent.click(screen.getByRole("button", { name: /^Avbryt$/i }));
    expect(screen.queryByPlaceholderText(/Namn \*/)).not.toBeInTheDocument();
  });

  it("uppdaterar alla edit-fält och submittar", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    fireEvent.change(screen.getByLabelText(/^Namn \*$/), { target: { value: "Annika" } });
    fireEvent.change(screen.getByLabelText(/^Typ$/), { target: { value: "PERSON" } });
    fireEvent.change(screen.getByLabelText(/Personnummer/), { target: { value: "19900101-1111" } });
    // En person utan organisationsnummer får inget sådant fält (#1925).
    expect(screen.queryByLabelText(/Organisationsnummer/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Telefon/), { target: { value: "070-9" } });
    fireEvent.change(screen.getByLabelText(/^Adress$/), { target: { value: "Lillgatan" } });
    fireEvent.change(screen.getByLabelText(/Anteckningar/), { target: { value: "ny" } });
    fireEvent.click(screen.getByRole("button", { name: /^Spara$/i }));
    const arg = await mutationInput("contacts.update");
    expect(arg.name).toBe("Annika");
    expect(arg.phone).toBe("070-9");
    expect(arg.address).toBe("Lillgatan");
    expect(arg.notes).toBe("ny");
  });

  it("uppdaterar fälten för kontaktperson-formuläret", async () => {
    getContact = () => orgContact;
    renderPage();
    await screen.findByRole("heading", { name: "Acme AB" });
    fireEvent.click(screen.getByRole("button", { name: /Lägg till/i }));
    fireEvent.change(screen.getByPlaceholderText(/Namn \*/), { target: { value: "C" } });
    fireEvent.change(screen.getByPlaceholderText(/E-post/), { target: { value: "c@x.se" } });
    fireEvent.change(screen.getByPlaceholderText(/Telefon/), { target: { value: "07" } });
    fireEvent.change(screen.getByPlaceholderText(/Roll\/anteckning/), { target: { value: "VD" } });
    fireEvent.click(screen.getByRole("button", { name: /^Lägg till$/i }));
    expect(await mutationInput("contacts.addChild")).toMatchObject({
      parentId: "c1", name: "C", email: "c@x.se", phone: "07", notes: "VD",
    });
  });

  it("renderar parent-länk när kontakten har en parent", async () => {
    getContact = () => ({ ...personContact, parent: { id: "p1", name: "Parent Org" } });
    renderPage();
    await screen.findByRole("heading", { name: "Anna Andersson" });
    expect(screen.getByRole("link", { name: /Parent Org/ })).toBeInTheDocument();
  });
});
