"use client";

/**
 * `renderDocumentPdf` — dokumentmotorns ingång (ADR 0042):
 *
 *   Handlebars-mall + kontext → layoutmarkering → validerat layoutträd → PDF
 *
 * Allt sker i webbläsaren (offline), med pdf-lib via `PdfWriter`. Samma
 * indata ger samma bytes (#2313): metadatan sätts ur dokumentets datum, inte
 * ur klockan. Huvudflödet ritas först; sidhuvud och sidfot ritas
 * sist på varje sida, när sidantalet är känt — de står i marginalerna, som
 * mallen själv dimensionerar.
 */

import type { PDFDocument, PDFFont, StandardFonts } from "pdf-lib";
import { PdfWriter, type PdfFonts } from "@/lib/client/kostnadsrakning/pdf-writer";
import type { BandPages, FontFamily, LayoutDocument, PageBand } from "@/lib/shared/documents/layout-ast";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { assertBodyText, type LayoutImages } from "@/lib/shared/documents/layout-rules";
import { PAGE_COUNT_TOKEN, PAGE_NUMBER_TOKEN, type DocumentTemplateSource } from "@/lib/shared/documents/template-source";
import { compileDocumentMarkup } from "./compile-template";
import { FixedCursor, PageCursor, type DrawCtx } from "./draw-context";
import { drawFlow } from "./draw-flow";
import { toWinAnsi } from "./win-ansi";

/** Det ett dokument renderas ur. */
export interface RenderDocumentInput {
  source: DocumentTemplateSource;
  /** Mallens data — färdigformaterad (inga belopp räknas i mallen). */
  context: object;
  /** Bilderna mallen når med `<image src="namn">`; null = bilden saknas. */
  images: LayoutImages;
  /** Dokumentets datum (fakturan: fakturadagen) — PDF:ens skapad- och ändrad-datum. */
  date: Date;
  /** Hur texten görs ritbar (`plain` om det utelämnas). */
  textMode?: TextMode;
  /**
   * Strikt kompilering (standard): ett fält som saknas är ett fel. `false` när
   * ett ärendedokument skapas (#2407): en uppgift som saknas blir tom text.
   */
  strict?: boolean;
}

/**
 * Hur texten görs ritbar (#2315). `plain`: typografiska tecken förenklas
 * (`toWinAnsi`: tankstreck → "-", citattecken → raka), som fakturan alltid
 * ritats. `typographic`: allt som standardteckensnittens kodning har ritas som
 * det är (tankstreck, citattecken), som kostnadsräkningen alltid ritats;
 * `PdfWriter` ersätter det som saknas.
 */
export type TextMode = "plain" | "typographic";

const NORMALIZERS: Readonly<Record<TextMode, (raw: string) => string>> = {
  plain: toWinAnsi,
  typographic: (raw) => raw,
};

/** PDF:ens tillverkare i metadatan. */
const PDF_PRODUCER = "AVA";

type FontNames = Readonly<Record<"regular" | "bold" | "italic" | "boldItalic", keyof typeof StandardFonts>>;

const FAMILIES: Readonly<Record<FontFamily, FontNames>> = {
  helvetica: { regular: "Helvetica", bold: "HelveticaBold", italic: "HelveticaOblique", boldItalic: "HelveticaBoldOblique" },
  times: { regular: "TimesRoman", bold: "TimesRomanBold", italic: "TimesRomanItalic", boldItalic: "TimesRomanBoldItalic" },
};

async function embedFonts(pdf: PDFDocument, family: FontFamily, standard: typeof StandardFonts): Promise<PdfFonts> {
  const embed = (name: keyof typeof StandardFonts): Promise<PDFFont> => pdf.embedFont(standard[name]);
  const names = FAMILIES[family];
  const regular = await embed(names.regular);
  const bold = await embed(names.bold);
  const italic = await embed(names.italic);
  const boldItalic = await embed(names.boldItalic);
  if (family === "helvetica") return { regular, bold, italic, boldItalic, sans: regular, sansBold: bold, sansItalic: italic, sansBoldItalic: boldItalic };
  const sans = FAMILIES.helvetica;
  return {
    regular, bold, italic, boldItalic,
    sans: await embed(sans.regular), sansBold: await embed(sans.bold), sansItalic: await embed(sans.italic), sansBoldItalic: await embed(sans.boldItalic),
  };
}

/** Huvudflödets text: sidnummer hör hemma i sidhuvud/sidfot. */
function bodyText(normalize: (raw: string) => string): (raw: string) => string {
  return (raw) => {
    assertBodyText(raw);
    return normalize(raw);
  };
}

/** Sidhuvudets/sidfotens text med sidnumren insatta. */
function bandText(page: number, pages: number, normalize: (raw: string) => string): (raw: string) => string {
  return (raw) => normalize(raw.replaceAll(PAGE_NUMBER_TOKEN, String(page)).replaceAll(PAGE_COUNT_TOKEN, String(pages)));
}

function onPage(pages: BandPages, index: number): boolean {
  if (pages === "first") return index === 0;
  return pages === "rest" ? index > 0 : true;
}

async function drawBands(ctx: DrawCtx, layout: LayoutDocument, normalize: (raw: string) => string): Promise<void> {
  const bands: Array<[PageBand, string]> = [
    ...layout.headers.map((b): [PageBand, string] => [b, "<page-header>"]),
    ...layout.footers.map((b): [PageBand, string] => [b, "<page-footer>"]),
  ];
  const pages = ctx.writer.pages;
  for (const [index, page] of pages.entries()) {
    for (const [band, where] of bands.filter(([b]) => onPage(b.pages, index))) {
      const bandCtx: DrawCtx = { ...ctx, cursor: new FixedCursor(band.top, where), text: bandText(index + 1, pages.length, normalize) };
      await ctx.writer.withPage(page, () => drawFlow(bandCtx, band.children));
    }
  }
}

/** Rita ett validerat layoutträd till PDF-bytes. */
export async function drawLayoutPdf(layout: LayoutDocument, images: RenderDocumentInput["images"], date: Date, textMode: TextMode = "plain"): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  // Ingen klocka i metadatan: samma indata ska ge samma fil (#2313).
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setCreationDate(date);
  pdf.setModificationDate(date);
  pdf.setProducer(PDF_PRODUCER);
  pdf.setCreator(PDF_PRODUCER);
  if (layout.title) pdf.setTitle(layout.title);
  if (layout.subject) pdf.setSubject(layout.subject);
  const fonts = await embedFonts(pdf, layout.fontFamily, StandardFonts);
  const writer = new PdfWriter(pdf, fonts, rgb, { width: layout.width, height: layout.height });
  const { margins } = layout;
  const normalize = NORMALIZERS[textMode];
  const ctx: DrawCtx = {
    writer, images, text: bodyText(normalize),
    frame: { left: margins.left, width: layout.width - margins.left - margins.right },
    cursor: new PageCursor(writer, margins.top, layout.height - margins.bottom),
  };
  await drawFlow(ctx, layout.body);
  await drawBands(ctx, layout, normalize);
  return pdf.save();
}

/** Rendera en dokumentmall till PDF. Fel i mallen blir `LayoutError` med rad och element. */
export async function renderDocumentPdf(input: RenderDocumentInput): Promise<Uint8Array> {
  return drawLayoutPdf(buildLayout(compileDocumentMarkup(input.source, input.context, { strict: input.strict ?? true })), input.images, input.date, input.textMode);
}
