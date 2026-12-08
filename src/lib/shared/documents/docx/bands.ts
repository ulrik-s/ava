/**
 * Sidhuvud och sidfot i Word (ADR 0042, tillägget för #2406). Ett band med
 * `pages="all"` står på alla sidor, `first` bara på första och `rest` på
 * övriga. Har något band `first` eller `rest` får dokumentet en egen första
 * sida (`w:titlePg`) och delarna `first` och `default`; annars bara `default`.
 * Bandets innehåll står i en ram på bandets `top`, som i PDF:en.
 */

import type { LayoutDocument, PageBand } from "@/lib/shared/documents/layout-ast";
import type { DocxCtx } from "./context";
import { flowXml, frameAt } from "./flow";
import { EMPTY_PARAGRAPH } from "./paragraphs";
import { DocxRels } from "./rels";

/** Words två sidtyper vi använder: första sidan och övriga ("default"). */
export type BandType = "first" | "default";

/** Ett sidhuvud eller en sidfot som del i paketet. */
export interface BandPart {
  kind: "header" | "footer";
  type: BandType;
  /** Delens filnamn under `word/`, t.ex. `header1.xml`. */
  name: string;
  /** Delens innehåll (stycken och tabeller), utan rotelementet. */
  body: string;
  rels: DocxRels;
}

/** Sant när dokumentet behöver en egen första sida. */
export function hasTitlePage(layout: LayoutDocument): boolean {
  return [...layout.headers, ...layout.footers].some((b) => b.pages !== "all");
}

function showsOn(band: PageBand, type: BandType): boolean {
  if (band.pages === "all") return true;
  return type === "first" ? band.pages === "first" : band.pages === "rest";
}

function bandBody(ctx: DocxCtx, layout: LayoutDocument, bands: readonly PageBand[], where: string): string {
  const width = layout.width - layout.margins.left - layout.margins.right;
  const xml = bands.map((band) => {
    const frame = frameAt({ x: layout.margins.left, top: band.top, width, where }, band.children);
    return flowXml({ ...ctx, width, frame, spacing: { pending: 0 } }, band.children);
  }).join("");
  // En del ska sluta med ett stycke (inte en tabell); det tomma står i ramens utkant och tar ingen plats.
  return `${xml}${EMPTY_PARAGRAPH}`;
}

/**
 * Delarna för sidhuvuden och sidfötter. `ctx` ger familj, bilder och bilderna i
 * paketet; varje del får egna relationer.
 */
export function bandParts(ctx: Omit<DocxCtx, "rels">, layout: LayoutDocument): BandPart[] {
  const types: BandType[] = hasTitlePage(layout) ? ["first", "default"] : ["default"];
  const kinds: Array<[BandPart["kind"], readonly PageBand[], string]> = [
    ["header", layout.headers, "<page-header>"], ["footer", layout.footers, "<page-footer>"],
  ];
  return kinds.filter(([, bands]) => bands.length > 0).flatMap(([kind, bands, where]) => types.map((type, i): BandPart => {
    const rels = new DocxRels();
    const body = bandBody({ ...ctx, rels }, layout, bands.filter((b) => showsOn(b, type)), where);
    return { kind, type, name: `${kind}${i + 1}.xml`, body, rels };
  }));
}
