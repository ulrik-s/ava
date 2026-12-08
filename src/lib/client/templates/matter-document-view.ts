/**
 * `MatterDocumentView` — kontexten för ärendedokumenten i dokumentmotorn
 * (#2407, ADR 0042, tillägget 2026-12-08, beslut 2): HTML-mallarnas
 * `TemplateContext` oförändrad, så att befintliga variabler gäller, plus
 * brevfälten som delarna `brevhuvud` och `sidfot` läser. Brevfälten byggs med
 * fakturans funktioner, så att brevhuvud och sidfot ser likadana ut i alla
 * dokument. Vy-modellen ändras bara additivt (ADR 0042, tillägget 2026-11-29 §4).
 */

import { footerFields, postalAddressLines, type FakturaLetterFields } from "@/lib/client/kostnadsrakning/faktura-letter-view";
import { fakturaOrgMeta } from "@/lib/client/kostnadsrakning/faktura-org-meta";
import type { OrgImage } from "@/lib/shared/org-image";
import { buildTemplateContext, type BuildTemplateContextInput, type TemplateContext } from "./build-template-context";

/** Ärendedokumentets kontext. Tom sträng eller `null` = uppgiften saknas. */
export type MatterDocumentView = TemplateContext
  & Pick<FakturaLetterFields, "recipientLines" | "footerSeal" | "organizationPhone" | "organizationWebsite" | "organizationBankgiro" | "organizationVatNumber">
  & {
    /** Byråns logga i brevhuvudet; null → byråns namn i stället. */
    logo: OrgImage | null;
    organizationName: string;
  };

/** Mottagarens namn och postadress i fönsterkuvertet; tomt utan mottagare. */
function recipientLines(recipient: TemplateContext["recipient"]): string[] {
  return recipient ? [recipient.name, ...postalAddressLines(recipient.address)] : [];
}

/** Ärendedokumentets kontext ur samma indata som HTML-mallarnas. */
export function buildMatterDocumentView(input: BuildTemplateContextInput): MatterDocumentView {
  const context = buildTemplateContext(input);
  const org = fakturaOrgMeta(input.organization);
  return {
    ...context,
    logo: org.organizationLogo ?? null,
    organizationName: org.organizationName ?? "",
    recipientLines: recipientLines(context.recipient),
    ...footerFields(org),
  };
}
