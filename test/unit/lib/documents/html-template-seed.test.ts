/**
 * Seedens tidigare HTML-mallar (#2408): varje mall görs om till layoutspråket
 * och ritas till PDF och Word ur ärendedokumentets exempel, utan fel.
 */
import { describe, it, expect } from "vitest-compat";
import { arendedokumentInput } from "@/lib/client/documents/arendedokument-input";
import { renderDocumentDocx } from "@/lib/client/documents/render-document-docx";
import { arendedokumentExampleView, renderArendedokumentExample } from "@/lib/client/documents/template-examples";
import { layoutTemplateFromHtml } from "@/lib/shared/documents/html-template-to-layout";
import { zipText } from "../../../helpers/docx-zip";

/** Seedens HTML-mallar som de stod före #2409. */
const SEED_HTML: ReadonlyArray<[string, string]> = [
  ["Fullmakt", "<h1>Fullmakt</h1><p>{{klient.name}} ger härmed {{generatedBy.name}} rätt att företräda mig i ärende {{matter.matterNumber}}.</p>"],
  ["Stämningsansökan", "<h1>Stämningsansökan</h1><p>Mål nr: {{matter.matterNumber}}</p>"],
  ["Avtal", "<h1>Avtal</h1>"],
  ["Förlikningsavtal", "<h1>Förlikningsavtal</h1>"],
  ["Besvärsskrivelse", "<h1>Överklagan</h1>"],
];

describe("seedens HTML-mallar i motorn", () => {
  for (const [name, html] of SEED_HTML) {
    it(`${name}: görs om och ritas till PDF och Word`, async () => {
      const converted = layoutTemplateFromHtml(name, html);
      if (!converted.ok) throw new Error(converted.reason);
      const pdf = await renderArendedokumentExample(converted.markup);
      expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
      const docx = renderDocumentDocx(arendedokumentInput(converted.markup, arendedokumentExampleView(), new Date(0), true));
      const xml = zipText(docx, "word/document.xml");
      expect(xml).toContain(`>${/<h1>(.*?)<\/h1>/.exec(html)?.[1] ?? "?"}</w:t>`);
      if (html.includes("matterNumber")) expect(xml).toContain("2026-0001");
    });
  }
});
