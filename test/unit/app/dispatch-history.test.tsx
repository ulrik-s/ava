import { screen } from "@testing-library/react";
import { describe, it, expect } from "vitest-compat";
import { DispatchHistory } from "@/app/invoices/[id]/_dispatch-history";
import { asId } from "@/lib/shared/schemas/ids";
import { never } from "../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery } from "../../helpers/trpc-seeded";

const INVOICE_ID = asId<"InvoiceId">("inv-1");

/** Renderar historiken med `rows` i cachen för `invoiceDispatch.list`; utan rader laddar frågan. */
function renderHistory(rows?: unknown[]) {
  return renderWithSeededTrpc(<DispatchHistory invoiceId={INVOICE_ID} />, { "invoiceDispatch.list": never }, (t, qc) => {
    if (rows) seedQuery(qc, t.invoiceDispatch.list.queryKey({ invoiceId: INVOICE_ID }), rows);
  });
}

describe("DispatchHistory", () => {
  it("visar laddartext medan listan hämtas", () => {
    renderHistory();
    expect(screen.getByText(/Laddar/)).toBeTruthy();
  });

  it("visar tomt-läge när inga utskick finns", () => {
    renderHistory([]);
    expect(screen.getByText(/Inga utskick registrerade/)).toBeTruthy();
  });

  it("listar utskick med kanal, mottagare och status", () => {
    renderHistory([
      { id: "d-1", channel: "email", recipient: "klient@x.se", status: "sent", queuedAt: "2026-06-01T10:00:00Z" },
      { id: "d-2", channel: "kivra", recipient: "199001011234", status: "failed", queuedAt: "2026-06-02T10:00:00Z", error: "okänd mottagare" },
    ]);
    expect(screen.getByText(/klient@x\.se/)).toBeTruthy();
    expect(screen.getByText(/Skickad/)).toBeTruthy();
    expect(screen.getByText(/Misslyckad/)).toBeTruthy();
    expect(screen.getByText(/Kivra/)).toBeTruthy();
  });
});
