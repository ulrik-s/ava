"use client";

/**
 * `renderFakturaPdf` — fakturans PDF ur en mall (ADR 0042, #2251). Fakturans
 * enda format: dokumentet som arkiveras i ärendet, bilagan som mejlas och
 * demons fakturor ritas alla här, ur samma vy-modell (`buildFakturaView`), så
 * de kan aldrig visa olika belopp.
 *
 * `renderAgencyFakturaPdf` (#2313) ritar med byråns fakturamall när den har en
 * (`templateSourceFor`, #2312), och med AVA:s standardmall annars eller när
 * byråns mall inte går att rita (ADR 0042, tillägget 2026-11-29). Bilderna
 * mallen når: `logo` (loggan i brevhuvudet) och `seal` (sigillet i sidfoten).
 */

import type { FakturaView } from "@/lib/client/kostnadsrakning/faktura-template";
import type { DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { templateSourceFor } from "@/lib/shared/documents/templates/standard";
import { renderWithAgencyTemplate, type AgencyPdf, type AgencyTemplate } from "./agency-template";
import { renderDocumentPdf } from "./render-document";

/** PDF:ens datum när inget anges (tester): epoken, aldrig klockan (#2313). */
const UNDATED = new Date(0);

/** Rendera fakturan till PDF med mallen `source` (standardmallen om den utelämnas). */
export function renderFakturaPdf(
  view: FakturaView,
  source: DocumentTemplateSource = templateSourceFor("FAKTURA", null),
  date: Date = UNDATED,
): Promise<Uint8Array> {
  return renderDocumentPdf({ source, context: view, images: { logo: view.logo, seal: view.footerSeal }, date });
}

/** Fakturadokumentets datum: fakturadagen, och i dag för en faktura utan (som `buildFakturaView`). */
export function fakturaPdfDate(invoiceDate: string | Date | null | undefined): Date {
  return new Date(invoiceDate || Date.now());
}

/**
 * Rita fakturan med byråns mall, annars standardmallen (`renderWithAgencyTemplate`):
 * går byråns mall inte att rita blir `fallback` `true`.
 */
export function renderAgencyFakturaPdf(view: FakturaView, date: Date, agency: AgencyTemplate): Promise<AgencyPdf> {
  return renderWithAgencyTemplate("FAKTURA", agency, (source) => renderFakturaPdf(view, source, date));
}
