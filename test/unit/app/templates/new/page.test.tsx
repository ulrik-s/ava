/**
 * Test för NewTemplatePage — under den nya tRPC-bindningen (ADR 0041, #1928).
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import NewTemplatePage from "@/app/templates/new/page";
import { NY_ARENDEDOKUMENTMALL } from "@/lib/shared/documents/templates/arendedokument";
import { fakeTrpcWrapper, invalidatedPaths, never, type TrpcHandlers } from "../../../../helpers/trpc-fake";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock("@/components/settings/template-editor", () => ({
  TemplateEditor: ({
    initialContent,
    onSave,
    onCancel,
    saving,
  }: {
    initialContent: string;
    onSave: (d: { name: string; description: string; category: string; content: string }) => void;
    onCancel: () => void;
    saving: boolean;
  }) => (
    <div data-testid="template-editor">
      <span data-testid="initial-content">{initialContent}</span>
      <button
        onClick={() =>
          onSave({ name: "Ny", description: "", category: "", content: "<p/>" })
        }
      >
        save
      </button>
      <button onClick={onCancel}>cancel</button>
      {saving && <span>sparar</span>}
    </div>
  ),
}));

function renderPage(create: TrpcHandlers[string] = () => ({ id: "t-ny" })) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper({ "documentTemplate.create": create });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(<NewTemplatePage />, { wrapper });
  return { fake, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("NewTemplatePage", () => {
  it("renderar rubrik och editor", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: /Ny dokumentmall/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("template-editor")).toBeInTheDocument();
  });

  it("öppnar redigeraren med skelettet för ett ärendedokument (#2410)", () => {
    renderPage();
    expect(screen.getByTestId("initial-content").textContent).toBe(NY_ARENDEDOKUMENTMALL);
  });

  it("anropar create-mutation vid save, i layoutspråket (#2410)", async () => {
    const { fake } = renderPage();
    fireEvent.click(screen.getByText("save"));
    await waitFor(() => expect(fake.calls).toHaveLength(1));
    expect(fake.calls[0]).toMatchObject({
      path: "documentTemplate.create",
      type: "mutation",
      input: { name: "Ny", description: "", category: "", content: "<p/>", markup: "LAYOUT" },
    });
  });

  it("navigerar tillbaka till /templates vid cancel", () => {
    renderPage();
    fireEvent.click(screen.getByText("cancel"));
    expect(routerPush).toHaveBeenCalledWith("/templates");
  });

  it("visar 'sparar' när mutation pending", async () => {
    renderPage(never);
    fireEvent.click(screen.getByText("save"));
    expect(await screen.findByText("sparar")).toBeInTheDocument();
  });

  it("visar felmeddelande från servern", async () => {
    renderPage(() => { throw new Error("Något gick fel"); });
    fireEvent.click(screen.getByText("save"));
    expect(await screen.findByText("Något gick fel")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("invaliderar listan och navigerar till /templates vid lyckad create", async () => {
    const { invalidate } = renderPage();
    fireEvent.click(screen.getByText("save"));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/templates"));
    expect(invalidatedPaths(invalidate)).toEqual(["documentTemplate.list"]);
  });
});
