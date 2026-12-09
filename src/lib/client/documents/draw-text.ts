"use client";

/**
 * Ritar `<text>` (ADR 0042): radbryts inom ramen, kräver plats för varje rad
 * (långa stycken fortsätter på nästa sida), ritar delarna ur `<b>` och `<i>`
 * i sina teckensnitt, bryter raden vid `<br/>` (#2408) och stryker under
 * delarna ur `<u>…</u>` (tillägg #2255). Understrykningen följer
 * ordbrytningen: varje rad får ett streck under sina understrukna tecken.
 */

import type { FontKey } from "@/lib/client/kostnadsrakning/pdf-writer";
import type { LayoutFont, TextMarks, TextNode } from "@/lib/shared/documents/layout-ast";
import { alignedX, type DrawCtx } from "./draw-context";
import { fontRuns, lineWidth, wrapPieces, type Measure, type TextPiece } from "./text-lines";

/** Strecket under baslinjen: avstånd och tjocklek som andel av teckenstorleken. */
const UNDERLINE_OFFSET = 0.12;
const UNDERLINE_THICKNESS = 0.06;
const MIN_UNDERLINE_THICKNESS = 0.5;

type Variant = "regular" | "bold" | "italic" | "boldItalic";

const SERIF: Readonly<Record<Variant, FontKey>> = { regular: "regular", bold: "bold", italic: "italic", boldItalic: "boldItalic" };
const SANS: Readonly<Record<Variant, FontKey>> = { regular: "sans", bold: "sansBold", italic: "sansItalic", boldItalic: "sansBoldItalic" };

function variant(bold: boolean, italic: boolean): Variant {
  if (bold) return italic ? "boldItalic" : "bold";
  return italic ? "italic" : "regular";
}

/** Teckensnittet för en del: stilens variant, fet och/eller kursiv av `<b>`/`<i>`. */
export function spanFont(base: LayoutFont, marks: TextMarks): FontKey {
  const fonts = base === "sans" ? SANS : SERIF;
  return fonts[variant(base === "bold" || marks.bold, base === "italic" || marks.italic)];
}

/** Radens vänsterkant när den ritas med justeringen. */
function lineLeft(n: TextNode, x: number, width: number): number {
  if (n.align === "right") return x - width;
  return n.align === "center" ? x - width / 2 : x;
}

/**
 * Varje bits x från radens vänsterkant: föregående teckensnittsgruppers bredd
 * plus bredden av gruppens text före biten (mätt som en sträng).
 */
function pieceOffsets(line: readonly TextPiece[], measure: Measure): number[] {
  let runStart = 0;
  let run: TextPiece = { text: "", font: "regular", underline: false };
  return line.map((p) => {
    if (p.font !== run.font) {
      runStart += measure(run.text, run.font);
      run = { ...p, text: "" };
    }
    const x = runStart + measure(run.text, run.font);
    run.text += p.text;
    return x;
  });
}

function drawUnderline(ctx: DrawCtx, n: TextNode, x: number, width: number): void {
  const { size, color } = n.style;
  const thickness = Math.max(MIN_UNDERLINE_THICKNESS, size * UNDERLINE_THICKNESS);
  ctx.writer.rule(x, x + width, ctx.cursor.y + size * UNDERLINE_OFFSET, thickness, color);
}

/** Rita en rad på markören: en textsträng per teckensnitt, och strecken under de understrukna bitarna. */
function drawTextLine(ctx: DrawCtx, n: TextNode, line: readonly TextPiece[], measure: Measure): void {
  const left = lineLeft(n, alignedX(n.align, ctx.frame.left, ctx.frame.width), lineWidth(line, measure));
  let x = left;
  for (const run of fontRuns(line)) {
    ctx.writer.text(run.text, x, ctx.cursor.y, { font: run.font, size: n.style.size, align: "left", color: n.style.color });
    x += measure(run.text, run.font);
  }
  const offsets = pieceOffsets(line, measure);
  line.forEach((p, i) => {
    if (p.underline) drawUnderline(ctx, n, left + (offsets[i] ?? 0), measure(p.text, p.font));
  });
}

/** Delarna som bitar i sina teckensnitt; texten tvättas per rad (radbrytningen står kvar). */
function piecesOf(ctx: DrawCtx, n: TextNode): TextPiece[] {
  return n.spans.map((s) => ({
    text: s.text.split("\n").map(ctx.text).join("\n"),
    font: spanFont(n.style.font, s),
    underline: s.underline,
  }));
}

/** Rita en text från markören och flytta markören förbi den. `indent` smalnar av ramen från vänster. */
export function drawText(outer: DrawCtx, n: TextNode): void {
  const ctx: DrawCtx = { ...outer, frame: { left: outer.frame.left + n.indent, width: outer.frame.width - n.indent } };
  const { cursor, frame } = ctx;
  const measure: Measure = (text, font) => ctx.writer.width(text, font, n.style.size);
  const lines = wrapPieces(piecesOf(ctx, n), measure, frame.width);
  cursor.ensure(Math.max(n.keep, n.style.leading));
  cursor.y += n.spaceBefore;
  lines.forEach((line, i) => {
    if (i > 0) cursor.ensure(n.style.leading);
    drawTextLine(ctx, n, line, measure);
    cursor.y += n.style.leading;
  });
  cursor.y += n.spaceAfter;
}
