/**
 * `<b>`, `<i>` och `<br/>` ritade i PDF (#2408): delarna står i sina
 * teckensnitt på samma rad, radbryts efter sina egna bredder, fet kursiv är
 * standardteckensnittets BoldItalic, understrykningen följer fet text och
 * `<br/>` bryter raden.
 */
import { describe, it, expect } from "vitest-compat";
import { spanFont } from "@/lib/client/documents/draw-text";
import { renderDocumentPdf } from "@/lib/client/documents/render-document";
import { pdfPageLayouts, type PdfLineItem, type PdfTextItem } from "../../../helpers/pdf-text";

/** Ett 600 × 800 pt dokument, marginal 50 → innehållet 500 pt brett, första baslinjen 750 (pdf-y). */
const PAGE = `width="600" height="800" margin="50"`;

async function layout(body: string, attrs = PAGE): Promise<{ texts: PdfTextItem[]; lines: PdfLineItem[] }> {
  const bytes = await renderDocumentPdf({ source: { template: `<document ${attrs}>${body}</document>`, partials: {} }, context: {}, images: {}, date: new Date(0) });
  const [page] = await pdfPageLayouts(bytes);
  return page ?? { texts: [], lines: [] };
}

type Standard = "Helvetica" | "HelveticaBold" | "HelveticaOblique" | "HelveticaBoldOblique" | "TimesRoman" | "TimesRomanBoldItalic";

async function width(text: string, font: Standard, size: number): Promise<number> {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  return (await (await PDFDocument.create()).embedFont(StandardFonts[font])).widthOfTextAtSize(text, size);
}

describe("<b> och <i> i PDF", () => {
  it("delarna ritas i sina teckensnitt efter varandra på samma baslinje", async () => {
    const { texts } = await layout(`<text size="10">Vanlig <b>fet</b> <i>kursiv</i></text>`);
    expect(texts.map((t) => [t.text, t.font])).toEqual([
      ["Vanlig ", "Helvetica"], ["fet", "Helvetica-Bold"], [" ", "Helvetica"], ["kursiv", "Helvetica-Oblique"],
    ]);
    expect(new Set(texts.map((t) => t.y))).toEqual(new Set([750]));
    expect(texts[1]?.x).toBeCloseTo(50 + await width("Vanlig ", "Helvetica", 10), 3);
    expect(texts[3]?.x).toBeCloseTo(50 + await width("Vanlig ", "Helvetica", 10) + await width("fet", "HelveticaBold", 10) + await width(" ", "Helvetica", 10), 3);
  });

  it("fet kursiv är BoldItalic, också i ett Times-dokument; sans blir Helveticas varianter", async () => {
    const times = await layout(`<text><b><i>båda</i></b> <b>fet</b></text>`, `${PAGE} font-family="times"`);
    expect(times.texts.map((t) => t.font)).toEqual(["Times-BoldItalic", "Times-Roman", "Times-Bold"]);
    const sans = await layout(`<text font="sans"><b>a</b><i>b</i><b><i>c</i></b></text>`, `${PAGE} font-family="times"`);
    expect(sans.texts.map((t) => t.font)).toEqual(["Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"]);
  });

  it("stilens variant och delens läggs ihop", () => {
    expect(spanFont("bold", { bold: false, italic: true, underline: false })).toBe("boldItalic");
    expect(spanFont("italic", { bold: true, italic: false, underline: false })).toBe("boldItalic");
    expect(spanFont("regular", { bold: false, italic: false, underline: true })).toBe("regular");
    expect(spanFont("sans", { bold: false, italic: false, underline: false })).toBe("sans");
  });

  it("radbryts efter de feta ordens bredd", async () => {
    // 10 pt Helvetica: "iiii " ryms, men i fetstil blir "mmmm" bredare än ramen.
    const frame = (await width("iiii ", "Helvetica", 10)) + (await width("mmmm", "Helvetica", 10)) + 1;
    const { texts } = await layout(`<text size="10">iiii <b>mmmm</b></text>`, `width="${100 + frame}" height="800" margin="50"`);
    expect(texts.map((t) => [t.text, t.y])).toEqual([["iiii", 750], ["mmmm", 736]]);
    const plain = await layout(`<text size="10">iiii mmmm</text>`, `width="${100 + frame}" height="800" margin="50"`);
    expect(plain.texts.map((t) => t.text)).toEqual(["iiii mmmm"]);
  });

  it("understrykningen ligger under den feta delen med fetstilens bredd", async () => {
    const { texts, lines } = await layout(`<text size="10">Se <u><b>detta</b></u> nu</text>`);
    expect(texts.map((t) => t.text)).toEqual(["Se ", "detta", " nu"]);
    const start = 50 + await width("Se ", "Helvetica", 10);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.x1).toBeCloseTo(start, 3);
    expect(lines[0]?.x2).toBeCloseTo(start + await width("detta", "HelveticaBold", 10), 3);
  });

  it("högerjusterad rad med två teckensnitt slutar vid högerkanten", async () => {
    const { texts } = await layout(`<text size="10" align="right">a <b>b</b></text>`);
    expect((texts[1]?.x ?? 0) + await width("b", "HelveticaBold", 10)).toBeCloseTo(550, 3);
    const centered = await layout(`<text size="10" align="center"><b>mitt</b></text>`);
    expect(centered.texts[0]?.x).toBeCloseTo(300 - await width("mitt", "HelveticaBold", 10) / 2, 3);
  });
});

describe("<br/> i PDF", () => {
  it("bryter raden; en tom rad tar sin plats", async () => {
    const { texts } = await layout(`<text size="10" leading="12">ett<br/><br/>tre <b>fet</b></text>`);
    expect(texts.map((t) => [t.text, t.y])).toEqual([["ett", 750], ["tre ", 726], ["fet", 726]]);
  });
});
