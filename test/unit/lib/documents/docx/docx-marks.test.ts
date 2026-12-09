/**
 * `<b>`, `<i>`, `<u>` och `<br/>` i Word (#2408): delarna blir körningar med
 * `w:b`, `w:i` och `w:u`, och radbrytningen blir `w:br` i samma stycke.
 */
import { describe, it, expect } from "vitest-compat";
import { drawLayoutDocx } from "@/lib/shared/documents/docx/draw-layout-docx";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { zipText } from "../../../../helpers/docx-zip";

const documentXml = (body: string): string =>
  zipText(drawLayoutDocx(buildLayout(`<document width="600" height="800" margin="50">${body}</document>`), {}, new Date(0)), "word/document.xml");

/** Körningarna (`<w:r>…</w:r>`) i ordning. */
const runs = (xml: string): string[] => xml.match(/<w:r>.*?<\/w:r>/g) ?? [];

describe("drawLayoutDocx — markering i <text>", () => {
  it("fet, kursiv och understruken del blir körningar med w:b, w:i och w:u", () => {
    const [plain, bold, italic, all] = runs(documentXml(`<text>a<b>b</b><i>c</i><b><i><u>d</u></i></b></text>`));
    expect(plain).not.toMatch(/<w:b\/>|<w:i\/>|<w:u /);
    expect(bold).toContain("<w:b/><w:bCs/>");
    expect(bold).not.toContain("<w:i/>");
    expect(italic).toContain("<w:i/><w:iCs/>");
    expect(italic).not.toContain("<w:b/>");
    expect(all).toContain("<w:b/><w:bCs/><w:i/><w:iCs/>");
    expect(all).toContain('<w:u w:val="single"/>');
  });

  it("stilens fetstil gäller också delen utan <b>", () => {
    const [first, second] = runs(documentXml(`<text font="bold">a<i>b</i></text>`));
    expect(first).toContain("<w:b/>");
    expect(second).toContain("<w:b/><w:bCs/><w:i/>");
  });

  it("<br/> blir w:br i samma stycke", () => {
    const xml = documentXml(`<text>ett<br/>två</text>`);
    expect(xml.match(/<w:p>/g)).toHaveLength(1);
    expect(runs(xml).map((r) => (r.includes("<w:br/>") ? "br" : r.replace(/.*preserve">(.*)<\/w:t>.*/, "$1")))).toEqual(["ett", "br", "två"]);
  });
});
