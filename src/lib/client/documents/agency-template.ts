"use client";

/**
 * Byråns mall för ett motordokument, med standardmallen som reserv (ADR 0042,
 * tillägget 2026-11-29, punkt 5). Fakturan (#2313) och kostnadsräkningen
 * (#2315) ritas med byråns huvudmall när byrån har en
 * (`documentTemplate.forEngineKey`) och med AVA:s standardmall annars, eller
 * när byråns mall inte går att rita.
 */

import { LayoutError } from "@/lib/shared/documents/markup-parser";
import type { DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { templateSourceFor } from "@/lib/shared/documents/templates/standard";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";

/** Byråns mall (`documentTemplate.forEngineKey`), eller `null` = standardmallen. */
export type AgencyTemplate = { content: string } | null;

/** Det ritade dokumentet, och om standardmallen fick ersätta byråns mall. */
export interface AgencyPdf {
  bytes: Uint8Array;
  fallback: boolean;
}

/**
 * Rita med byråns mall, annars standardmallen. Går byråns mall inte att rita
 * (`LayoutError`, där även Handlebars-fel hamnar) ritas standardmallen ur
 * samma vy, så beloppen är desamma, och `fallback` blir `true`.
 */
export async function renderWithAgencyTemplate(
  key: DocumentEngineKey,
  agency: AgencyTemplate,
  render: (source: DocumentTemplateSource) => Promise<Uint8Array>,
): Promise<AgencyPdf> {
  try {
    return { bytes: await render(templateSourceFor(key, agency)), fallback: false };
  } catch (error) {
    if (!agency || !(error instanceof LayoutError)) throw error;
    return { bytes: await render(templateSourceFor(key, null)), fallback: true };
  }
}
