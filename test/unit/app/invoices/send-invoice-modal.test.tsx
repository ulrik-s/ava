/**
 * Test för SendInvoiceModal (#179) — manuellt fakturautskick via helper/nedladdning
 * + explicit "skickad"-bekräftelse som registrerar dispatch.
 */

import { render as rtlRender, screen, fireEvent, waitFor, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";

import { SendInvoiceModal } from "@/app/invoices/[id]/_send-invoice-modal";
import { asId } from "@/lib/shared/schemas/ids";
import { fakeTrpcWrapper } from "../../../helpers/trpc-fake";

const recordMutate = vi.fn((_input: unknown) => ({}));
const queueMutate = vi.fn((_input: unknown) => ({}));
const composeMail = vi.fn(async () => true);
const downloadBytes = vi.fn();
/** Fakturans renderare: byråns mall eller standardmallen, och om reserven användes (#2313). */
const renderFakturaPdf = vi.fn((_view: unknown, _date?: Date, _agency?: unknown) => Promise.resolve({ bytes: new Uint8Array([1, 2, 3]), fallback: false }));
const templateFetch = vi.fn((): Promise<{ content: string } | null> => Promise.resolve(null));
const specFetch = vi.fn(async () => null);
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const orgFetch = vi.fn(async (): Promise<unknown> => ({ name: "Byrå AB", orgNumber: "556677-8899", logo: LOGO }));
const templateInputs: unknown[] = [];
let helperVersion: string | undefined | null = "helper-v1.0.0";

/** Renderar under den nya tRPC-bindningen; utskicken lyckas direkt. */
function render(ui: ReactElement): RenderResult {
  const { wrapper } = fakeTrpcWrapper({
    // Bilagan hämtar fakturaspecifikationen (#938) …
    "billingRun.invoiceSpecification": () => specFetch(),
    // … och byråns namn/org.nr/logga till sidhuvudet (#1439).
    "organization.getSettings": () => orgFetch(),
    // … och byråns fakturamall (#2313).
    "documentTemplate.forEngineKey": (input) => { templateInputs.push(input); return templateFetch(); },
    "invoiceDispatch.recordManual": (input) => recordMutate(input),
    "invoiceDispatch.queue": (input) => queueMutate(input),
  });
  return rtlRender(ui, { wrapper });
}
vi.mock("@/lib/client/helper/use-helper", () => ({
  useHelper: () => ({ version: helperVersion, checked: true }),
  composeMailViaHelper: (...a: unknown[]) => composeMail(...a),
}));
vi.mock("@/lib/client/download-text", () => ({ downloadBytes: (...a: unknown[]) => downloadBytes(...a) }));
vi.mock("@/lib/client/documents/faktura-pdf", () => ({
  fakturaPdfDate: (d: string) => new Date(d),
  renderAgencyFakturaPdf: (view: unknown, date: Date, agency: unknown) => renderFakturaPdf(view, date, agency),
}));

const baseProps = {
  invoiceId: asId<"InvoiceId">("inv-1"),
  matterId: asId<"MatterId">("m-1"),
  invoiceNumber: "F-2026-0001",
  amount: 12_500,
  ocrReference: "1234567894",
  invoiceDate: "2026-06-13",
  matterNumber: "2026-0001",
  matterTitle: "Tvist",
  onClose: vi.fn(),
  onRecorded: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  templateInputs.length = 0;
  helperVersion = "helper-v1.0.0";
});

describe("SendInvoiceModal", () => {
  it("renderar rubrik + automatisk/manuell sektion", () => {
    render(<SendInvoiceModal {...baseProps} />);
    expect(screen.getByRole("heading", { name: /Skicka faktura/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Köa för automatiskt utskick/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Öppna i mailklient/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ladda ner PDF/i })).toBeInTheDocument();
  });

  it("automatiskt: köar utskick (server) med e-postkanal + mottagare (#392)", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.change(screen.getByPlaceholderText(/klient@/i), { target: { value: "k@x.se" } });
    fireEvent.click(screen.getByRole("button", { name: /Köa för automatiskt utskick/i }));
    await waitFor(() => expect(queueMutate).toHaveBeenCalled());
    expect(queueMutate.mock.calls[0]?.[0]).toMatchObject({ invoiceId: "inv-1", channel: "email", recipient: "k@x.se" });
    expect(baseProps.onRecorded).toHaveBeenCalled();
  });

  it("automatiskt: serverns fel visas, modalen står kvar", async () => {
    queueMutate.mockImplementationOnce(() => { throw new Error("SMTP saknas"); });
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.change(screen.getByPlaceholderText(/klient@/i), { target: { value: "k@x.se" } });
    fireEvent.click(screen.getByRole("button", { name: /Köa för automatiskt utskick/i }));
    expect(await screen.findByText("SMTP saknas")).toBeInTheDocument();
    expect(baseProps.onRecorded).not.toHaveBeenCalled();
  });

  it("bekräftelsen som servern nekar: felet visas, inget registrerat", async () => {
    recordMutate.mockImplementationOnce(() => { throw new Error("Nekad"); });
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Markera som skickad/i }));
    expect(await screen.findByText("Nekad")).toBeInTheDocument();
    expect(baseProps.onRecorded).not.toHaveBeenCalled();
  });

  it("automatiskt utan e-post → fel, ingen köning", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Köa för automatiskt utskick/i }));
    expect(await screen.findByText(/Ange mottagarens e-post/i)).toBeInTheDocument();
    expect(queueMutate).not.toHaveBeenCalled();
  });

  it("nedladdning genererar PDF + laddar ner, sedan visas bekräftelse", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalled());
    expect(renderFakturaPdf).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: /Markera som skickad/i })).toBeInTheDocument();
  });

  it("bilagan får byråns namn, org.nr och logga ur inställningarna (#1439)", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    await waitFor(() => expect(renderFakturaPdf).toHaveBeenCalled());
    expect(renderFakturaPdf.mock.calls[0]?.[0]).toMatchObject({ organizationName: "Byrå AB", organizationOrgNumber: "556677-8899", logo: LOGO });
  });

  it("bilagan för en markerad rådgivningsfaktura med annan text har dess rubrik och fotnot (#1934)", async () => {
    render(<SendInvoiceModal {...baseProps} invoiceType="STANDARD" purpose="RADGIVNING" notes="Rådgivning enligt överenskommelse" />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    await waitFor(() => expect(renderFakturaPdf).toHaveBeenCalled());
    const view = renderFakturaPdf.mock.calls[0]?.[0] as { heading: string; footnote: string };
    expect(view.heading).toBe("Rådgivningsfaktura");
    expect(view.footnote).toContain("ingår INTE i kostnadsräkningen till domstolen");
  });

  it("inställningarna går inte att hämta → bilagan skapas ändå, utan logga", async () => {
    orgFetch.mockRejectedValueOnce(new Error("offline"));
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalled());
    expect(renderFakturaPdf.mock.calls[0]?.[0]).toMatchObject({ organizationName: "", logo: null });
  });

  it("helper tillgänglig → öppnar mailklient (compose-mail), ingen nedladdning", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Öppna i mailklient/i }));
    await waitFor(() => expect(composeMail).toHaveBeenCalled());
    expect(downloadBytes).not.toHaveBeenCalled();
  });

  it("helper saknas → faller tillbaka på nedladdning", async () => {
    helperVersion = null;
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Öppna i mailklient/i }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalled());
    expect(composeMail).not.toHaveBeenCalled();
  });

  it("bekräftelse registrerar dispatch — kanal 'manual' utan e-post", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Markera som skickad/i }));
    await waitFor(() => expect(recordMutate).toHaveBeenCalled());
    expect(recordMutate.mock.calls[0]?.[0]).toMatchObject({ invoiceId: "inv-1", channel: "manual" });
    expect(baseProps.onRecorded).toHaveBeenCalled();
  });

  it("kanal 'email' när en e-postadress angetts", async () => {
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.change(screen.getByPlaceholderText(/klient@/i), { target: { value: "k@x.se" } });
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Markera som skickad/i }));
    await waitFor(() => expect(recordMutate).toHaveBeenCalled());
    expect(recordMutate.mock.calls[0]?.[0]).toMatchObject({ channel: "email", recipient: "k@x.se" });
  });

  it("bilagan ritas med byråns fakturamall och fakturadagen (#2313)", async () => {
    templateFetch.mockResolvedValueOnce({ content: "<document>byråns</document>" });
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Ladda ner PDF/i }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalled());
    expect(templateInputs).toEqual([{ key: "FAKTURA" }]);
    expect(renderFakturaPdf.mock.calls[0]?.[1]).toEqual(new Date("2026-06-13"));
    expect(renderFakturaPdf.mock.calls[0]?.[2]).toEqual({ content: "<document>byråns</document>" });
    expect(await screen.findByText("PDF:en laddades ner.")).toBeInTheDocument();
  });

  it("byråns mall gick inte att rita → standardmallens PDF bifogas och beskedet säger det (#2313)", async () => {
    renderFakturaPdf.mockResolvedValueOnce({ bytes: new Uint8Array([4]), fallback: true });
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Öppna i mailklient/i }));
    await waitFor(() => expect(composeMail).toHaveBeenCalled());
    expect(await screen.findByText(/^Byråns fakturamall kunde inte användas, så fakturan ritades med standardmallen\. Mailklienten öppnades/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Markera som skickad/i })).toBeInTheDocument();
  });

  it("reserven syns också när PDF:en laddas ner utan helper (#2313)", async () => {
    helperVersion = null;
    renderFakturaPdf.mockResolvedValueOnce({ bytes: new Uint8Array([4]), fallback: true });
    render(<SendInvoiceModal {...baseProps} />);
    fireEvent.click(screen.getByRole("button", { name: /Öppna i mailklient/i }));
    expect(await screen.findByText(/standardmallen\. Ingen helper hittades/)).toBeInTheDocument();
    expect(downloadBytes.mock.calls[0]?.[1]).toEqual(new Uint8Array([4]));
  });
});
