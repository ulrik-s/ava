/**
 * Standardmallarna i Dokumentmallar (#2314): standardmallarna överst, kopiera till byråns mall
 * (bara admin och bara utan egen), "Standard vN finns" när kopian bygger på en
 * äldre version, och borttagningsdialogen för en motormall.
 */

import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { newerStandardNote, standardCopyInput } from "@/app/templates/_standard-templates";
import TemplatesPage from "@/app/templates/page";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import { fakeTrpcWrapper, invalidatedPaths, never, type TrpcHandlers } from "../../../helpers/trpc-fake";

const routerPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  usePathname: () => "/templates",
  useSearchParams: () => new URLSearchParams(),
}));

const STANDARD = STANDARD_TEMPLATES.FAKTURA;
const HTML = { id: "t-html", name: "Fullmakt", description: null, category: "Fullmakter", engineKey: null, basedOnVersion: null, createdBy: null, updatedAt: "2026-11-01" };
const OWN = { ...HTML, id: "t-own", name: "Byråns faktura", category: null, engineKey: "FAKTURA", basedOnVersion: STANDARD.version };
const ADMIN = { id: "u1", role: "ADMIN" };
const LAWYER = { id: "u2", role: "LAWYER" };

function renderPage(list: unknown[], handlers: TrpcHandlers = {}) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper({
    "documentTemplate.list": () => list,
    "user.current": () => ADMIN,
    "documentTemplate.create": () => ({ id: "t-new" }),
    "documentTemplate.delete": () => ({ success: true }),
    ...handlers,
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(<TemplatesPage />, { wrapper });
  return { fake, invalidate };
}

async function standardRow(): Promise<HTMLElement> {
  const section = await screen.findByRole("region", { name: "Standardmallar" });
  const row = within(section).getByText(STANDARD.name).closest("li");
  if (!row) throw new Error("raden för standardmallen saknas");
  return row;
}

beforeEach(() => { routerPush.mockReset(); });

describe("Standardmallar i Dokumentmallar (#2314)", () => {
  it("en rad per standardmall med version och Används när byrån saknar egen", async () => {
    renderPage([HTML]);
    const row = await standardRow();
    expect(row).toHaveTextContent(`Version ${STANDARD.version}`);
    expect(row).toHaveTextContent("Används");
    expect(within(row).getByRole("button", { name: /Kopiera till byråns mall/ })).toBeInTheDocument();
  });

  it("Byrån har en egen, och ingen kopieringsknapp, när byrån har en mall av sorten", async () => {
    renderPage([OWN]);
    const row = await standardRow();
    expect(row).toHaveTextContent("Byrån har en egen");
    expect(within(row).queryByRole("button", { name: /Kopiera/ })).not.toBeInTheDocument();
  });

  it("knappen syns inte för andra än admin", async () => {
    renderPage([], { "user.current": () => LAWYER });
    const row = await standardRow();
    expect(row).toHaveTextContent("Används");
    expect(within(row).queryByRole("button", { name: /Kopiera/ })).not.toBeInTheDocument();
  });

  it("visas inte medan listan laddas", () => {
    renderPage([], { "documentTemplate.list": never });
    expect(screen.queryByRole("region", { name: "Standardmallar" })).not.toBeInTheDocument();
  });

  it("Kopiera skapar mallen med standardens text, sort och version och öppnar redigeraren", async () => {
    const { fake, invalidate } = renderPage([]);
    fireEvent.click(within(await standardRow()).getByRole("button", { name: /Kopiera till byråns mall/ }));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/templates/__shell__/edit/?id=t-new"));
    expect(fake.calls.find((c) => c.path === "documentTemplate.create")?.input).toEqual({
      name: STANDARD.name, content: STANDARD.source.template, engineKey: "FAKTURA", basedOnVersion: STANDARD.version,
    });
    expect(invalidatedPaths(invalidate)).toContain("documentTemplate.list");
  });

  it("knappen är avstängd medan kopian skapas, och ett fel visas", async () => {
    renderPage([], { "documentTemplate.create": never });
    const button = within(await standardRow()).getByRole<HTMLButtonElement>("button", { name: /Kopiera/ });
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
  });

  it("visar serverns fel när kopian inte kan skapas", async () => {
    renderPage([], { "documentTemplate.create": () => { throw new Error("Byrån har redan en mall för det här dokumentet."); } });
    fireEvent.click(within(await standardRow()).getByRole("button", { name: /Kopiera/ }));
    expect(await screen.findByText("Byrån har redan en mall för det här dokumentet.")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });
});

describe("byråns mallar i listan (#2314)", () => {
  it("Standard vN finns när kopian bygger på en äldre version", async () => {
    renderPage([{ ...OWN, basedOnVersion: STANDARD.version - 1 }]);
    expect(await screen.findByText(`Standard v${STANDARD.version} finns (byråns mall bygger på v${STANDARD.version - 1})`)).toBeInTheDocument();
  });

  it("ingen notis när kopian bygger på den gällande versionen, eller för en HTML-mall", async () => {
    renderPage([OWN, HTML]);
    expect(await screen.findByText("Byråns faktura")).toBeInTheDocument();
    expect(screen.queryByText(/finns \(byråns mall bygger på/)).not.toBeInTheDocument();
  });

  it("borttagningsdialogen säger att standardmallen gäller igen för en motormall", async () => {
    renderPage([OWN]);
    await screen.findByText("Byråns faktura");
    fireEvent.click(screen.getByTitle("Ta bort"));
    expect(screen.getByText(/Därefter gäller AVA:s standardmall för Faktura igen\./)).toBeInTheDocument();
  });

  it("men inte för en HTML-mall", async () => {
    renderPage([HTML]);
    await screen.findByText("Fullmakt");
    fireEvent.click(screen.getByTitle("Ta bort"));
    expect(screen.getByText(/Mallen tas bort permanent\./)).toBeInTheDocument();
    expect(screen.queryByText(/standardmall/)).not.toBeInTheDocument();
  });

  it("Ta bort anropar delete och stänger dialogen", async () => {
    const { fake } = renderPage([HTML]);
    await screen.findByText("Fullmakt");
    fireEvent.click(screen.getByTitle("Ta bort"));
    const dialog = screen.getByText("Ta bort mall?").parentElement;
    if (!dialog) throw new Error("dialogen saknas");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ta bort" }));
    await waitFor(() => expect(screen.queryByText("Ta bort mall?")).not.toBeInTheDocument());
    expect(fake.calls.find((c) => c.path === "documentTemplate.delete")?.input).toEqual({ id: "t-html" });
  });

  it("utan mallar: tom-läget under standardmallarna", async () => {
    renderPage([]);
    expect(await screen.findByText("Inga mallar än")).toBeInTheDocument();
  });
});

describe("newerStandardNote och standardCopyInput", () => {
  it("null för en HTML-mall och för en kopia av den gällande versionen", () => {
    expect(newerStandardNote({ engineKey: null })).toBeNull();
    expect(newerStandardNote({ engineKey: "FAKTURA", basedOnVersion: STANDARD.version })).toBeNull();
  });

  it("en kopia utan version räknas som v0", () => {
    expect(newerStandardNote({ engineKey: "FAKTURA" })).toBe(`Standard v${STANDARD.version} finns (byråns mall bygger på v0)`);
  });

  it("kopian bär bara huvudmallen, inte delarna", () => {
    expect(standardCopyInput("FAKTURA")).toEqual({
      name: "Faktura", content: STANDARD.source.template, engineKey: "FAKTURA", basedOnVersion: STANDARD.version,
    });
  });
});
