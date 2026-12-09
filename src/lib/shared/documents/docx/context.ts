/**
 * Kontexten när ett flöde skrivs som WordprocessingML (#2406): dokumentets
 * familj, bilderna, delens relationer, ramens bredd och, i ett fast placerat
 * flöde (`<block>`, sidhuvud, sidfot), ramens plats på sidan.
 *
 * Word bryter sidorna själv, så här finns ingen markör som i PDF:en. Bara i en
 * ram uppskattas läget (en rad per stycke), för att en tabell i ramen ska
 * kunna placeras under det som står före den.
 */

import type { FontFamily } from "@/lib/shared/documents/layout-ast";
import type { LayoutImages } from "@/lib/shared/documents/layout-rules";
import type { DocxMedia, DocxRels } from "./rels";

/** Var texten står: i huvudflödet (sidnummer är fel) eller i sidhuvud/sidfot (sidnummer blir fält). */
export type TextPlace = "body" | "band";

/** En ram förankrad i sidan (pt från sidans kanter). `top` = ramens överkant, `y` = uppskattat läge i den. */
export interface DocxFrame {
  x: number;
  width: number;
  /** Elementet ramen kommer ur, för felmeddelanden (`<block>`, `<page-header>` …). */
  where: string;
  top: number;
  y: number;
}

/** Allt ett flödeselement behöver för att skrivas. */
export interface DocxCtx {
  family: FontFamily;
  images: LayoutImages;
  media: DocxMedia;
  /** Relationerna för delen som skrivs (dokumentet, ett sidhuvud eller en sidfot). */
  rels: DocxRels;
  place: TextPlace;
  /** Ramens bredd (pt): linjernas och bildernas utrymme. */
  width: number;
  /** Ramen i ett fast placerat flöde; `undefined` i huvudflödet. */
  frame: DocxFrame | undefined;
  /** `<spacer>` som väntar på nästa stycke (pt, får vara negativt). */
  spacing: { pending: number };
}

/** Avståndet före ett element: väntande `<spacer>` plus elementets eget, aldrig under 0. */
export function takeSpaceBefore(ctx: DocxCtx, own: number): number {
  const before = Math.max(0, ctx.spacing.pending + own);
  ctx.spacing.pending = 0;
  return before;
}

/** Flytta ramens uppskattade läge (gör inget i huvudflödet). */
export function advance(ctx: DocxCtx, dy: number): void {
  if (ctx.frame) ctx.frame.y += dy;
}
