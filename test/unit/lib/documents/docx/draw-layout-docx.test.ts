/**
 * `drawLayoutDocx` per element (ADR 0042, tillägget för #2406): layoutträdet
 * blir WordprocessingML enligt översättningstabellen. Testerna läser
 * `word/document.xml` (och sidhuvud/sidfot) ur paketet.
 */
import { describe, it, expect } from "vitest-compat";
import { drawLayoutDocx } from "@/lib/shared/documents/docx/draw-layout-docx";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import type { LayoutImages } from "@/lib/shared/documents/layout-rules";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { PAGE_NUMBER_TOKEN } from "@/lib/shared/documents/template-source";
import { zipText } from "../../../../helpers/docx-zip";

/** 600 × 800 pt, marginal 50 → ramen 500 pt bred. */
const PAGE = `width="600" height="800" margin="50"`;

const docx = (body: string, images: LayoutImages = {}, attrs = PAGE): Uint8Array =>
  drawLayoutDocx(buildLayout(`<document ${attrs}>${body}</document>`), images, new Date(0));

const documentXml = (body: string, images: LayoutImages = {}, attrs = PAGE): string => zipText(docx(body, images, attrs), "word/document.xml");

/** Styckena (`<w:p>…</w:p>`) i ordning. */
const paragraphs = (xml: string): string[] => xml.match(/<w:p>.*?<\/w:p>/g) ?? [];

describe("drawLayoutDocx — <document>", () => {
  it("sidans mått och marginaler i twips; överkanten så att första baslinjen hamnar som i PDF:en", () => {
    const xml = documentXml(`<text size="10" leading="20">A</text>`);
    expect(xml).toContain('<w:pgSz w:w="12000" w:h="16000"/>');
    // Baslinjen på 50 pt: radens överkant 20 − 0,2 × 10 = 18 pt ovanför → 32 pt.
    expect(xml).toContain('<w:pgMar w:top="640" w:right="1000" w:bottom="1000" w:left="1000" w:header="0" w:footer="0" w:gutter="0"/>');
  });

  it("Times New Roman för times, Arial för helvetica och för sans", () => {
    expect(documentXml(`<text>A</text>`, {}, `${PAGE} font-family="times"`)).toContain('w:ascii="Times New Roman"');
    expect(documentXml(`<text>A</text>`)).toContain('w:ascii="Arial"');
    expect(documentXml(`<text font="sans">A</text>`, {}, `${PAGE} font-family="times"`)).toContain('w:ascii="Arial"');
  });

  it("ett dokument utan text börjar på marginalen", () => {
    expect(documentXml(`<rule/>`)).toContain('w:top="1000"');
  });
});

describe("drawLayoutDocx — <text>", () => {
  it("stycke med justering, indrag, avstånd och radavstånd exakt leading", () => {
    const [p = ""] = paragraphs(documentXml(`<text align="center" indent="10" space-before="4" space-after="6" leading="15">Hej</text>`));
    expect(p).toContain('<w:spacing w:before="80" w:after="120" w:line="300" w:lineRule="exact"/>');
    expect(p).toContain('<w:ind w:left="200" w:right="0"/>');
    expect(p).toContain('<w:jc w:val="center"/>');
    expect(p).toContain('<w:t xml:space="preserve">Hej</w:t>');
  });

  it("körningarna: storlek, färg, fet, kursiv och understruken del", () => {
    const xml = documentXml(`<text size="11" color="#ff0000" font="bold">A <u>B</u></text><text font="italic">C</text>`);
    const [bold = "", italic = ""] = paragraphs(xml);
    expect(bold).toContain('<w:b/><w:bCs/><w:color w:val="FF0000"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">A </w:t>');
    expect(bold).toContain('<w:u w:val="single"/></w:rPr><w:t xml:space="preserve">B</w:t>');
    expect(italic).toContain("<w:i/><w:iCs/>");
    expect(italic).not.toContain("<w:b/>");
  });

  it("escapar XML och skriver full Unicode (ingen WinAnsi-förenkling)", () => {
    const xml = documentXml(`<text>A &amp; B &lt;c&gt; – ”citat” → ✓</text>`);
    expect(xml).toContain("A &amp; B &lt;c&gt; – ”citat” → ✓");
  });

  it("styrtecken som XML inte tillåter tas bort", () => {
    expect(documentXml(`<text>a\u0001b</text>`)).toContain(">ab</w:t>");
  });

  it("keep som kräver mer än en rad → håll ihop med nästa", () => {
    const [kept = "", single = ""] = paragraphs(documentXml(`<text leading="12" keep="40">A</text><text leading="12" keep="12">B</text>`));
    expect(kept).toContain("<w:keepNext/>");
    expect(single).not.toContain("<w:keepNext/>");
  });

  it("sidnummer i huvudflödet är ett LayoutError, som i PDF:en", () => {
    expect(() => documentXml(`<text>Sida ${PAGE_NUMBER_TOKEN}</text>`)).toThrow(LayoutError);
  });
});

describe("drawLayoutDocx — <spacer>", () => {
  it("läggs till nästa styckes avstånd före", () => {
    const [, p = ""] = paragraphs(documentXml(`<text>A</text><spacer height="10"/><spacer height="5"/><text space-before="2">B</text>`));
    expect(p).toContain('w:before="340"');
  });

  it("negativt drar av, men aldrig under 0", () => {
    const [, b = "", c = ""] = paragraphs(documentXml(`<text>A</text><spacer height="-3"/><text space-before="5">B</text><spacer height="-20"/><text space-before="5">C</text>`));
    expect(b).toContain('w:before="40"');
    expect(c).toContain('w:before="0"');
  });
});

describe("drawLayoutDocx — <rule> och <page-break>", () => {
  it("linjen är ett stycke med underkantlinje: tjocklek, färg och avstånd", () => {
    const [p = ""] = paragraphs(documentXml(`<rule thickness="0.75" color="0.5" space-before="3" space-after="4"/>`));
    expect(p).toContain('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="0" w:color="808080"/></w:pBdr>');
    expect(p).toContain('<w:spacing w:before="60" w:after="80" w:line="20" w:lineRule="exact"/>');
    expect(p).not.toContain("<w:ind");
  });

  it("indent och width blir indrag från vänster och höger", () => {
    const [p = ""] = paragraphs(documentXml(`<rule indent="100" width="150"/>`));
    // Ramen 500: 500 − 100 − 150 = 250 pt till höger.
    expect(p).toContain('<w:ind w:left="2000" w:right="5000"/>');
  });

  it("tunna och tjocka linjer hålls inom Words gränser (2–96 åttondelar)", () => {
    expect(documentXml(`<rule thickness="0.1"/>`)).toContain('w:sz="2"');
    expect(documentXml(`<rule thickness="20"/>`)).toContain('w:sz="96"');
  });

  it("keep på en linje → håll ihop med nästa", () => {
    expect(documentXml(`<rule keep="30"/>`)).toContain("<w:keepNext/>");
  });

  it("sidbrytning", () => {
    expect(documentXml(`<text>A</text><page-break/><text>B</text>`)).toContain('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  });

  it("sidbrytning i ett block är ett LayoutError, som i PDF:en", () => {
    expect(() => documentXml(`<block x="10" top="10" width="100"><page-break/></block>`)).toThrow("<page-break/> kan inte stå i <block>.");
  });
});

describe("drawLayoutDocx — <block>", () => {
  it("stycken i en ram förankrad i sidan på x, top och width; löptexten flyttas inte", () => {
    const xml = documentXml(`<block x="300" top="120" width="200"><text leading="14" size="10">A</text><text>B</text></block><text>C</text>`);
    // Första baslinjen på 120: ramen börjar 14 − 0,2 × 10 = 12 pt ovanför.
    const frame = '<w:framePr w:w="4000" w:wrap="none" w:hAnchor="page" w:vAnchor="page" w:x="6000" w:y="2160"/>';
    const [a = "", b = "", c = ""] = paragraphs(xml);
    expect(a).toContain(frame);
    expect(b).toContain(frame);
    expect(c).not.toContain("w:framePr");
  });

  it("en spacer i blocket påverkar inte huvudflödet", () => {
    const [, c = ""] = paragraphs(documentXml(`<block x="0" top="0" width="100"><text>A</text><spacer height="50"/></block><text>C</text>`));
    expect(c).toContain('w:before="0"');
  });
});
