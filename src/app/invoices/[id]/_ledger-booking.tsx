"use client";

/**
 * Bokför fakturan och dess inbetalningar i byråns bokföringssystem (Fortnox,
 * #1172/#1173). Knappen syns när servern har en ansluten integration och det
 * finns något obokfört; allt bokfört visas med sitt verifikat.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useBookInvoice, useLedgerStatus } from "@/lib/client/backend/server-ledger";
import { useTRPC } from "@/lib/client/trpc";
import { isIssued } from "@/lib/shared/billing/invoice-state-machine";
import { type LedgerRefRow, ledgerRefOf } from "@/lib/shared/ledger-ref";
import type { InvoiceStatus } from "@/lib/shared/schemas/enums";
import { asId } from "@/lib/shared/schemas/ids";

interface Props {
  invoiceId: string;
  status: InvoiceStatus;
  ledgerRef: string | null | undefined;
  payments: ReadonlyArray<LedgerRefRow>;
}

/** Knapptext: hela fakturan, eller bara de nya betalningarna. */
function buttonLabel(invoiceBooked: boolean, pending: number): string {
  if (!invoiceBooked) return "Bokför i Fortnox";
  return pending === 1 ? "Bokför 1 betalning i Fortnox" : `Bokför ${pending} betalningar i Fortnox`;
}

function BookedLine({ ledgerRef, bookedPayments }: { ledgerRef: string; bookedPayments: number }) {
  return (
    <p className="mt-2 text-sm text-green-700">
      ✓ Bokförd i Fortnox (verifikat {ledgerRef}){bookedPayments > 0 && ` · ${bookedPayments} betalning${bookedPayments === 1 ? "" : "ar"} bokförd${bookedPayments === 1 ? "" : "a"}`}
    </p>
  );
}

/** Finns något att bokföra, och får fakturan bokföras? */
function shouldOfferBooking(connected: boolean, status: InvoiceStatus, invoiceBooked: boolean, pending: number): boolean {
  return connected && isIssued(status) && (!invoiceBooked || pending > 0);
}

export function LedgerBooking({ invoiceId, status, ledgerRef, payments }: Props) {
  const t = useTRPC(), queryClient = useQueryClient();
  const ledger = useLedgerStatus();
  // Även vid fel: fakturan kan vara bokförd fast en betalning fastnade.
  const book = useBookInvoice(asId<"InvoiceId">(invoiceId), () => { void queryClient.invalidateQueries(t.invoice.getById.queryFilter({ id: invoiceId })); });
  const pending = payments.filter((p) => ledgerRefOf(p) === null).length;
  const canBook = shouldOfferBooking(ledger.data?.connected === true, status, !!ledgerRef, pending);

  return (
    <>
      {ledgerRef && <BookedLine ledgerRef={ledgerRef} bookedPayments={payments.length - pending} />}
      {canBook && (
        <div className="mt-2">
          <button
            type="button"
            disabled={book.isPending}
            onClick={() => book.mutate()}
            className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
          >
            {book.isPending ? "Bokför…" : buttonLabel(!!ledgerRef, pending)}
          </button>
        </div>
      )}
      {/* Utanför knappens villkor: ett fel kan ändra fakturans läge så knappen döljs. */}
      {book.error && <p role="alert" className="mt-2 text-sm text-red-700">Kunde inte bokföra: {book.error.message}</p>}
    </>
  );
}
