/**
 * Reglerna som båda motorns utdata (PDF och Word, ADR 0042) följer när ett
 * layoutträd ritas: bilderna mallen når, var sidnumren får stå och var en
 * sidbrytning får stå. Ett brott är ett `LayoutError`, samma text i båda.
 */

import type { OrgImage } from "@/lib/shared/org-image";
import { LayoutError } from "./markup-parser";
import { PAGE_COUNT_TOKEN, PAGE_NUMBER_TOKEN } from "./template-source";

/** Bilderna mallen når med `<image src="namn">`; null = bilden saknas (rutan står tom). */
export type LayoutImages = Readonly<Record<string, OrgImage | null>>;

/** Bilden `src`, eller null när den saknas. Ett namn mallen inte får är ett `LayoutError`. */
export function layoutImage(images: LayoutImages, src: string): OrgImage | null {
  if (!Object.hasOwn(images, src)) {
    throw new LayoutError(`<image src="${src}">: ingen bild med det namnet (finns: ${Object.keys(images).join(", ") || "inga"}).`);
  }
  return images[src] ?? null;
}

/** Huvudflödets text: sidnummer hör hemma i sidhuvud/sidfot. */
export function assertBodyText(raw: string): void {
  if (raw.includes(PAGE_NUMBER_TOKEN) || raw.includes(PAGE_COUNT_TOKEN)) {
    throw new LayoutError("{{pageNumber}} och {{pageCount}} får bara stå i <page-header> eller <page-footer>.");
  }
}

/** Felet för en `<page-break/>` i ett fast placerat flöde (`where`: `<block>`, `<page-header>` …). */
export function pageBreakNotAllowed(where: string): LayoutError {
  return new LayoutError(`<page-break/> kan inte stå i ${where}.`);
}
