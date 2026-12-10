/**
 * Ärendedokumenten i dokumentmotorn (#2407, ADR 0042, tillägget 2026-12-08,
 * beslut 2): brev, fullmakt och avtal som skapas ur ett ärende. Kontexten är
 * `MatterDocumentView` (`buildMatterDocumentView`): HTML-mallarnas variabler
 * plus brevfälten som delarna läser.
 *
 * - `arendedokument(namn, kropp)` — skelettet varje ärendedokument står i:
 *   `<document>` som fakturans (A4, Times, marginaler 20 mm), byråns
 *   brevhuvud med fönsteradressen, sidfoten på varje sida och flödet under
 *   fönstret. Titeln är mallens namn.
 * - `dokumentstilar` — rubrikernas stilar `rubrik1`–`rubrik3`.
 * - `ARENDEDOKUMENT_PARTIALS` — delarna: `stilar`, `brevhuvud` och `sidfot` ur
 *   `SHARED_PARTIALS` (de följer AVA, tillägget 2026-11-29 §3) och
 *   `dokumentstilar`.
 * - `ARENDEDOKUMENT_STANDARDMALLAR` — AVA:s standardmallar för ärendedokument.
 * - `NY_ARENDEDOKUMENTMALL` — det "Ny mall" i Dokumentmallar börjar med (#2410).
 */

import type { DocumentTemplateSource } from "../template-source";
import { SHARED_PARTIALS } from "./partials";

const DOKUMENTSTILAR = `
<style name="rubrik1" font="bold" size="16" leading="22"/>
<style name="rubrik2" font="bold" size="13" leading="18"/>
<style name="rubrik3" font="bold" size="11" leading="16"/>
`;

/** Delarna ett ärendedokument når med `{{> namn}}`. */
export const ARENDEDOKUMENT_PARTIALS: DocumentTemplateSource["partials"] = {
  ...SHARED_PARTIALS,
  dokumentstilar: DOKUMENTSTILAR,
};

/**
 * Ett ärendedokuments huvudmall: skelettet runt `kropp` (layoutmarkering). `namn`
 * är mallens namn och blir dokumentets titel; det skrivs in som det är.
 */
export function arendedokument(namn: string, kropp: string): string {
  return `
<document size="A4" margin-top="60" margin-right="20mm" margin-bottom="85" margin-left="20mm"
          font-family="times" title="${namn}">
{{> stilar}}
{{> dokumentstilar}}
{{> sidfot}}
{{> brevhuvud}}
<spacer height="155"/>
${kropp.trim()}
</document>
`;
}

/** En standardmall för ärendedokument: namnet och kategorin i Dokumentmallar, och huvudmallen. */
export interface ArendedokumentStandardmall {
  name: string;
  category: string;
  content: string;
}

/** En rubrik på nivå 1–3 (stilarna i `dokumentstilar`). */
export const rubrik = (text: string, niva: 1 | 2 | 3 = 1): string => `<text style="rubrik${niva}" space-after="8">${text}</text>`;
/** Ett stycke brödtext; `indent` (pt) drar in det, t.ex. för en punktlista. */
export const stycke = (text: string, indent = 0): string =>
  `<text size="11" leading="15"${indent > 0 ? ` indent="${indent}"` : ""} space-after="6">${text}</text>`;

/** Det "Ny mall" i Dokumentmallar börjar med (#2410): skelettet med en rubrik och ett stycke. */
export const NY_ARENDEDOKUMENTMALL = arendedokument("Nytt dokument",
  rubrik("{{matter.title}}") + stycke("Ärende {{matter.matterNumber}}, {{formatDate today}}"));

const standardmall = (name: string, category: string, kropp: string): ArendedokumentStandardmall =>
  ({ name, category, content: arendedokument(name, kropp) });

/** AVA:s standardmallar för ärendedokument, med seedens innehåll. */
export const ARENDEDOKUMENT_STANDARDMALLAR: readonly ArendedokumentStandardmall[] = [
  standardmall("Fullmakt", "Allmänt", rubrik("Fullmakt")
    + stycke("{{klient.name}} ger härmed {{generatedBy.name}} rätt att företräda mig i ärende {{matter.matterNumber}}.")),
  standardmall("Stämningsansökan", "Tvist", rubrik("Stämningsansökan") + stycke("Mål nr: {{matter.matterNumber}}")),
  standardmall("Avtal", "Avtal", rubrik("Avtal")),
  standardmall("Förlikningsavtal", "Tvist", rubrik("Förlikningsavtal")),
  standardmall("Besvärsskrivelse", "Förvaltning", rubrik("Överklagan")),
];
