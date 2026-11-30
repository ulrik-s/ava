/**
 * AVA:s standardmallar per motordokument (#2312, ADR 0042 med tillägget
 * 2026-11-29). Varje sort har en mall och en version; byrån kan kopiera
 * standardmallen och ändra huvudmallen, men delarna (partials) följer alltid AVA.
 * Ett nytt motordokument blir en ny nyckel i `DOCUMENT_ENGINE_KEY_LABELS` och en
 * rad här.
 */

import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";
import type { DocumentTemplateSource } from "../template-source";
import { FAKTURA_BREV_TEMPLATE } from "./faktura-brev";
import { KOSTNADSRAKNING_TEMPLATE } from "./kostnadsrakning";

/** En standardmall: namnet i Dokumentmallar, versionen och källan. */
export interface StandardTemplate {
  name: string;
  version: number;
  source: DocumentTemplateSource;
}

/** Standardmallen för varje motordokument. */
export const STANDARD_TEMPLATES: Readonly<Record<DocumentEngineKey, StandardTemplate>> = {
  FAKTURA: { name: "Faktura", version: 1, source: FAKTURA_BREV_TEMPLATE },
  KOSTNADSRAKNING: { name: "Kostnadsräkning", version: 1, source: KOSTNADSRAKNING_TEMPLATE },
};

/**
 * Källan att rita ett motordokument med: byråns huvudmall om den har en, med
 * standardmallens delar, och annars standardmallen.
 */
export function templateSourceFor(
  key: DocumentEngineKey,
  agencyTemplate: { content: string } | null,
): DocumentTemplateSource {
  const standard = STANDARD_TEMPLATES[key].source;
  return agencyTemplate ? { template: agencyTemplate.content, partials: standard.partials } : standard;
}
