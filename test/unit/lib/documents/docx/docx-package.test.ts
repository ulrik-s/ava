/**
 * Paketet `drawLayoutDocx` skriver (#2406): varje del är välformad XML,
 * `[Content_Types].xml` och relationerna täcker varje del, samma indata ger
 * samma bytes och `docProps/core.xml` dateras med dokumentets datum. Och
 * ingången `renderDocumentDocx`: mall → .docx, fel i mallen → `LayoutError`.
 */
import { describe, it, expect } from "vitest-compat";
import { renderDocumentDocx } from "@/lib/client/documents/render-document-docx";
import { drawLayoutDocx } from "@/lib/shared/documents/docx/draw-layout-docx";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { readZip, zipText } from "../../../../helpers/docx-zip";
import { TINY_JPEG, TINY_PNG } from "../../../../helpers/tiny-images";

const MARKUP = `<document width="600" height="800" margin="50" title="Brev &amp; svar" subject="Ärende">
  <page-header pages="first" top="20"><image src="logo" width="50" height="50"/></page-header>
  <page-header pages="rest" top="20"><text>Fortsättning</text></page-header>
  <page-footer top="770"><block x="50" top="770" width="80"><image src="seal" width="80" height="40"/></block><text>Sidfot</text></page-footer>
  <image src="logo" width="40" height="40"/>
  <text>Brödtext</text>
  <table><col width="*"/><row><cell>a</cell></row></table>
</document>`;

const DATE = new Date("2026-06-30T12:34:56.789Z");
const build = (): Uint8Array => drawLayoutDocx(buildLayout(MARKUP), { logo: TINY_PNG, seal: TINY_JPEG }, DATE);

/** Attributet `name` för varje element som matchar `selector`. */
function attrs(xml: string, selector: string, name: string): string[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return [...doc.querySelectorAll(selector)].map((el) => el.getAttribute(name) ?? "");
}

describe("drawLayoutDocx — paketet", () => {
  it("varje XML-del är välformad", () => {
    for (const [name, bytes] of readZip(build())) {
      if (!/\.(xml|rels)$/.test(name)) continue;
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
      expect({ name, errors: doc.getElementsByTagName("parsererror").length }).toEqual({ name, errors: 0 });
    }
  });

  it("[Content_Types].xml täcker varje del i paketet", () => {
    const bytes = build();
    const types = zipText(bytes, "[Content_Types].xml");
    const overrides = new Set(attrs(types, "Override", "PartName"));
    const defaults = new Set(attrs(types, "Default", "Extension"));
    for (const name of readZip(bytes).keys()) {
      const covered = overrides.has(`/${name}`) || defaults.has(name.slice(name.lastIndexOf(".") + 1));
      expect({ name, covered }).toEqual({ name, covered: true });
    }
    expect(overrides).toEqual(new Set(["/word/document.xml", "/word/header1.xml", "/word/header2.xml", "/word/footer1.xml", "/word/footer2.xml", "/docProps/core.xml"]));
  });

  it("relationerna pekar på varje del, och varje mål finns", () => {
    const bytes = build();
    const files = readZip(bytes);
    const target = (base: string, t: string): string => (base ? `${base}/${t}` : t);
    const targets = [
      ...attrs(zipText(bytes, "_rels/.rels"), "Relationship", "Target").map((t) => target("", t)),
      ...[...files.keys()].filter((n) => n.startsWith("word/_rels/")).flatMap((n) => attrs(zipText(bytes, n), "Relationship", "Target").map((t) => target("word", t))),
    ];
    for (const t of targets) expect({ t, exists: files.has(t) }).toEqual({ t, exists: true });
    const parts = [...files.keys()].filter((n) => n !== "[Content_Types].xml" && !n.includes("_rels/"));
    for (const p of parts) expect({ p, related: targets.includes(p) }).toEqual({ p, related: true });
  });

  it("sidhuvudet med bara en bild och sidfoten med en bild får egna relationsfiler; övriga delar inga", () => {
    const names = [...readZip(build()).keys()].filter((n) => n.startsWith("word/_rels/"));
    expect(names).toEqual(["word/_rels/document.xml.rels", "word/_rels/header1.xml.rels", "word/_rels/footer1.xml.rels", "word/_rels/footer2.xml.rels"]);
  });

  it("samma indata ger samma bytes", () => {
    expect(Array.from(build())).toEqual(Array.from(build()));
  });

  it("docProps/core.xml: titel, ämne och dokumentets datum (inte klockan)", () => {
    const core = zipText(build(), "docProps/core.xml");
    expect(core).toContain("<dc:title>Brev &amp; svar</dc:title><dc:subject>Ärende</dc:subject><dc:creator>AVA</dc:creator>");
    expect(core).toContain('<dcterms:created xsi:type="dcterms:W3CDTF">2026-06-30T12:34:56Z</dcterms:created>');
    expect(core).toContain('<dcterms:modified xsi:type="dcterms:W3CDTF">2026-06-30T12:34:56Z</dcterms:modified>');
  });

  it("AVA:s egen DOCX-läsare (mammoth) läser texten", async () => {
    const mammoth = await import("mammoth");
    const text = (await mammoth.extractRawText({ buffer: Buffer.from(build()) })).value;
    expect(text).toContain("Brödtext");
    expect(text).toContain("a");
  });
});

describe("renderDocumentDocx", () => {
  it("ger en .docx ur en motormall med kontext och bilder", () => {
    const bytes = renderDocumentDocx({
      source: { template: `<document size="A4">{{> hälsning}}<image src="logo" width="20" height="20"/></document>`, partials: { "hälsning": "<text>Hej {{namn}}!</text>" } },
      context: { namn: "Åsa & Co" }, images: { logo: TINY_PNG }, date: DATE,
    });
    expect(zipText(bytes, "word/document.xml")).toContain(">Hej Åsa &amp; Co!</w:t>");
    expect(readZip(bytes).has("word/media/image1.png")).toBe(true);
  });

  it("ett fel i mallen är ett LayoutError", () => {
    expect(() => renderDocumentDocx({ source: { template: "<document><okänt/></document>", partials: {} }, context: {}, images: {}, date: DATE })).toThrow(LayoutError);
  });
});
