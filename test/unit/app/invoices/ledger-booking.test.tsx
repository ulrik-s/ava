import { fireEvent, render as rtlRender, screen, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import { LedgerBooking } from "@/app/invoices/[id]/_ledger-booking";
import { fakeTrpcWrapper, invalidatedPaths, type InvalidateSpy } from "../../../helpers/trpc-fake";

const status: { data: { configured: boolean; connected: boolean; reconnectRequired?: boolean } | undefined } = { data: undefined };
const book = { mutate: vi.fn(), isPending: false, error: null as { message: string } | null };
let onSettled: (() => void) | undefined;
/** Spion på QueryClientens invalideringar i senaste renderingen. */
let invalidate: InvalidateSpy = { mock: { calls: [] } };

/** Renderar under den nya tRPC-bindningen (inga anrop väntas: bokningen är mockad). */
function render(ui: ReactElement): RenderResult {
  const { wrapper, queryClient } = fakeTrpcWrapper({});
  invalidate = vi.spyOn(queryClient, "invalidateQueries");
  return rtlRender(ui, { wrapper });
}
vi.mock("@/lib/client/backend/server-ledger", () => ({
  useLedgerStatus: () => status,
  useBookInvoice: (_id: string, onDone: () => void) => { onSettled = onDone; return book; },
}));

const ID = "0190a3f0-0000-7000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  status.data = { configured: true, connected: true };
  book.isPending = false;
  book.error = null;
});

describe("LedgerBooking", () => {
  it("bokförd faktura visar verifikatet", () => {
    render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef="A/12" payments={[]} />);
    expect(screen.getByText(/Bokförd i Fortnox \(verifikat A\/12\)/)).toBeInTheDocument();
  });

  it("utan ansluten integration syns ingen knapp", () => {
    status.data = { configured: true, connected: false };
    const { container } = render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef={null} payments={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("anslutningen måste göras om: ingen bokför-knapp (#1816)", () => {
    status.data = { configured: true, connected: false, reconnectRequired: true };
    render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef={null} payments={[]} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("utkast kan inte bokföras", () => {
    const { container } = render(<LedgerBooking invoiceId={ID} status="DRAFT" ledgerRef={null} payments={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("knappen bokför och laddar om fakturan", () => {
    render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef={null} payments={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Bokför i Fortnox" }));
    expect(book.mutate).toHaveBeenCalled();
    onSettled?.();
    expect(invalidatedPaths(invalidate)).toEqual([`invoice.getById {"id":"${ID}"}`]);
  });

  it("pågående och fel visas", () => {
    book.isPending = true;
    book.error = { message: "Fortnox 400" };
    render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef={null} payments={[]} />);
    expect(screen.getByRole("button", { name: "Bokför…" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Kunde inte bokföra: Fortnox 400");
  });

  it("bokförd faktura med nya betalningar: status + knapp för betalningarna", () => {
    render(<LedgerBooking invoiceId={ID} status="PAID" ledgerRef="A/12" payments={[{ fortnoxId: "A/13" }, { fortnoxId: null }, {}]} />);
    expect(screen.getByText(/verifikat A\/12\) · 1 betalning bokförd$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bokför 2 betalningar i Fortnox" })).toBeInTheDocument();
  });

  it("en betalning med bara ledgerRef räknas som bokförd (#1931)", () => {
    render(<LedgerBooking invoiceId={ID} status="PAID" ledgerRef="A/12" payments={[{ ledgerRef: "A/13" }]} />);
    expect(screen.getByText(/verifikat A\/12\) · 1 betalning bokförd$/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("en ny betalning: singular", () => {
    render(<LedgerBooking invoiceId={ID} status="SENT" ledgerRef="A/12" payments={[{ ledgerRef: null }]} />);
    expect(screen.getByRole("button", { name: "Bokför 1 betalning i Fortnox" })).toBeInTheDocument();
  });

  it("allt bokfört: flera betalningar i plural, ingen knapp", () => {
    render(<LedgerBooking invoiceId={ID} status="PAID" ledgerRef="A/12" payments={[{ ledgerRef: "A/13" }, { ledgerRef: "A/14" }]} />);
    expect(screen.getByText(/2 betalningar bokförda/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("felet syns även när fakturan inte längre är bokförbar", () => {
    book.error = { message: "Bara utställda fakturor kan bokföras" };
    render(<LedgerBooking invoiceId={ID} status="DRAFT" ledgerRef={null} payments={[]} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Bara utställda fakturor");
  });
});
