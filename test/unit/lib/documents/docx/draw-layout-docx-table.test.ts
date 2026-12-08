/**
 * `drawLayoutDocx` (#2406): tabeller, bilder, sidhuvud, sidfot och sidfälten
 * (ADR 0042, tillägget). Läser delarna ur paketet.
 */
import { describe, it, expect } from "vitest-compat";
import { drawLayoutDocx } from "@/lib/shared/documents/docx/draw-layout-docx";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import type { LayoutImages } from "@/lib/shared/documents/layout-rules";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { PAGE_COUNT_TOKEN, PAGE_NUMBER_TOKEN } from "@/lib/shared/documents/template-source";
import { orgImageSchema } from "@/lib/shared/org-image";
import { readZip, zipText } from "../../../../helpers/docx-zip";
import { BROKEN_PNG, TINY_JPEG, TINY_PNG } from "../../../../helpers/tiny-images";

const PAGE = `width="600" height="800" margin="50"`;

const docx = (body: string, images: LayoutImages = {}): Uint8Array =>
  drawLayoutDocx(buildLayout(`<document ${PAGE}>${body}</document>`), images, new Date(0));

const part = (body: string, name: string, images: LayoutImages = {}): string => zipText(docx(body, images), name);
const documentXml = (body: string, images: LayoutImages = {}): string => part(body, "word/document.xml", images);

/** Raderna (`<w:tr>…</w:tr>`) i ordning. */
const rows = (xml: string): string[] => xml.match(/<w:tr>.*?<\/w:tr>/g) ?? [];

const TABLE = `
<table size="10" fill="#eeeeee" keep-extra="5">
  <col width="100"/><col width="*" align="right"/>
  <thead keep="40"><row leading="14"><cell>Rubrik</cell><cell>Belopp</cell></row><rule thickness="1" color="0"/></thead>
  <row leading="12" space-after="2"><cell>a</cell><cell>1</cell></row>
  <row leading="12" fill="#ffffff"><cell>b</cell><cell>2</cell></row>
  <tfoot keep="30"><rule thickness="0.5" color="0.5"/><row leading="16"><cell>Summa</cell><cell>3</cell></row></tfoot>
</table>`;

describe("drawLayoutDocx — <table>", () => {
  it("fast layout med kolumnbredderna, utan ramar och cellmarginaler", () => {
    const xml = documentXml(TABLE);
    expect(xml).toContain('<w:tblW w:w="10000" w:type="dxa"/>');
    expect(xml).toContain('<w:tblLayout w:type="fixed"/>');
    expect(xml).toContain('<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="8000"/></w:tblGrid>');
    expect(xml).toContain('<w:top w:val="nil"/>');
    expect(xml).toContain('<w:tblCellMar><w:left w:w="0" w:type="dxa"/>');
    expect(xml).toContain('<w:tblInd w:w="0" w:type="dxa"/>');
  });

  it("rubrikraden upprepas, ingen rad delas, thead och tfoot hålls ihop med det som följer", () => {
    const [head = "", a = "", b = "", foot = ""] = rows(documentXml(TABLE));
    expect(head).toContain("<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>");
    expect(head).toContain("<w:keepNext/>");
    expect(a).toContain("<w:trPr><w:cantSplit/></w:trPr>");
    expect(a).not.toContain("<w:keepNext/>");
    expect(b).not.toContain("<w:keepNext/>");
    // Sista raden har inget att hållas ihop med.
    expect(foot).not.toContain("<w:keepNext/>");
  });

  it("utan repeat-header upprepas rubriken inte", () => {
    const xml = documentXml(`<table repeat-header="false"><col width="*"/><thead><row><cell>R</cell></row></thead><row><cell>a</cell></row></table>`);
    expect(xml).not.toContain("<w:tblHeader/>");
  });

  it("fill blir cellskuggning; en linje i tabellen blir linje under raden före", () => {
    const [head = "", a = "", b = ""] = rows(documentXml(TABLE));
    expect(a).toContain('<w:shd w:val="clear" w:color="auto" w:fill="EEEEEE"/>');
    expect(b).toContain('w:fill="FFFFFF"');
    expect(head).toContain('<w:tcBorders><w:bottom w:val="single" w:sz="8" w:space="0" w:color="000000"/></w:tcBorders>');
    // tfoot:s linje står under kroppens sista rad.
    expect(b).toContain('<w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/>');
  });

  it("en linje först i tabellen blir linje över raden efter", () => {
    const [first = ""] = rows(documentXml(`<table><col width="*"/><rule/><row><cell>a</cell></row></table>`));
    expect(first).toContain("<w:tcBorders><w:top ");
  });

  it("cellerna: bredd, justering, radavstånd minst leading och avstånd efter", () => {
    const [, a = ""] = rows(documentXml(TABLE));
    expect(a).toContain('<w:tcW w:w="8000" w:type="dxa"/>');
    expect(a).toContain('<w:jc w:val="right"/>');
    expect(a).toContain('<w:spacing w:before="0" w:after="40" w:line="240" w:lineRule="atLeast"/>');
  });

  it("väntande spacer blir avstånd före i första radens celler; dokumentet slutar med ett stycke", () => {
    const xml = documentXml(`<spacer height="10"/><table><col width="*"/><row><cell>a</cell></row><row><cell>b</cell></row></table>`);
    const [a = "", b = ""] = rows(xml);
    expect(a).toContain('w:before="200"');
    expect(b).toContain('w:before="0"');
    expect(xml).toMatch(/<\/w:tbl><w:p>.*<\/w:p><w:sectPr>/);
  });

  it("en tabell utan rader skrivs inte", () => {
    expect(documentXml(`<table><col width="*"/></table>`)).not.toContain("<w:tbl>");
  });

  it("i ett block flyter tabellen på blockets plats, och texten efter får en ny ram under den", () => {
    const xml = documentXml(`<block x="72" top="200" width="300"><text leading="14" size="10">A</text><table><col width="*"/><row leading="18"><cell>a</cell></row></table><text>B</text></block>`);
    // Ramen börjar 12 pt över baslinjen (188); tabellen efter en rad (202), texten efter tabellen (220).
    expect(xml).toContain('<w:tblpPr w:leftFromText="0" w:rightFromText="0" w:vertAnchor="page" w:horzAnchor="page" w:tblpX="1440" w:tblpY="4040"/>');
    expect(xml).toContain('w:y="4400"');
    expect(xml).not.toContain("<w:tblInd");
  });

  it("sidnummer i en tabellcell i huvudflödet är ett LayoutError", () => {
    expect(() => documentXml(`<table><col width="*"/><row><cell>${PAGE_COUNT_TOKEN}</cell></row></table>`)).toThrow(LayoutError);
  });
});

describe("drawLayoutDocx — <image>", () => {
  /** 4 × 2 px PNG (bara huvudet läses för måtten). */
  const WIDE_PNG = orgImageSchema.parse(`data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 2))}`);

  it("inbäddad i word/media, inskalad i rutan med bildens proportioner", () => {
    const bytes = docx(`<image src="logo" width="100" height="100" align="center"/>`, { logo: WIDE_PNG });
    const xml = zipText(bytes, "word/document.xml");
    // 4 × 2 i 100 × 100 → 100 × 50 pt.
    expect(xml).toContain(`<wp:extent cx="${100 * 12_700}" cy="${50 * 12_700}"/>`);
    expect(xml).toContain('<w:jc w:val="center"/>');
    expect(xml).toContain('<a:blip r:embed="rId1"/>');
    expect(zipText(bytes, "word/_rels/document.xml.rels")).toContain('Target="media/image1.png"');
    expect(readZip(bytes).has("word/media/image1.png")).toBe(true);
  });

  it("JPEG: måtten ur SOF-huvudet; bilden skalas också inom ramens bredd", () => {
    const bytes = docx(`<image src="seal" width="900" height="2000"/>`, { seal: TINY_JPEG });
    expect(zipText(bytes, "word/document.xml")).toContain(`<wp:extent cx="${500 * 12_700}" cy="${500 * 12_700}"/>`);
    expect(readZip(bytes).has("word/media/image1.jpeg")).toBe(true);
  });

  it("samma bild två gånger: en fil, ett id per ritning", () => {
    const bytes = docx(`<image src="logo" width="10" height="10"/><image src="logo" width="10" height="10"/>`, { logo: TINY_PNG });
    const xml = zipText(bytes, "word/document.xml");
    expect(xml).toContain('<wp:docPr id="1" name="logo"/>');
    expect(xml).toContain('<wp:docPr id="2" name="logo"/>');
    expect([...readZip(bytes).keys()].filter((n) => n.startsWith("word/media/"))).toEqual(["word/media/image1.png"]);
  });

  it("bilden saknas (null) eller går inte att läsa → inget stycke", () => {
    expect(documentXml(`<image src="logo" width="10" height="10"/>`, { logo: null })).not.toContain("<w:drawing>");
    expect(documentXml(`<image src="logo" width="10" height="10"/>`, { logo: BROKEN_PNG })).not.toContain("<w:drawing>");
  });

  it("keep som kräver mer än bildens höjd → håll ihop med nästa", () => {
    expect(documentXml(`<image src="logo" width="10" height="10" keep="50"/>`, { logo: TINY_PNG })).toContain("<w:keepNext/>");
  });

  it("ett okänt bildnamn är ett LayoutError, som i PDF:en", () => {
    expect(() => documentXml(`<image src="okänd" width="10" height="10"/>`, { logo: TINY_PNG })).toThrow('<image src="okänd">: ingen bild med det namnet (finns: logo).');
  });
});

describe("drawLayoutDocx — sidhuvud och sidfot", () => {
  it("bara pages=all: en del per sort, ingen egen första sida", () => {
    const bytes = docx(`<page-header top="20"><text>H</text></page-header><page-footer top="770"><text>F</text></page-footer><text>A</text>`);
    const xml = zipText(bytes, "word/document.xml");
    expect(xml).toContain('<w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/>');
    expect(xml).not.toContain("<w:titlePg/>");
    expect(zipText(bytes, "word/header1.xml")).toMatch(/^<\?xml.*\n<w:hdr .*>H<\/w:t>/s);
    expect(zipText(bytes, "word/footer1.xml")).toContain(">F</w:t>");
  });

  it("first och rest: egen första sida, varje band på sina sidor", () => {
    const bytes = docx(`<page-footer pages="first" top="770"><text>Första</text></page-footer><page-footer pages="rest" top="770"><text>Övriga</text></page-footer><page-footer top="790"><text>Alla</text></page-footer>`);
    const xml = zipText(bytes, "word/document.xml");
    expect(xml).toContain('<w:footerReference w:type="first" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/>');
    expect(xml).toContain("<w:titlePg/>");
    const first = zipText(bytes, "word/footer1.xml");
    const rest = zipText(bytes, "word/footer2.xml");
    expect([first.includes("Första"), first.includes("Övriga"), first.includes("Alla")]).toEqual([true, false, true]);
    expect([rest.includes("Första"), rest.includes("Övriga"), rest.includes("Alla")]).toEqual([false, true, true]);
  });

  it("bandets innehåll står i en ram på bandets top, över hela ramens bredd", () => {
    const footer = part(`<page-footer top="770"><text leading="10" size="5">F</text></page-footer>`, "word/footer1.xml");
    // 770 − (10 − 0,2 × 5) = 761 pt.
    expect(footer).toContain('<w:framePr w:w="10000" w:wrap="none" w:hAnchor="page" w:vAnchor="page" w:x="1000" w:y="15220"/>');
  });

  it("{{pageNumber}} och {{pageCount}} blir fälten PAGE och NUMPAGES", () => {
    const footer = part(`<page-footer top="770"><text>Sida ${PAGE_NUMBER_TOKEN} av ${PAGE_COUNT_TOKEN}</text></page-footer>`, "word/footer1.xml");
    expect(footer).toMatch(/>Sida <\/w:t><\/w:r><w:fldSimple w:instr=" PAGE "><w:r><w:rPr>.*?<\/w:rPr><w:t>1<\/w:t><\/w:r><\/w:fldSimple><w:r>.*?> av <\/w:t><\/w:r><w:fldSimple w:instr=" NUMPAGES ">/);
  });

  it("en bild i sidfoten får en relation i sidfotens egen relationsfil", () => {
    const bytes = docx(`<page-footer top="770"><block x="50" top="770" width="80"><image src="seal" width="80" height="40"/></block></page-footer>`, { seal: TINY_PNG });
    expect(zipText(bytes, "word/_rels/footer1.xml.rels")).toContain('Target="media/image1.png"');
    expect(zipText(bytes, "word/_rels/document.xml.rels")).not.toContain("media/");
  });

  it("sidbrytning i sidhuvudet är ett LayoutError", () => {
    expect(() => docx(`<page-header top="20"><page-break/></page-header>`)).toThrow("<page-break/> kan inte stå i <page-header>.");
  });
});
