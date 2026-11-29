/**
 * Test för ArSummarySection (ADR 0007): brygga + åldersanalys renderas.
 */

import { screen, within } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest-compat";

import { ArSummarySection } from "@/app/reports/_ar-summary";
import { rowOrder, rowWith, sortColumn } from "../../../helpers/data-table";
import { never } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

const FROM = "2026-01-01";
const TO = "2026-06-30";

/** `reports.arSummary` i cachen; `undefined` = frågan laddar fortfarande. */
let arData: Record<string, unknown> | undefined;

/** Renderar sektionen under den nya tRPC-bindningen, med kundfordringarna i cachen. */
function renderSection(): SeededTrpcRender {
  return renderWithSeededTrpc(<ArSummarySection from={FROM} to={TO} />, { "reports.arSummary": never }, (t, qc) => {
    // DataTable (#1146) läser vy-val och den inloggade.
    seedDataTable("list.report-ar-invoices", undefined, { id: "u1", role: "LAWYER" })(t, qc);
    if (arData) seedQuery(qc, t.reports.arSummary.queryKey({ from: FROM, to: TO }), arData);
  });
}

beforeEach(() => {
  arData = undefined;
});

describe("ArSummarySection", () => {
  it("visar laddningsläge", () => {
    const view = renderSection();
    expect(screen.getByText("Laddar…")).toBeInTheDocument();
    expect(view.fake.calls.find((c) => c.path === "reports.arSummary")?.input).toEqual({ from: FROM, to: TO });
  });

  it("renderar bryggan + åldersanalysen", () => {
    arData = {
      bridge: {
        fakturerat: 1_700_00, krediterat: 100_00, justerat: 1_600_00,
        inbetalt: 850_00, konstateradKundforlust: 150_00,
        utestaende: 600_00, ejForfallet: 200_00, forfallet: 400_00,
        nettoRealiserat: 1_450_00,
      },
      aging: [
        { label: "0–30 dagar", amount: 100_00 },
        { label: "31–60 dagar", amount: 0 },
        { label: "61–90 dagar", amount: 0 },
        { label: ">90 dagar", amount: 300_00 },
      ],
      rows: [
        { id: "i1", invoiceNumber: "F-2026-0001", invoiceDate: "2026-03-10", matterId: "m1", matterNumber: "2026-0001", title: "Tvist", fakturerat: 100_00, inbetalt: 30_00, avskrivet: 0, utestaende: 70_00 },
      ],
    };
    renderSection();
    expect(screen.getByText("Kundfordringar")).toBeInTheDocument();
    expect(screen.getByText("Fakturerat (brutto)")).toBeInTheDocument();
    expect(screen.getByText("= Utestående fordran")).toBeInTheDocument();
    expect(screen.getByText("Netto realiserat")).toBeInTheDocument();
    expect(screen.getByText("0–30 dagar")).toBeInTheDocument();
    expect(screen.getByText(">90 dagar")).toBeInTheDocument();
    // per-faktura-tabellen (sammanslagen från "Fakturerat"-panelen)
    expect(screen.getByText("Per faktura")).toBeInTheDocument();
    // ärendet är klickbart → /matters, fakturadatumet → /invoices
    const matterLink = screen.getByRole("link", { name: /2026-0001 — Tvist/ });
    expect(matterLink.getAttribute("href")).toContain("matters");
    // fakturanumret är den klickbara faktura-identiteten
    const invoiceLink = screen.getByRole("link", { name: /F-2026-0001/ });
    expect(invoiceLink.getAttribute("href")).toContain("invoices");
  });

  it("visar 'inga förfallna' när alla hinkar är 0", () => {
    arData = {
      bridge: {
        fakturerat: 0, krediterat: 0, justerat: 0, inbetalt: 0, konstateradKundforlust: 0,
        utestaende: 0, ejForfallet: 0, forfallet: 0, nettoRealiserat: 0,
      },
      aging: [
        { label: "0–30 dagar", amount: 0 }, { label: "31–60 dagar", amount: 0 },
        { label: "61–90 dagar", amount: 0 }, { label: ">90 dagar", amount: 0 },
      ],
      rows: [],
    };
    renderSection();
    expect(screen.getByText("Inga förfallna fakturor.")).toBeInTheDocument();
  });

  it("Per faktura sorterar på varje kolumn; utan fakturanummer länkas datumet och utan ärende står ärendet som text (#1907)", () => {
    const bridge = {
      fakturerat: 0, krediterat: 0, justerat: 0, inbetalt: 0, konstateradKundforlust: 0,
      utestaende: 0, ejForfallet: 0, forfallet: 0, nettoRealiserat: 0,
    };
    arData = {
      bridge,
      aging: [{ label: "0–30 dagar", amount: 0 }],
      rows: [
        { id: "i1", invoiceNumber: "F-2026-0002", invoiceDate: "2026-01-10", matterId: "m1", matterNumber: "2026-0009", title: "Alfa", fakturerat: 100_00, inbetalt: 0, avskrivet: 50_00, utestaende: 50_00 },
        { id: "i2", invoiceNumber: "", invoiceDate: "2026-03-10", matterId: "", matterNumber: "2026-0001", title: "", fakturerat: 300_00, inbetalt: 100_00, avskrivet: 0, utestaende: 200_00 },
      ],
    };
    renderSection();
    const order = (): string[] => rowOrder(["2026-0009 — Alfa", "2026-0001"]);
    sortColumn("Fakturanr", "asc");
    expect(order()).toEqual(["2026-0001", "2026-0009 — Alfa"]);
    sortColumn("Fakturadatum", "asc");
    expect(order()).toEqual(["2026-0009 — Alfa", "2026-0001"]);
    sortColumn("Ärende", "asc");
    expect(order()).toEqual(["2026-0001", "2026-0009 — Alfa"]);
    sortColumn("Fakturerat", "asc");
    expect(order()).toEqual(["2026-0009 — Alfa", "2026-0001"]);
    sortColumn("Inbetalt", "desc");
    expect(order()).toEqual(["2026-0001", "2026-0009 — Alfa"]);
    sortColumn("Avskrivet", "desc");
    expect(order()).toEqual(["2026-0009 — Alfa", "2026-0001"]);
    sortColumn("Utestående", "desc");
    expect(order()).toEqual(["2026-0001", "2026-0009 — Alfa"]);

    const noMatter = rowWith("2026-0001");
    expect(within(noMatter).getByText("2026-0001").closest("a")).toBeNull();
    expect(within(noMatter).getByRole("link", { name: new Date("2026-03-10").toLocaleDateString("sv-SE") })).toBeInTheDocument();
    expect(within(noMatter).getByText("—")).toBeInTheDocument();
    expect(within(rowWith("2026-0009 — Alfa")).getByText(/^−/)).toBeInTheDocument();
  });
});
