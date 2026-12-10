"use client";

/**
 * Raden under en mall i Dokumentmallar som fortfarande är HTML (#2410):
 * uppstartsfyllningen gör om byråernas HTML-mallar till layoutspråket, och det
 * som står kvar kunde inte göras om. Orsaken räknas fram ur mallens innehåll
 * (listan är smal, så innehållet hämtas med `documentTemplate.getById`).
 */

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/lib/client/trpc";
import { layoutTemplateFromHtml, notConvertedText } from "@/lib/shared/documents/html-template-to-layout";
import type { DocumentTemplateId } from "@/lib/shared/schemas/ids";

/** "Skriven i HTML och kunde inte göras om automatiskt (orsak) …", eller inget när mallen går att göra om. */
export function HtmlTemplateNote({ id }: { id: DocumentTemplateId }) {
  const t = useTRPC();
  const template = useQuery(t.documentTemplate.getById.queryOptions({ id }));
  if (!template.data) return null;
  const conversion = layoutTemplateFromHtml(template.data.name, template.data.content);
  if (conversion.ok) return null;
  return (
    <span className="block text-xs text-amber-700">
      {notConvertedText(conversion.reason)} Öppna den för att skriva om den.
    </span>
  );
}
