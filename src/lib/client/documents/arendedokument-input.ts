"use client";

/**
 * Det ett ärendedokument ritas ur (#2407, #2409): huvudmallen med
 * ärendedokumentens delar, `MatterDocumentView` som kontext, byråns logga och
 * sigill som bilderna, och typografisk text. Samma indata för förhandsgranskningen
 * (strikt) och för "Skapa nytt dokument" (inte strikt), i PDF och Word.
 */

import type { MatterDocumentView } from "@/lib/client/templates/matter-document-view";
import { ARENDEDOKUMENT_PARTIALS } from "@/lib/shared/documents/templates/arendedokument";
import type { RenderDocumentInput } from "./render-document";

/** Ärendedokumentets indata till `renderDocumentPdf` och `renderDocumentDocx`. */
export function arendedokumentInput(template: string, view: MatterDocumentView, date: Date, strict: boolean): RenderDocumentInput {
  return {
    source: { template, partials: ARENDEDOKUMENT_PARTIALS }, context: view,
    images: { logo: view.logo, seal: view.footerSeal }, date, textMode: "typographic", strict,
  };
}
