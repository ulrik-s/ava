/**
 * Test för EditTemplatePage — under den nya tRPC-bindningen (ADR 0041, #1928).
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import EditTemplateClient from "@/app/templates/[id]/edit/_edit-client";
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
    engineKey,
    onSave,
    onCancel,
    saving,
  }: {
    initialName: string;
    engineKey: string | null;
    onSave: (d: { name: string; description: string; category: string; content: string }) => void;
    onCancel: () => void;
    saving: boolean;
  }) => (
    <div data-testid="template-editor">
      <span data-testid="initial-name">{initialName}</span>
      <span data-testid="engine-key">{engineKey ?? "html"}</span>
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
    expect(screen.getByTestId("engine-key")).toHaveTextContent("html");
    expect(fake.calls[0]).toMatchObject({ path: "documentTemplate.getById", input: { id: "t1" } });
  });

  it("anropar update-mutation med id vid save", async () => {
    const { fake } = renderPage();
    await save();
    await waitFor(() => expect(fake.calls.some((c) => c.path === "documentTemplate.update")).toBe(true));
    expect(fake.calls.find((c) => c.path === "documentTemplate.update")?.input).toEqual({
      id: "t1",
      name: "Uppdaterad",
      description: "d",
      category: "c",
      content: "<p/>",
    });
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

  it("en motormall öppnas med sin sort i redigeraren (#2314)", async () => {
    renderPage({ "documentTemplate.getById": () => ({ ...TEMPLATE, engineKey: "FAKTURA", basedOnVersion: 1 }) });
    expect(await screen.findByTestId("engine-key")).toHaveTextContent("FAKTURA");
  });
});
