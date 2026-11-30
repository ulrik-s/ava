/**
 * Fakturasidans typer (#2320), delade av `_client.tsx` och
 * `_invoice-spec-cards.tsx`. Härleds direkt ur router-outputen
 * (`invoice.getById` bär riktiga branded-typer hela vägen, #562).
 */

import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/lib/server/routers/_app";
import type { InvoiceLedgerView } from "@/lib/shared/billing/invoice-detail-ledger";

/** Fakturan som fakturasidan visar. */
export type Inv = NonNullable<inferRouterOutputs<AppRouter>["invoice"]["getById"]>;
/** Ett acontoavdrag på en slutfaktura. */
export type AccontoDeductionRow = Inv["accontoDeductions"][number];
/** En avskrivning (konstaterad kundförlust). */
export type WriteOffRow = Inv["writeOffs"][number];
/** Kundfordringen (ADR 0007) med fakturans egna rader. */
export type LedgerView = InvoiceLedgerView<WriteOffRow, AccontoDeductionRow>;
