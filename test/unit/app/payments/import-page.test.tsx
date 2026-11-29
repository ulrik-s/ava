/**
 * Test för betalfils-importsidan (#181): klistra in camt-XML → förhandsvisning
 * (matchad + granskning) → "Bokför" anropar recordPayment med referens
 * (idempotens) och rätt belopp/datum.
 */

import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest-compat";

import PaymentImportPage from "@/app/payments/import/page";
import { buildOcrReference } from "@/lib/shared/ocr-reference";
import { rowOrder, rowWith, sortColumn } from "../../../helpers/data-table";
import { callsTo } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";


const OCR = buildOcrReference("20260001");

/** Förväntade domstolsfordringar (#175) som sidan matchar fri text mot. */
let receivableCandidates: Array<Record<string, unknown>> = [];
// Kuvertform sedan #1014 — sidan läser `data.items`.
const invoiceList = {
  items: [
    {
      id: "inv-1", invoiceNumber: "F-2026-0001", ocrReference: OCR,
      amount: 10_000, payments: [] as Array<{ reference: string | null }>,
      matter: { id: "m1", matterNumber: "2026-0001", title: "T" },
    },
    {
      id: "inv-2", invoiceNumber: "F-2026-0002", ocrReference: null,
      amount: 20_000, payments: [],
      matter: { id: "m2", matterNumber: "2026-0002", title: "U" },
    },
  ],
  total: 2,
};

let view: SeededTrpcRender | undefined;

/** Renderar sidan under den nya tRPC-bindningen, med fakturor och fordringar i cachen. */
function renderPage(): SeededTrpcRender {
  view = renderWithSeededTrpc(<PaymentImportPage />, {
    // Omläsningen efter en invalidering svarar med samma listor.
    "invoice.list": () => invoiceList,
    "expectedReceivable.candidates": () => receivableCandidates,
    "invoice.recordPayment": () => ({}),
    "expectedReceivable.settle": () => ({}),
  }, (t, qc) => {
    // DataTable (#1146) läser vy-val och den inloggade.
    const me = { id: "u1", role: "LAWYER" };
    seedDataTable("list.payments-import-bookable", undefined, me)(t, qc);
    seedDataTable("list.payments-import-receivables", undefined, me)(t, qc);
    seedQuery(qc, t.invoice.list.queryKey({}), invoiceList);
    seedQuery(qc, t.expectedReceivable.candidates.queryKey(), receivableCandidates);
  });
  return view;
}

/** Indata till en procedur, i ordning. */
const inputs = (path: string): unknown[] => (view ? callsTo(view.fake, path) : []);
const invalidated = (): string[] => (view ? invalidatedPaths(view.invalidate) : []);

// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id}>{p.render()}</div>)}</>
  ),
}));

/** Minimal camt.054: en CRDT-Ntry med en TxDtls som bär OCR:en + en omatchbar. */
const CAMT = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02">
  <BkToCstmrDbtCdtNtfctn>
    <GrpHdr><MsgId>MSG1</MsgId></GrpHdr>
    <Ntfctn>
      <Ntry>
        <Amt Ccy="SEK">100.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <ValDt><Dt>2026-06-01</Dt></ValDt>
        <NtryDtls>
          <TxDtls>
            <Refs><AcctSvcrRef>REF-A</AcctSvcrRef></Refs>
            <AmtDtls><TxAmt><Amt Ccy="SEK">100.00</Amt></TxAmt></AmtDtls>
            <RltdPties><Dbtr><Nm>Klient AB</Nm></Dbtr></RltdPties>
            <RmtInf><Strd><CdtrRefInf><Ref>${OCR}</Ref></CdtrRefInf></Strd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="SEK">55.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <ValDt><Dt>2026-06-02</Dt></ValDt>
        <NtryDtls>
          <TxDtls>
            <Refs><AcctSvcrRef>REF-B</AcctSvcrRef></Refs>
            <AmtDtls><TxAmt><Amt Ccy="SEK">55.00</Amt></TxAmt></AmtDtls>
            <RltdPties><Dbtr><Nm>Domstolsverket</Nm></Dbtr></RltdPties>
            <RmtInf><Ustrd>T 1234-26</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Ntfctn>
  </BkToCstmrDbtCdtNtfctn>
</Document>`;

beforeEach(() => {
  receivableCandidates = [];
  firstInvoice().payments = [];
  view = undefined;
});

/** Fakturan som CAMT:ens OCR-betalning träffar. */
function firstInvoice(): (typeof invoiceList.items)[number] {
  const inv = invoiceList.items[0];
  if (!inv) throw new Error("fakturan saknas");
  return inv;
}

/** En inbetalning i camt-filen; `rmt` är innehållet i `<RmtInf>`. */
interface EntrySpec { ref: string; amount: string; date: string; debtor?: string; rmt: string }

function entry(e: EntrySpec): string {
  const debtor = e.debtor ? `<RltdPties><Dbtr><Nm>${e.debtor}</Nm></Dbtr></RltdPties>` : "";
  return `<Ntry><Amt Ccy="SEK">${e.amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd><ValDt><Dt>${e.date}</Dt></ValDt>
    <NtryDtls><TxDtls><Refs><AcctSvcrRef>${e.ref}</AcctSvcrRef></Refs>
    <AmtDtls><TxAmt><Amt Ccy="SEK">${e.amount}</Amt></TxAmt></AmtDtls>${debtor}<RmtInf>${e.rmt}</RmtInf></TxDtls></NtryDtls></Ntry>`;
}

/** En camt.054 med inbetalningarna. */
function camtWith(entries: readonly EntrySpec[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02"><BkToCstmrDbtCdtNtfctn>
  <GrpHdr><MsgId>MSG2</MsgId></GrpHdr><Ntfctn>${entries.map(entry).join("")}</Ntfctn>
</BkToCstmrDbtCdtNtfctn></Document>`;
}

const strd = (ref: string) => `<Strd><CdtrRefInf><Ref>${ref}</Ref></CdtrRefInf></Strd>`;

/** Två domstolsbetalningar med målnummer i fri text + fordringarna de träffar. */
const COURT_CAMT = camtWith([
  { ref: "REF-C1", amount: "300.00", date: "2026-06-03", debtor: "Domstolsverket", rmt: "<Ustrd>T 1111-26</Ustrd>" },
  { ref: "REF-C2", amount: "120.00", date: "2026-06-04", debtor: "Domstolsverket", rmt: "<Ustrd>T 2222-26</Ustrd>" },
]);
const COURT_RECEIVABLES = [
  { id: "er-1", matterNumber: null, courtCaseNumber: "1111-26", expectedAmount: 30_000, description: "Kostnadsräkning Berg" },
  { id: "er-2", matterNumber: null, courtCaseNumber: "2222-26", expectedAmount: 12_000, description: "Kostnadsräkning Alm" },
];

describe("PaymentImportPage (#181)", () => {
  it("tom start: rubrik + filväljare, ingen förhandsvisning", () => {
    renderPage();
    expect(screen.getByText("Importera betalfil")).toBeInTheDocument();
    expect(screen.queryByText(/Matchade betalningar/)).not.toBeInTheDocument();
  });

  it("inklistrad camt → matchad rad (OCR) + granskningsrad (fri text utan träff)", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: CAMT } });

    expect(screen.getByText("Matchade betalningar (1)")).toBeInTheDocument();
    expect(screen.getByText("F-2026-0001")).toBeInTheDocument();
    expect(screen.getByText("OCR")).toBeInTheDocument();
    expect(screen.getByText("Kräver granskning (1)")).toBeInTheDocument();
    expect(screen.getByText("Domstolsverket")).toBeInTheDocument();
    expect(screen.getByText("Ingen träff — koppla manuellt")).toBeInTheDocument();
  });

  it("Bokför → recordPayment med referens, belopp och valutadatum + invalidate", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: CAMT } });
    fireEvent.click(screen.getByRole("button", { name: /Bokför 1 betalningar/ }));

    await waitFor(() => expect(screen.getByText(/bokförda\./)).toBeInTheDocument());
    expect(inputs("invoice.recordPayment")).toEqual([{
      invoiceId: "inv-1",
      amount: 10_000,
      paidAt: "2026-06-01",
      note: "Betalfils-import — Klient AB",
      reference: "REF-A",
    }]);
    expect(invalidated()).toEqual(["invoice.list"]);
  });

  it("ogiltig XML → felmeddelande, inget bokfört", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: "<foo/>" } });
    expect(screen.getByText(/Kunde inte läsa filen/)).toBeInTheDocument();
    expect(inputs("invoice.recordPayment")).toEqual([]);
  });

  it("vald camt-fil läses in och matchas som inklistrad text", async () => {
    renderPage();
    const input = screen.getByLabelText(/Välj camt-fil/);
    Object.defineProperty(input, "files", { value: [new File([CAMT], "camt.xml", { type: "text/xml" })] });
    fireEvent.change(input);
    expect(await screen.findByText("Matchade betalningar (1)")).toBeInTheDocument();
  });

  it("granskningsraden visar den strukturerade referensen när fri text saknas", () => {
    renderPage();
    const xml = camtWith([{ ref: "REF-X", amount: "42.00", date: "2026-06-05", rmt: strd("99999999") }]);
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: xml } });
    expect(screen.getByText("Kräver granskning (1)")).toBeInTheDocument();
    expect(screen.getByText("99999999")).toBeInTheDocument();
    expect(screen.getByText("Okänd betalare")).toBeInTheDocument();
  });

  it("matchade betalningar sorteras på varje kolumn", () => {
    renderPage();
    const xml = camtWith([
      { ref: "REF-1", amount: "100.00", date: "2026-06-01", debtor: "Bertil AB", rmt: strd(OCR) },
      { ref: "REF-2", amount: "200.00", date: "2026-06-03", debtor: "Anna AB", rmt: strd("F-2026-0002") },
    ]);
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: xml } });
    const debtors = ["Anna AB", "Bertil AB"];
    sortColumn("Faktura", "desc");
    expect(rowOrder(debtors)).toEqual(["Anna AB", "Bertil AB"]);
    sortColumn("Belopp", "asc");
    expect(rowOrder(debtors)).toEqual(["Bertil AB", "Anna AB"]);
    sortColumn("Betalare", "asc");
    expect(rowOrder(debtors)).toEqual(["Anna AB", "Bertil AB"]);
    sortColumn("Datum", "asc");
    expect(rowOrder(debtors)).toEqual(["Bertil AB", "Anna AB"]);
    sortColumn("Matchad via", "asc");
    expect(rowOrder(debtors)).toEqual(["Anna AB", "Bertil AB"]);
  });

  it("domstolsbetalningar föreslås mot förväntade fordringar och sorteras (#175)", () => {
    receivableCandidates = COURT_RECEIVABLES;
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: COURT_CAMT } });
    expect(screen.getByText("Domstolsbetalningar — förväntade fordringar (2)")).toBeInTheDocument();
    const labels = ["Kostnadsräkning Berg", "Kostnadsräkning Alm"];
    sortColumn("Fordran", "asc");
    expect(rowOrder(labels)).toEqual(["Kostnadsräkning Alm", "Kostnadsräkning Berg"]);
    sortColumn("Belopp", "desc");
    expect(rowOrder(labels)).toEqual(["Kostnadsräkning Berg", "Kostnadsräkning Alm"]);
  });

  it("Pricka av → settle med utbetalt belopp och referens, listorna laddas om (#175)", async () => {
    receivableCandidates = COURT_RECEIVABLES;
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: COURT_CAMT } });
    fireEvent.click(within(rowWith("Kostnadsräkning Berg")).getByRole("button", { name: "Pricka av" }));
    expect(await screen.findByText("Domstolsbetalning avprickad mot fordran.")).toBeInTheDocument();
    expect(inputs("expectedReceivable.settle")).toEqual([{ id: "er-1", settledAmount: 30_000, paymentReference: "REF-C1" }]);
    expect(invalidated()).toEqual(["expectedReceivable.candidates", "expectedReceivable.list"]);
  });

  it("en redan bokförd referens visas som dubblett, inte som matchad (idempotens)", () => {
    firstInvoice().payments = [{ reference: null }, { reference: "REF-A" }];
    renderPage();
    fireEvent.change(screen.getByLabelText("camt-XML"), { target: { value: CAMT } });
    expect(screen.getByText("Matchade betalningar (0)")).toBeInTheDocument();
    expect(screen.getByText("Inga matchade betalningar i filen.")).toBeInTheDocument();
    expect(screen.getByText("Redan importerad")).toBeInTheDocument();
  });
});
