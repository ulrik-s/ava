/**
 * Test för ContactsPage — listrendering, filter, +Ny kontakt-form.
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import ContactsPage from "@/app/contacts/page";
import { rowOrder, sortColumn } from "../../../helpers/data-table";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery } from "../../../helpers/trpc-seeded";

interface ContactsData { contacts: Array<Record<string, unknown>>; total: number; pages: number }
/** Svaret från `contacts.list`, för varje sida och filter. */
let contactsData: ContactsData;
const searchParamsGet = vi.fn((_: string): string | null => null);

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: searchParamsGet }),
}));

/** Renderar sidan med första sidans lista och `DataTable`s frågor i cachen. */
function renderPage() {
  return renderWithSeededTrpc(
    <ContactsPage />,
    { "contacts.list": () => contactsData, "contacts.create": () => ({ id: "c-ny" }) },
    (t, qc) => {
      seedDataTable("list.contacts", undefined, { id: "u1", role: "LAWYER" })(t, qc);
      seedQuery(qc, t.contacts.list.queryKey({ search: "", contactType: undefined, page: 1, pageSize: 20 }), contactsData);
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  contactsData = { contacts: [], total: 0, pages: 0 };
  searchParamsGet.mockReturnValue(null);
});

describe("ContactsPage", () => {
  it("renderar Parter-rubrik och +Ny part-knapp", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Parter" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Ny part" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Sök parter...")).toBeInTheDocument();
  });

  it("tom lista visar 'Inga parter.'", () => {
    renderPage();
    expect(screen.getByText("Inga parter.")).toBeInTheDocument();
  });

  it("renderar kontakt i listan", () => {
    contactsData = {
      contacts: [
        {
          id: "c1",
          name: "Anna Andersson",
          contactType: "PERSON",
          personalNumber: "19850225-6655",
          orgNumber: null,
          email: "anna@x.se",
          phone: "070-123",
          _count: { matterLinks: 2, children: 0 },
        },
      ],
      total: 1,
      pages: 1,
    };
    renderPage();
    expect(screen.getByText("Anna Andersson")).toBeInTheDocument();
  });

  it("öppnar formulär vid +Ny part", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    // Form-submit-knappen "Skapa kontakt" syns nu
    expect(screen.getByRole("button", { name: /Skapa kontakt|Spara/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ny part" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Spara part" })).toBeInTheDocument();
  });

  it("öppnar form direkt med ?new=1 query-parameter", () => {
    searchParamsGet.mockImplementation((k: string) => (k === "new" ? "1" : null));
    renderPage();
    expect(screen.getByRole("button", { name: /Skapa kontakt|Spara/i })).toBeInTheDocument();
  });

  it("submittar nytt kontakt-formulär med namn", async () => {
    const { fake } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    fireEvent.change(screen.getByLabelText("Namn *"), { target: { value: "Cecilia C" } });
    fireEvent.click(screen.getByRole("button", { name: /Spara part/i }));
    await waitFor(() => expect(fake.calls.some((c) => c.path === "contacts.create")).toBe(true));
    expect(fake.calls.find((c) => c.path === "contacts.create")?.input).toMatchObject({ name: "Cecilia C" });
  });

  it("byter mellan PERSON och COMPANY visar olika nummer-fält", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    expect(screen.getByPlaceholderText(/YYYYMMDD/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Typ"), { target: { value: "COMPANY" } });
    expect(screen.queryByPlaceholderText(/YYYYMMDD/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/XXXXXX-XXXX/)).toBeInTheDocument();
  });

  it("Avbryt-knappen i form stänger den", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    expect(screen.getByRole("button", { name: /Spara part/i })).toBeInTheDocument();
    // Det finns två "Avbryt" — top-headerns toggle och form Avbryt
    const cancelButtons = screen.getAllByRole("button", { name: /Avbryt/i });
    fireEvent.click(cancelButtons[cancelButtons.length - 1]!);
    expect(screen.queryByRole("button", { name: /Spara part/i })).not.toBeInTheDocument();
  });

  it("uppdaterar sökfältet och resettar page", () => {
    contactsData = {
      contacts: [],
      total: 0,
      pages: 0,
    };
    renderPage();
    const search = screen.getByPlaceholderText<HTMLInputElement>(/Sök parter/i);
    fireEvent.change(search, { target: { value: "Anna" } });
    expect(search.value).toBe("Anna");
  });

  it("ändrar typ-filtret", () => {
    renderPage();
    const filters = screen.getAllByRole("combobox");
    const typeFilter = filters[filters.length - 1] as HTMLSelectElement;
    fireEvent.change(typeFilter, { target: { value: "COMPANY" } });
    expect(typeFilter.value).toBe("COMPANY");
  });

  it("visar paginering när pages > 1", () => {
    contactsData = {
      contacts: [],
      total: 50,
      pages: 3,
    };
    renderPage();
    expect(screen.getByText(/Sida 1 av 3/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Nästa/i })).toBeInTheDocument();
  });

  it("paginering: Nästa ökar sidan", async () => {
    contactsData = { contacts: [], total: 50, pages: 3 };
    const { fake } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Nästa/i }));
    expect(await screen.findByText(/Sida 2 av 3/)).toBeInTheDocument();
    expect(fake.calls.find((c) => c.path === "contacts.list")?.input).toMatchObject({ page: 2, pageSize: 20 });
  });

  it("paginering: Föregående är disabled på sida 1", () => {
    contactsData = { contacts: [], total: 50, pages: 3 };
    renderPage();
    const prev = screen.getByRole<HTMLButtonElement>("button", { name: /Föregående/i });
    expect(prev.disabled).toBe(true);
  });

  it("uppdaterar alla formulärfält i ny kontakt-form", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    const nameInput = screen.getByLabelText<HTMLInputElement>(/Namn/);
    fireEvent.change(nameInput, { target: { value: "Bertil" } });
    expect(nameInput.value).toBe("Bertil");

    const personalNr = screen.getByLabelText<HTMLInputElement>(/Personnummer/);
    fireEvent.change(personalNr, { target: { value: "19800101-1234" } });
    expect(personalNr.value).toBe("19800101-1234");

    const email = screen.getByLabelText<HTMLInputElement>(/^E-post$/);
    fireEvent.change(email, { target: { value: "b@x.se" } });
    expect(email.value).toBe("b@x.se");

    const phone = screen.getByLabelText<HTMLInputElement>(/^Telefon$/);
    fireEvent.change(phone, { target: { value: "070-1" } });
    expect(phone.value).toBe("070-1");

    const address = screen.getByLabelText<HTMLInputElement>(/^Adress$/);
    fireEvent.change(address, { target: { value: "Storgatan" } });
    expect(address.value).toBe("Storgatan");

    const notes = screen.getByLabelText<HTMLTextAreaElement>(/Anteckningar/);
    fireEvent.change(notes, { target: { value: "anteckning" } });
    expect(notes.value).toBe("anteckning");
  });

  it("uppdaterar org-nummerfält när typ=COMPANY", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    const typeSelect = screen.getByLabelText<HTMLSelectElement>(/^Typ$/);
    fireEvent.change(typeSelect, { target: { value: "COMPANY" } });
    const orgNr = screen.getByLabelText<HTMLInputElement>(/Organisationsnummer/);
    fireEvent.change(orgNr, { target: { value: "556677-8899" } });
    expect(orgNr.value).toBe("556677-8899");
  });

  it("när parten skapats stängs formuläret, listan laddas om och nästa formulär är tomt", async () => {
    const { invalidate } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    fireEvent.change(screen.getByLabelText("Namn *"), { target: { value: "Cecilia C" } });
    fireEvent.click(screen.getByRole("button", { name: /Spara part/i }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Spara part/i })).not.toBeInTheDocument());
    expect(invalidatedPaths(invalidate)).toEqual(["contacts.list"]);
    fireEvent.click(screen.getByRole("button", { name: /\+ Ny part/i }));
    expect(screen.getByLabelText<HTMLInputElement>("Namn *").value).toBe("");
  });

  it("varje kolumn sorterar på det som visas", () => {
    contactsData = {
      contacts: [
        { id: "c1", name: "Bertil AB", contactType: "COMPANY", personalNumber: null, orgNumber: "556677-8899",
          email: null, _count: { matterLinks: 1 } },
        { id: "c2", name: "Anna Andersson", contactType: "PERSON", personalNumber: "19850225-6655", orgNumber: null,
          email: "anna@x.se", _count: { matterLinks: 3 } },
      ],
      total: 2,
      pages: 1,
    };
    renderPage();
    const names = ["Bertil AB", "Anna Andersson"];
    sortColumn("Namn", "asc");
    expect(rowOrder(names)).toEqual(["Anna Andersson", "Bertil AB"]);
    sortColumn("Typ", "desc");
    expect(rowOrder(names)).toEqual(["Anna Andersson", "Bertil AB"]);
    sortColumn("Personnr/Orgnr", "desc");
    expect(rowOrder(names)).toEqual(["Bertil AB", "Anna Andersson"]);
    sortColumn("E-post", "asc");
    expect(rowOrder(names)).toEqual(["Bertil AB", "Anna Andersson"]);
    sortColumn("Ärenden", "desc");
    expect(rowOrder(names)).toEqual(["Anna Andersson", "Bertil AB"]);
  });
});
