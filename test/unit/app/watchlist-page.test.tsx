import { screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest-compat";
import WatchlistPage from "@/app/watchlist/page";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import type { WatchlistItem } from "@/lib/shared/watchlist";
import { callsTo, renderWithFakeTrpc, settled } from "../../helpers/trpc-both-fake";
import { invalidatedPaths, never, type TrpcHandlers } from "../../helpers/trpc-fake";

/** Svaret på `watchlist.list`; `undefined` = frågan svarar aldrig (laddar). */
let listData: unknown = { items: [] };

const handlers: TrpcHandlers = {
  "watchlist.list": () => (listData === undefined ? never() : listData),
  "task.complete": () => ({ ok: true }),
  "task.create": () => ({ id: "t9" }),
};

/** Renderar sidan under båda bindningarna (`useCompleteWatch` är fortfarande klassisk). */
async function renderPage() {
  const view = renderWithFakeTrpc(<WatchlistPage />, handlers);
  if (listData !== undefined) await settled(view);
  return view;
}

function item(p: Partial<WatchlistItem> = {}): WatchlistItem {
  return {
    kind: "deadline", severity: "approaching", title: "Tidsfrist", detail: "d",
    matterId: "m1", matterNumber: "2026-0001", at: "2026-09-08",
    amountOre: null, link: { route: "matters", id: "m1" }, ...p,
  };
}

/** I dag i svensk tid, som fristerna räknas (#1677); runnerns lokala dag var gårdagen 23–24 UTC. */
const todayIso = (): string => stockholmDay(new Date());

beforeEach(() => {
  listData = { items: [] };
});

describe("sidan Frister (#1735)", () => {
  it("visar rubriken", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { name: "Frister" })).toBeInTheDocument();
  });

  it("säger ifrån när ingenting behöver uppmärksamhet", async () => {
    await renderPage();
    expect(screen.getByText(/Inget behöver din uppmärksamhet/i)).toBeInTheDocument();
  });

  // Antalet passerade är det som avgör om man behöver agera NU.
  it("räknar poster och hur många som passerat", async () => {
    listData = { items: [item({ severity: "passed" }), item(), item()] };
    await renderPage();
    expect(screen.getByText(/3 poster, varav 1 redan passerade/)).toBeInTheDocument();
  });

  it("frågar efter bara egna ärenden som default", async () => {
    const { fake } = await renderPage();
    expect(callsTo(fake, "watchlist.list")).toEqual([{ mine: true }]);
  });

  it("frågar org-brett när kryssrutan slås av", async () => {
    const { fake } = await renderPage();
    fireEvent.click(screen.getByLabelText(/Bara mina ärenden/i));
    await waitFor(() => expect(callsTo(fake, "watchlist.list").at(-1)).toEqual({ mine: false }));
  });

  it("filtrerar på signaltyp", async () => {
    listData = { items: [item({ kind: "deadline" }), item({ kind: "unbilled", title: "Bör faktureras" })] };
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ofakturerat" }));
    expect(screen.getByText("Bör faktureras")).toBeInTheDocument();
    expect(screen.queryByText("Tidsfrist")).not.toBeInTheDocument();
  });

  it("filterknapparna är Allt, Tidsfrister och Ofakturerat (#1735)", async () => {
    await renderPage();
    const knappar = screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed")).map((b) => b.textContent);
    expect(knappar).toEqual(["Allt", "Tidsfrister", "Ofakturerat"]);
  });

  it("filtret Tidsfrister döljer Bör faktureras", async () => {
    listData = { items: [item({ kind: "deadline" }), item({ kind: "unbilled", title: "Bör faktureras" })] };
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tidsfrister" }));
    expect(screen.getByText("Tidsfrist")).toBeInTheDocument();
    expect(screen.queryByText("Bör faktureras")).not.toBeInTheDocument();
  });

  it("utan poster: 'Inga frister just nu.'", async () => {
    await renderPage();
    expect(screen.getByText("Inga frister just nu.")).toBeInTheDocument();
  });

  it("markerar valt filter för skärmläsare", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tidsfrister" }));
    expect(screen.getByRole("button", { name: "Tidsfrister" })).toHaveAttribute("aria-pressed", "true");
  });

  // #1065: rubriken räknade filtrerade poster → sidan påstod "inget behöver
  // din uppmärksamhet" så fort man filtrerade till en tom kategori, medan
  // något annat brann.
  it("räknar ALLA poster i rubriken, inte de filtrerade", async () => {
    listData = { items: [item({ kind: "deadline", severity: "passed" })] };
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ofakturerat" }));
    expect(screen.getByText(/1 poster, varav 1 redan passerade/)).toBeInTheDocument();
    expect(screen.queryByText(/Inget behöver din uppmärksamhet/i)).not.toBeInTheDocument();
  });

  it("säger till när kategorin är tom i st.f. att se trasig ut", async () => {
    listData = { items: [item({ kind: "deadline" })] };
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ofakturerat" }));
    expect(screen.getByText("Inga frister i den kategorin.")).toBeInTheDocument();
  });

  it("visar hämtningsläge", async () => {
    listData = undefined;
    await renderPage();
    expect(screen.getByText("Hämtar…")).toBeInTheDocument();
  });

  it("frist på själva dagen: röd med 'FRIST IDAG' och stor fet rubrik (#1167)", async () => {
    listData = { items: [item({ severity: "approaching", title: "Tidsfrist idag: Svaromål", at: todayIso() })] };
    await renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("FRIST IDAG");
    expect(screen.getByText("Tidsfrist idag: Svaromål").className).toContain("font-extrabold");
  });

  it("tidsfrist med uppgift kan bockas av direkt i listan; andra signaler har ingen kryssruta", async () => {
    listData = { items: [item({ taskId: "t1", title: "Frist A" }), item({ kind: "unbilled", title: "Ofakturerat" })] };
    const view = await renderPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Markera klar: Frist A" }));
    await waitFor(() => expect(callsTo(view.fake, "task.complete")).toEqual([{ id: "t1" }]));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(["task.listForMatter", "watchlist.list"]));
    expect(screen.queryByRole("checkbox", { name: /Ofakturerat/ })).not.toBeInTheDocument();
  });

  it("ny frist: titel + datum krävs, skapas som uppgift med datumet (lokal midnatt)", async () => {
    const view = await renderPage();
    const add = screen.getByRole<HTMLButtonElement>("button", { name: "Lägg till" });
    fireEvent.change(screen.getByLabelText("Ny frist"), { target: { value: "Ring klienten" } });
    expect(add.disabled).toBe(true); // datum saknas
    fireEvent.change(screen.getByLabelText("Datum"), { target: { value: "2026-10-02" } });
    fireEvent.click(add);
    await waitFor(() => expect(callsTo(view.fake, "task.create")).toEqual([{ title: "Ring klienten", dueAt: new Date("2026-10-02T00:00:00") }]));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(["task.listForMatter", "watchlist.list"]));
  });
});
