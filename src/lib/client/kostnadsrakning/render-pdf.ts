"use client";

/**
 * `renderKostnadsrakningPdf` — kostnadsräkningens PDF ur en mall i
 * dokumentmotorn (ADR 0042, #2315), i webbläsaren och offline (ADR 0016).
 *
 * Mallen ritar dokumentvyn (`result.document`, `buildKrDocument`) som den är:
 * standardmallen `KOSTNADSRAKNING` (`templates/kostnadsrakning.ts`) ger samma
 * dokument som den tidigare ritkoden (de gyllene testerna), och byråns egen
 * kostnadsräkningsmall ritas med `renderAgencyKostnadsrakningPdf`. Bilderna
 * mallen når: `logo` (brevhuvudet) och `seal` (märket i sidfoten).
 */

import { renderWithAgencyTemplate, type AgencyPdf, type AgencyTemplate } from "@/lib/client/documents/agency-template";
import { renderDocumentPdf } from "@/lib/client/documents/render-document";
import type { KostnadsrakningResult } from "@/lib/shared/billing/kostnadsrakning";
import type { DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { templateSourceFor } from "@/lib/shared/documents/templates/standard";
import type { OrgImage } from "@/lib/shared/org-image";
import { embedOrgImage } from "./pdf-writer";

/** Det kostnadsräkningen ritas ur. */
export interface RenderInput {
  result: KostnadsrakningResult;
}

/** PDF:ens datum när inget anges (tester): epoken, aldrig klockan (#2313). */
const UNDATED = new Date(0);

/**
 * Loggan om den går att bädda in, annars `null` — så att brevhuvudet visar
 * byråns namn i stället för en tom yta, som det alltid gjort.
 */
async function readableLogo(logo: OrgImage | null): Promise<OrgImage | null> {
  if (!logo) return null;
  const { PDFDocument } = await import("pdf-lib");
  return (await embedOrgImage(await PDFDocument.create(), logo, 1, 1)) ? logo : null;
}

/** Rendera kostnadsräkningen till PDF med mallen `source` (standardmallen om den utelämnas). */
export async function renderKostnadsrakningPdf(
  input: RenderInput,
  source: DocumentTemplateSource = templateSourceFor("KOSTNADSRAKNING", null),
  date: Date = UNDATED,
): Promise<Uint8Array> {
  const doc = input.result.document;
  const logo = await readableLogo(doc.logo);
  return renderDocumentPdf({ source, context: { ...doc, logo }, images: { logo, seal: doc.footerSeal }, date, textMode: "typographic" });
}

/**
 * Rita kostnadsräkningen med byråns mall, annars standardmallen
 * (`renderWithAgencyTemplate`): går byråns mall inte att rita blir `fallback` `true`.
 * `date` är kostnadsräkningens datum (yrkandet).
 */
export function renderAgencyKostnadsrakningPdf(input: RenderInput, date: Date, agency: AgencyTemplate): Promise<AgencyPdf> {
  return renderWithAgencyTemplate("KOSTNADSRAKNING", agency, (source) => renderKostnadsrakningPdf(input, source, date));
}
