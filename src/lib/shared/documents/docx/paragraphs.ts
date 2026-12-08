/**
 * Flödets stycken i Word (ADR 0042, tillägget för #2406): `<text>`, `<rule>`,
 * `<page-break>` och `<image>`. Varje funktion tar väntande `<spacer>` som
 * avstånd före, och flyttar ramens uppskattade läge förbi elementet.
 */

import type { ImageNode, RuleNode, TextNode } from "@/lib/shared/documents/layout-ast";
import { layoutImage, pageBreakNotAllowed } from "@/lib/shared/documents/layout-rules";
import { decodeOrgImage } from "@/lib/shared/org-image";
import { advance, takeSpaceBefore, type DocxCtx } from "./context";
import { imagePixelSize } from "./image-size";
import { REL_TYPES } from "./rels";
import { paragraphProps, runProps, runsXml } from "./runs";
import { borderSize, emu, hexColor } from "./units";
import { escapeXml } from "./xml";

/** "Håll ihop med nästa" när elementet kräver mer plats än sin egen höjd (mer än en rad). */
function keepsNext(keep: number, height: number): boolean {
  return keep > height;
}

/** `<text>`: ett stycke med radavståndet exakt `leading`, delarna som körningar. */
export function textXml(ctx: DocxCtx, n: TextNode): string {
  const before = takeSpaceBefore(ctx, n.spaceBefore);
  const pPr = paragraphProps({
    keepNext: keepsNext(n.keep, n.style.leading), frame: ctx.frame, before, after: n.spaceAfter,
    line: { pt: n.style.leading, rule: "exact" }, indentLeft: n.indent, align: n.align,
  });
  const runs = n.spans.map((s) => runsXml(s.text, runProps(ctx.family, n.style, s.underline), ctx.place)).join("");
  advance(ctx, before + n.style.leading + n.spaceAfter);
  return `<w:p>${pPr}${runs}</w:p>`;
}

/** Underkantlinjen för en `<rule>` (stycke) eller en tabellrad (`w:bottom`/`w:top`). */
export function borderXml(edge: "top" | "bottom", rule: RuleNode): string {
  return `<w:${edge} w:val="single" w:sz="${borderSize(rule.thickness)}" w:space="0" w:color="${hexColor(rule.color)}"/>`;
}

/** Ett tomt stycke så lågt som Word tillåter (1 pt), t.ex. sist i en del efter en tabell. */
export const EMPTY_PARAGRAPH = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>';

/** `<rule>`: ett tomt, lågt stycke med underkantlinje, indraget efter `indent` och `width`. */
export function ruleXml(ctx: DocxCtx, n: RuleNode): string {
  const before = takeSpaceBefore(ctx, n.spaceBefore);
  const right = n.width === undefined ? 0 : ctx.width - n.indent - n.width;
  const pPr = paragraphProps({
    keepNext: keepsNext(n.keep, n.thickness), frame: ctx.frame, border: `<w:pBdr>${borderXml("bottom", n)}</w:pBdr>`,
    before, after: n.spaceAfter, line: { pt: 1, rule: "exact" }, indentLeft: n.indent, indentRight: right,
  });
  advance(ctx, before + n.spaceAfter);
  return `<w:p>${pPr}</w:p>`;
}

/** `<page-break/>`: sidbrytning i huvudflödet; i en ram ett fel, som i PDF:en. */
export function pageBreakXml(ctx: DocxCtx): string {
  if (ctx.frame) throw pageBreakNotAllowed(ctx.frame.where);
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

/** Bilden inbäddad i textraden (`wp:inline`), `width` × `height` pt. */
function drawingXml(ctx: DocxCtx, src: string, rId: string, size: { width: number; height: number }): string {
  const id = ctx.media.nextDrawingId();
  const name = escapeXml(src);
  const ext = `cx="${emu(size.width)}" cy="${emu(size.height)}"`;
  return [
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${ext}/>`,
    `<wp:docPr id="${id}" name="${name}"/>`,
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>',
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>`,
    `<pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`,
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${ext}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`,
    "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>",
  ].join("");
}

/**
 * `<image>`: bilden inskalad i rutan med sina proportioner, i ett eget stycke
 * med justeringen. Saknas bilden (null), eller går dess huvud inte att läsa,
 * står rutan tom och tar ingen plats, som i PDF:en.
 */
export function imageXml(ctx: DocxCtx, n: ImageNode): string {
  const image = layoutImage(ctx.images, n.src);
  if (!image) return "";
  const { mime, bytes } = decodeOrgImage(image);
  const pixels = imagePixelSize(mime, bytes);
  if (!pixels) return "";
  const scale = Math.min(Math.min(n.width, ctx.width) / pixels.width, n.height / pixels.height);
  const size = { width: pixels.width * scale, height: pixels.height * scale };
  const rId = ctx.rels.add(REL_TYPES.image, ctx.media.file(n.src, mime, bytes));
  const before = takeSpaceBefore(ctx, n.spaceBefore);
  const pPr = paragraphProps({ keepNext: keepsNext(n.keep, n.height), frame: ctx.frame, before, after: n.spaceAfter, align: n.align });
  advance(ctx, before + n.height + n.spaceAfter);
  return `<w:p>${pPr}${drawingXml(ctx, n.src, rId, size)}</w:p>`;
}
