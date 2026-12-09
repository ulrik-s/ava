/**
 * `<text>`s delar (ADR 0042, #2408): `<b>`, `<i>` och `<u>` nästlas i varandra
 * men inte i sig själva, `<br/>` bryter raden, och blanktecken komprimeras
 * över gränserna som förut.
 */
import { describe, it, expect } from "vitest-compat";
import type { TextSpan } from "@/lib/shared/documents/layout-ast";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { LayoutError } from "@/lib/shared/documents/markup-parser";

const spansOf = (inner: string): TextSpan[] => {
  const n = buildLayout(`<document><text>${inner}</text></document>`).body[0];
  if (n?.kind !== "text") throw new Error("ingen text");
  return n.spans;
};
const contentOf = (inner: string): string => spansOf(inner).map((s) => s.text).join("");
const span = (text: string, marks: Partial<Omit<TextSpan, "text">> = {}): TextSpan =>
  ({ text, underline: false, bold: false, italic: false, ...marks });
const fails = (inner: string, message: RegExp): void => {
  const markup = `<document><text>${inner}</text></document>`;
  expect(() => buildLayout(markup)).toThrow(LayoutError);
  expect(() => buildLayout(markup)).toThrow(message);
};

describe("<b> och <i>", () => {
  it("ger feta och kursiva delar; mellanslaget vid gränsen hör till delen före", () => {
    expect(spansOf("Ange <b> endast</b> <i>nummer </i> tack")).toEqual([
      span("Ange "), span("endast", { bold: true }), span(" "), span("nummer ", { italic: true }), span("tack"),
    ]);
  });

  it("nästlas i varandra och i <u>", () => {
    expect(spansOf("<b>a <i>b <u>c</u></i></b>")).toEqual([
      span("a ", { bold: true }), span("b ", { bold: true, italic: true }), span("c", { bold: true, italic: true, underline: true }),
    ]);
    expect(spansOf("<u><b>x</b></u>")).toEqual([span("x", { bold: true, underline: true })]);
  });

  it("delar med samma markering slås ihop", () => {
    expect(spansOf("<b>a</b><b> b</b>")).toEqual([span("a b", { bold: true })]);
  });

  it("i sig själva är ett fel med rad", () => {
    fails("<b>a <b>b</b></b>", /Rad 1: <b> får inte ligga i ett annat <b>/);
    fails("<i><u><i>x</i></u></i>", /Rad 1: <i> får inte ligga i ett annat <i>/);
  });

  it("tar inga attribut och inga andra element", () => {
    fails(`<b class="x">a</b>`, /<b> — okänt attribut "class"/);
    fails(`<i style="y">a</i>`, /<i> — okänt attribut "style"/);
    fails("<b><rule/></b>", /<b> får bara innehålla text, <b>, <i>, <u> och <br\/>, inte <rule>/);
  });

  it("är bara tillåtna i <text>", () => {
    expect(() => buildLayout("<document><b>a</b></document>")).toThrow(/<b> är inte tillåtet i <document>/);
  });
});

describe("<br/>", () => {
  it("blir \\n utan blanktecken runt", () => {
    expect(contentOf("rad ett <br/> rad två")).toBe("rad ett\nrad två");
    expect(contentOf("a<br/><br/>b")).toBe("a\n\nb");
  });

  it("inne i en markering bryter raden utan att ta markeringen", () => {
    expect(spansOf("<b>a <br/>b</b>")).toEqual([span("a", { bold: true }), span("\n"), span("b", { bold: true })]);
  });

  it("ska vara tomt och tar inga attribut", () => {
    fails("<br>x</br>", /Rad 1: <br\/> ska vara tomt/);
    fails(`<br clear="all"/>`, /<br> — okänt attribut "clear"/);
  });
});
