/**
 * Test för TemplatesPage — listrendering, gruppering, ta-bort-dialog.
 */

import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import TemplatesPage from "@/app/templates/page";
import { rowOrder, rowWith, sortColumn } from "../../../helpers/data-table";
import { invalidatedPaths, never, type TrpcHandlers } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery } from "../../../helpers/trpc-seeded";

/** Mallarna i cachen (`documentTemplate.list`); `undefined` = frågan laddar. */
let templates: Array<Record<string, unknown>> | undefined;
let deleteTemplate: TrpcHandlers[string];
/** Mallarnas innehåll för `documentTemplate.getById` (#2410), per id. */
let contents: Record<string, string> = {};
const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, replace: vi.fn(), refresh: vi.fn() }),
}));

/** Renderar sidan med mallarna i cachen och `DataTable`s frågor ifyllda. */
function renderPage() {
  return renderWithSeededTrpc(
    <TemplatesPage />,
    {
      "documentTemplate.list": templates === undefined ? never : () => templates,
      "documentTemplate.delete": (i) => deleteTemplate(i),
      "documentTemplate.getById": (i) => {
        const { id } = i as { id: string };
        return { id, name: "Mall", content: contents[id] ?? "<p>Hej</p>" };
      },
    },
    (t, qc) => {
      seedDataTable("list.templates", undefined, { id: "u1", role: "LAWYER" })(t, qc);
      if (templates !== undefined) seedQuery(qc, t.documentTemplate.list.queryKey(), templates);
    },
  );
}

/** Öppnar dialogen för första mallen och bekräftar. */
function confirmFirstDelete(): void {
  fireEvent.click(screen.getAllByTitle("Ta bort")[0] as HTMLElement);
  const removeButtons = screen.getAllByRole("button", { name: /Ta bort/i });
  fireEvent.click(removeButtons[removeButtons.length - 1] as HTMLElement);
}

beforeEach(() => {
  vi.clearAllMocks();
  templates = undefined;
  deleteTemplate = () => ({ id: "t1" });
  contents = {};
});

describe("TemplatesPage", () => {
  it("renderar rubrik och Ny mall-länk", () => {
    templates = [];
    renderPage();
    expect(screen.getByRole("heading", { name: /Dokumentmallar/i })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Ny mall/i }).length).toBeGreaterThan(0);
  });

  it("visar laddartext", () => {
    renderPage();
    expect(screen.getByText(/Laddar mallar/i)).toBeInTheDocument();
  });

  it("visar tomt-läge om inga mallar finns", () => {
    templates = [];
    renderPage();
    expect(screen.getByText(/Inga mallar än/i)).toBeInTheDocument();
  });

  it("listar mallar grupperat efter kategori", () => {
    templates = [
      {
        id: "t1",
        name: "Fullmakt",
        description: "Klientfullmakt",
        category: "Fullmakter",
        createdBy: { name: "Anna" },
        updatedAt: new Date("2026-01-15").toISOString(),
      },
      {
        id: "t2",
        name: "Avtal",
        description: null,
        category: null,
        createdBy: { name: "Bo" },
        updatedAt: new Date("2026-01-15").toISOString(),
      },
    ];
    renderPage();
    expect(screen.getByText("Fullmakt")).toBeInTheDocument();
    expect(screen.getByText("Avtal")).toBeInTheDocument();
    expect(screen.getByText("Fullmakter")).toBeInTheDocument();
    expect(screen.getByText("Okategoriserade")).toBeInTheDocument();
  });

  it("öppnar bekräftelsedialog och anropar delete", async () => {
    templates = [
      {
        id: "t1",
        name: "Fullmakt",
        description: null,
        category: "X",
        createdBy: { name: "A" },
        updatedAt: new Date().toISOString(),
      },
    ];
    const { fake } = renderPage();
    fireEvent.click(screen.getByTitle("Ta bort"));
    expect(screen.getByText(/Ta bort mall\?/i)).toBeInTheDocument();
    // Click confirm (the second "Ta bort" button in the dialog)
    const removeButtons = screen.getAllByRole("button", { name: /Ta bort/i });
    fireEvent.click(removeButtons[removeButtons.length - 1] as HTMLElement);
    await waitFor(() => expect(fake.calls.some((c) => c.path === "documentTemplate.delete")).toBe(true));
    expect(fake.calls.find((c) => c.path === "documentTemplate.delete")?.input).toEqual({ id: "t1" });
  });

  it("stänger dialogen vid Avbryt", () => {
    templates = [
      {
        id: "t1",
        name: "Fullmakt",
        description: null,
        category: "X",
        createdBy: { name: "A" },
        updatedAt: new Date().toISOString(),
      },
    ];
    renderPage();
    fireEvent.click(screen.getByTitle("Ta bort"));
    expect(screen.getByText(/Ta bort mall\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Avbryt/i }));
    expect(screen.queryByText(/Ta bort mall\?/i)).not.toBeInTheDocument();
  });
});

// ── Kolumnerna, radklicket och borttagningens svar (#1904) ──────────────

/** Tre mallar där varje kolumn ger en egen ordning. */
const sortableTemplates = (): Array<Record<string, unknown>> => [
  { id: "a", name: "Alfa", category: "Processer", description: "Ccc", createdBy: { name: "Bo" },
    updatedAt: "2026-03-01T00:00:00.000Z" },
  { id: "b", name: "Beta", category: null, description: null, createdBy: null,
    updatedAt: "2026-01-01T00:00:00.000Z" },
  { id: "c", name: "Gamma", category: "Avtal", description: "Aaa", createdBy: { name: "Ada" },
    updatedAt: "2026-02-01T00:00:00.000Z" },
];

describe("TemplatesPage — kolumnerna sorterar på det som visas (#1904)", () => {
  beforeEach(() => {
    templates = sortableTemplates();
  });

  const names = ["Alfa", "Beta", "Gamma"];

  it("Namn, Kategori och Beskrivning", () => {
    renderPage();
    sortColumn("Namn", "desc");
    expect(rowOrder(names)).toEqual(["Gamma", "Beta", "Alfa"]);
    sortColumn("Kategori", "asc");
    expect(rowOrder(names)).toEqual(["Gamma", "Beta", "Alfa"]);
    sortColumn("Beskrivning", "asc");
    expect(rowOrder(names)).toEqual(["Beta", "Gamma", "Alfa"]);
  });

  it("Skapad av och Uppdaterad", () => {
    renderPage();
    sortColumn("Skapad av", "desc");
    expect(rowOrder(names)).toEqual(["Alfa", "Gamma", "Beta"]);
    sortColumn("Uppdaterad", "asc");
    expect(rowOrder(names)).toEqual(["Beta", "Gamma", "Alfa"]);
  });
});

describe("TemplatesPage — radklick och borttagning (#1904)", () => {
  it("klick på raden öppnar mallen för redigering", () => {
    templates = sortableTemplates();
    renderPage();
    fireEvent.click(rowWith("Gamma"));
    expect(routerPush).toHaveBeenCalledWith("/templates/__shell__/edit/?id=c");
  });

  it("klick på Ta bort öppnar inte mallen", () => {
    templates = sortableTemplates();
    renderPage();
    fireEvent.click(screen.getAllByTitle("Ta bort")[0] as HTMLElement);
    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.getByText(/Ta bort mall\?/i)).toBeInTheDocument();
  });

  it("när mallen tagits bort stängs dialogen och listan laddas om", async () => {
    templates = sortableTemplates();
    const { invalidate } = renderPage();
    confirmFirstDelete();
    await waitFor(() => expect(screen.queryByText(/Ta bort mall\?/i)).not.toBeInTheDocument());
    expect(invalidatedPaths(invalidate)).toEqual(["documentTemplate.list"]);
  });

  it("medan borttagningen pågår är knappen låst", async () => {
    templates = sortableTemplates();
    deleteTemplate = never;
    renderPage();
    confirmFirstDelete();
    expect(await screen.findByRole("button", { name: "Tar bort…" })).toBeDisabled();
  });
});

describe("TemplatesPage — mallar som fortfarande är HTML (#2410)", () => {
  const row = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: `Mall ${id}`, description: null, category: null, createdBy: null, updatedAt: new Date().toISOString(), ...extra,
  });
  const NOTE = /Skriven i HTML och kunde inte göras om automatiskt/;

  it("en HTML-mall som inte går att göra om visas med orsaken", async () => {
    templates = [row("t1")];
    contents = { t1: "<table></table>" };
    renderPage();
    expect(await screen.findByText(NOTE)).toHaveTextContent(
      "Skriven i HTML och kunde inte göras om automatiskt (Mallen innehåller <table>, som inte kan göras om till layoutspråket). Öppna den för att skriva om den.",
    );
  });

  it("en HTML-mall som går att göra om får ingen rad", async () => {
    templates = [row("t1")];
    const { fake } = renderPage();
    await waitFor(() => expect(fake.calls.some((c) => c.path === "documentTemplate.getById")).toBe(true));
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it("en mall i layoutspråket eller en motormall hämtas inte och får ingen rad", async () => {
    templates = [row("t1", { markup: "LAYOUT" }), row("t2", { engineKey: "FAKTURA", basedOnVersion: 1 })];
    const { fake } = renderPage();
    await screen.findByText("Mall t1");
    expect(fake.calls.some((c) => c.path === "documentTemplate.getById")).toBe(false);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
