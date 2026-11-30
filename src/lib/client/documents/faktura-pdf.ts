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
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import type { DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { templateSourceFor } from "@/lib/shared/documents/templates/standard";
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

/** Byråns fakturamall (`documentTemplate.forEngineKey`), eller `null` = standardmallen. */
export type AgencyTemplate = { content: string } | null;

/** Den ritade fakturan, och om standardmallen fick ersätta byråns mall. */
export interface FakturaPdf {
  bytes: Uint8Array;
  fallback: boolean;
}

/**
 * Rita fakturan med byråns mall, annars standardmallen. Går byråns mall inte
 * att rita (`LayoutError`, där även Handlebars-fel hamnar) ritas standardmallen
 * med samma vy, så beloppen är desamma, och `fallback` blir `true`.
 */
export async function renderAgencyFakturaPdf(view: FakturaView, date: Date, agency: AgencyTemplate): Promise<FakturaPdf> {
  try {
    return { bytes: await renderFakturaPdf(view, templateSourceFor("FAKTURA", agency), date), fallback: false };
  } catch (error) {
    if (!agency || !(error instanceof LayoutError)) throw error;
    return { bytes: await renderFakturaPdf(view, templateSourceFor("FAKTURA", null), date), fallback: true };
  }
}
