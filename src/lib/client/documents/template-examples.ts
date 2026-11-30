"use client";

/**
 * Exemplen som mallredigeraren förhandsgranskar motordokumenten med (#2314,
 * ADR 0042). Fasta, påhittade uppgifter: inga riktiga namn eller nummer, och
 * samma exempel ger alltid samma PDF. Exemplet fyller i varje fält som
 * redigerarens variabellista visar (`template-variables.test.ts`).
 */

import { buildFakturaView, type FakturaView } from "@/lib/client/kostnadsrakning/faktura-template";
import { buildInvoiceSpecification } from "@/lib/shared/billing/invoice-specification";
import type { DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { templateSourceFor } from "@/lib/shared/documents/templates/standard";
import { orgImageSchema } from "@/lib/shared/org-image";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";
import { asId } from "@/lib/shared/schemas/ids";
import { renderFakturaPdf } from "./faktura-pdf";

/** En 1×1 px PNG som logga och sigill, så att bildfälten syns i exemplet. */
const EXAMPLE_IMAGE = orgImageSchema.parse(
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
);

/** Fakturan i exemplet: arbete, tidsspillan och utlägg, med ett avdraget aconto. */
export function fakturaExampleView(): FakturaView {
  return buildFakturaView({
    invoice: {
      id: asId<"InvoiceId">("exempel"), amount: 768_750, vatOre: 153_750, invoiceNumber: "F-2026-0001",
      ocrReference: "202600017", invoiceDate: "2026-06-30", dueDate: "2026-07-30", invoiceType: "FINAL",
      amountRounding: "KRONOR",
    },
    recipient: "Exempelklient AB",
    meta: {
      matterNumber: "2026-0001", matterTitle: "Exempelärendet", clientName: "Exempelklient AB",
      recipientAddress: "Exempelgatan 1\n123 45 Exempelstad", organizationName: "Advokatbyrån Exempel AB",
      organizationOrgNumber: "556000-0000", organizationPhone: "08-000 000 00",
      organizationWebsite: "https://www.exempel.se/", organizationBankgiro: "000-0000",
      organizationLogo: EXAMPLE_IMAGE, organizationFooterSeal: EXAMPLE_IMAGE,
    },
    spec: buildInvoiceSpecification({
      timeLines: [
        { date: "2026-05-02", description: "Genomgång av handlingar", minutes: 150, amountOre: 375_000, kind: "ARBETE" },
        { date: "2026-05-04", description: "Restid till tingsrätten", minutes: 90, amountOre: 150_000, kind: "TIDSSPILLAN" },
      ],
      expenseLines: [{ date: "2026-05-04", description: "Tågbiljett t/r", netOre: 90_000, grossOre: 112_500 }],
      rounding: "KRONOR", payableOre: 768_750,
      deductions: [{ invoiceNumber: "F-2026-0000", date: "2026-04-01", amountOre: 200_000 }],
    }),
  });
}

/** Exemplets dokumentdatum: fakturadagen, aldrig klockan. */
const EXAMPLE_DATE = new Date("2026-06-30T00:00:00Z");

/** Hur varje motordokument ritas ur sitt exempel. */
const EXAMPLE_RENDERERS: Readonly<Record<DocumentEngineKey, (source: DocumentTemplateSource) => Promise<Uint8Array>>> = {
  FAKTURA: (source) => renderFakturaPdf(fakturaExampleView(), source, EXAMPLE_DATE),
};

/**
 * Rita byråns huvudmall `content` för motordokumentet `key` ur exemplet, med
 * standardmallens delar (`templateSourceFor`). Ett fel i mallen kastar
 * `LayoutError` med rad och element.
 */
export function renderTemplateExample(key: DocumentEngineKey, content: string): Promise<Uint8Array> {
  return EXAMPLE_RENDERERS[key](templateSourceFor(key, { content }));
}
