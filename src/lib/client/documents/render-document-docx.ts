"use client";

/**
 * `renderDocumentDocx` — dokumentmotorns ingång för Word (ADR 0042, tillägget
 * för #2406), som `renderDocumentPdf`:
 *
 *   Handlebars-mall + kontext → layoutmarkering → validerat layoutträd → .docx
 *
 * Samma indata som PDF:en (mall, kontext, bilder, datum). Texten skrivs med
 * full Unicode, så `textMode` gäller bara PDF:en.
 */

import { drawLayoutDocx } from "@/lib/shared/documents/docx/draw-layout-docx";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { compileDocumentMarkup } from "./compile-template";
import type { RenderDocumentInput } from "./render-document";

/** Rendera en dokumentmall till .docx. Fel i mallen blir `LayoutError` med rad och element. */
export function renderDocumentDocx(input: RenderDocumentInput): Uint8Array {
  return drawLayoutDocx(buildLayout(compileDocumentMarkup(input.source, input.context, { strict: input.strict ?? true })), input.images, input.date);
}
