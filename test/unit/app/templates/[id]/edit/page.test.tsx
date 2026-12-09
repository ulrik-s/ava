/**
 * Test för EditTemplatePage — under den nya tRPC-bindningen (ADR 0041, #1928).
 * En HTML-mall öppnas omgjord till layoutspråket och sparas i det (#2410).
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import EditTemplateClient from "@/app/templates/[id]/edit/_edit-client";
import { layoutTemplateFromHtml } from "@/lib/shared/documents/html-template-to-layout";
import { fakeTrpcWrapper, invalidatedPaths, never, type TrpcHandlers } from "../../../../../helpers/trpc-fake";

// Testar klient-komponenten direkt — den async server-wrappern (page.tsx)
// kan inte renderas i jsdom ("async Client Component").
vi.mock("@/lib/client/demo/use-route-id", () => ({ useRouteId: () => "t1" }));

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock("@/components/settings/template-editor", () => ({
  TemplateEditor: ({
    initialName,
    initialContent,
    kind,
    conversionError,
    onSave,
    onCancel,
    saving,
  }: {
    initialName: string;
    initialContent: string;
    kind: string;
    conversionError: string | null;
    onSave: (d: { name: string; description: string; category: string; content: string }) => void;
    onCancel: () => void;
    saving: boolean;
  }) => (
    <div data-testid="template-editor">
      <span data-testid="initial-name">{initialName}</span>
      <span data-testid="kind">{kind}</span>
      <span data-testid="initial-content">{initialContent}</span>
      <span data-testid="conversion-error">{conversionError ?? ""}</span>
      <button
        onClick={() =>
          onSave({ name: "Uppdaterad", description: "d", category: "c", content: "<p/>" })
        }
      >
        save
      </button>
      <button onClick={onCancel}>cancel</button>
      {saving && <span>sparar</span>}
    </div>
  ),
}));

const TEMPLATE = {
  id: "t1",
  name: "Fullmakt",
  description: "Klientfullmakt",
  category: "Fullmakter",
  content: "<p>hej</p>",
};

function renderPage(handlers: TrpcHandlers = {}) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper({
    "documentTemplate.getById": () => TEMPLATE,
    "documentTemplate.update": () => TEMPLATE,
    ...handlers,
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(<EditTemplateClient id="t1" />, { wrapper });
  return { fake, invalidate };
}

/** Väntar in mallen och klickar Spara. */
async function save(): Promise<void> {
  fireEvent.click(await screen.findByText("save"));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("EditTemplatePage", () => {
  it("visar laddartext under loading", async () => {
    renderPage({ "documentTemplate.getById": never });
    await waitFor(() =>
      expect(screen.getByText(/Laddar/i)).toBeInTheDocument(),
    );
  });

  it("visar fel när mall inte hittas", async () => {
    renderPage({ "documentTemplate.getById": () => null });
    await waitFor(() =>
      expect(screen.getByText(/Mallen hittades inte/i)).toBeInTheDocument(),
    );
  });

  it("renderar editor med initialvärden från mall", async () => {
    const { fake } = renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("template-editor")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("initial-name")).toHaveTextContent("Fullmakt");
    expect(
      screen.getByRole("heading", { name: /Redigera mall/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("kind")).toHaveTextContent("ARENDEDOKUMENT");
    expect(fake.calls[0]).toMatchObject({ path: "documentTemplate.getById", input: { id: "t1" } });
  });

  it("anropar update-mutation med id vid save; ett ärendedokument sparas i layoutspråket (#2410)", async () => {
    const { fake } = renderPage();
    await save();
    await waitFor(() => expect(fake.calls.some((c) => c.path === "documentTemplate.update")).toBe(true));
    expect(fake.calls.find((c) => c.path === "documentTemplate.update")?.input).toEqual({
      id: "t1",
      name: "Uppdaterad",
      description: "d",
      category: "c",
      content: "<p/>",
      markup: "LAYOUT",
    });
  });

  it("en HTML-mall öppnas omgjord till layoutspråket, utan orsak (#2410)", async () => {
    renderPage();
    const converted = layoutTemplateFromHtml("Fullmakt", "<p>hej</p>");
    if (!converted.ok) throw new Error("exemplet ska gå att göra om");
    expect((await screen.findByTestId("initial-content")).textContent).toBe(converted.markup);
    expect(screen.getByTestId("conversion-error")).toBeEmptyDOMElement();
  });

  it("en HTML-mall som inte går att göra om öppnas som den är, med orsaken (#2410)", async () => {
    renderPage({ "documentTemplate.getById": () => ({ ...TEMPLATE, content: "<table></table>" }) });
    expect((await screen.findByTestId("initial-content")).textContent).toBe("<table></table>");
    expect(screen.getByTestId("conversion-error")).toHaveTextContent("Mallen innehåller <table>, som inte kan göras om till layoutspråket.");
  });

  it("en mall i layoutspråket öppnas som den är", async () => {
    renderPage({ "documentTemplate.getById": () => ({ ...TEMPLATE, content: "<document/>", markup: "LAYOUT" }) });
    expect((await screen.findByTestId("initial-content")).textContent).toBe("<document/>");
  });

  it("navigerar tillbaka till /templates vid cancel", async () => {
    renderPage();
    fireEvent.click(await screen.findByText("cancel"));
    expect(routerPush).toHaveBeenCalledWith("/templates");
  });

  it("visar 'sparar' medan uppdateringen pågår", async () => {
    renderPage({ "documentTemplate.update": never });
    await save();
    expect(await screen.findByText("sparar")).toBeInTheDocument();
  });

  it("visar felmeddelande från servern", async () => {
    renderPage({ "documentTemplate.update": () => { throw new Error("Update misslyckades"); } });
    await save();
    await waitFor(() =>
      expect(screen.getByText("Update misslyckades")).toBeInTheDocument(),
    );
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("invaliderar och navigerar vid lyckad update", async () => {
    const { invalidate } = renderPage();
    await save();
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/templates"));
    expect(invalidatedPaths(invalidate)).toEqual(["documentTemplate.getById {\"id\":\"t1\"}", "documentTemplate.list"]);
  });

  it("en motormall öppnas med sin sort i redigeraren och sparas utan markup (#2314)", async () => {
    const { fake } = renderPage({ "documentTemplate.getById": () => ({ ...TEMPLATE, content: "<document/>", engineKey: "FAKTURA", basedOnVersion: 1 }) });
    expect(await screen.findByTestId("kind")).toHaveTextContent("FAKTURA");
    expect(screen.getByTestId("initial-content").textContent).toBe("<document/>");
    await save();
    await waitFor(() => expect(fake.calls.some((c) => c.path === "documentTemplate.update")).toBe(true));
    expect(fake.calls.find((c) => c.path === "documentTemplate.update")?.input).not.toHaveProperty("markup");
  });
});
