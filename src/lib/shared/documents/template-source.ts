/**
 * En dokumentmall (ADR 0042): Handlebars-mallen och de partials den använder.
 * Det här är sömmen där fas 2 laddar byråns egen mall (Mallar-vyn) i stället
 * för standardmallen — renderaren tar emot vilken `DocumentTemplateSource` som
 * helst.
 */

import type { DocumentEngineKey, TemplateMarkup } from "@/lib/shared/schemas/enums";

/** En Handlebars-mall som ger layoutmarkering, med sina partials (`{{> namn}}`). */
export interface DocumentTemplateSource {
  template: string;
  partials: Readonly<Record<string, string>>;
}

/**
 * Platshållarna för sidnummer. Hjälpfunktionerna `{{pageNumber}}` och
 * `{{pageCount}}` skriver dem; renderaren ersätter dem i sidhuvud och sidfot när
 * sidantalet är känt. Tecken ur Unicodes privata område, så de aldrig krockar
 * med text ur ett ärende.
 */
export const PAGE_NUMBER_TOKEN = "";
export const PAGE_COUNT_TOKEN = "";

/**
 * Språket en sparad mall är skriven i (#2407, ADR 0042, tillägget 2026-12-08):
 * en motormall (`engineKey` satt) och en mall med `markup = LAYOUT` är
 * layoutspråket, allt annat är HTML.
 */
export function templateMarkup(t: { engineKey?: DocumentEngineKey | null | undefined; markup?: TemplateMarkup | null | undefined }): TemplateMarkup {
  return t.engineKey || t.markup === "LAYOUT" ? "LAYOUT" : "HTML";
}

/** Sorten en mall i Dokumentmallar gäller (#2410): ett motordokument eller ett ärendedokument. */
export type TemplateKind = DocumentEngineKey | "ARENDEDOKUMENT";

/** Mallens sort: motordokumentet den gäller, annars ett ärendedokument. */
export function templateKind(t: { engineKey?: DocumentEngineKey | null | undefined }): TemplateKind {
  return t.engineKey ?? "ARENDEDOKUMENT";
}
