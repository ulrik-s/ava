/**
 * Paketets relationer och bilder (#2406). Varje del (dokumentet, ett sidhuvud,
 * en sidfot) har sina egna relationer (`DocxRels`); bilderna ligger en gång i
 * `word/media` (`DocxMedia`) och nås från varje del som visar dem.
 */

import type { OrgImageMime } from "@/lib/shared/org-image";
import { escapeXml, XML_HEAD } from "./xml";

const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Relationstyperna paketet använder. */
export const REL_TYPES = {
  officeDocument: `${OFFICE_REL}/officeDocument`,
  header: `${OFFICE_REL}/header`,
  footer: `${OFFICE_REL}/footer`,
  image: `${OFFICE_REL}/image`,
  coreProperties: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
} as const;

interface Relationship {
  id: string;
  type: string;
  target: string;
}

/** En dels relationer: `rId1`, `rId2` … i den ordning de läggs till; samma mål ger samma id. */
export class DocxRels {
  private readonly list: Relationship[] = [];

  /** Relationen till `target` (sökväg relativt delen), id:t för den. */
  add(type: string, target: string): string {
    const found = this.list.find((r) => r.type === type && r.target === target);
    if (found) return found.id;
    const id = `rId${this.list.length + 1}`;
    this.list.push({ id, type, target });
    return id;
  }

  /** Sant när delen inte har några relationer. */
  get empty(): boolean {
    return this.list.length === 0;
  }

  /** Relationsdelen (`…/_rels/<del>.rels`). */
  xml(): string {
    const rows = this.list.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${escapeXml(r.target)}"/>`);
    return `${XML_HEAD}\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join("")}</Relationships>`;
  }
}

/** En bild i paketet: sökvägen under `word/` och innehållet. */
export interface MediaFile {
  path: string;
  bytes: Uint8Array;
}

const EXTENSIONS: Readonly<Record<OrgImageMime, string>> = { "image/png": "png", "image/jpeg": "jpeg" };

/** Paketets bilder (en fil per bildnamn) och ritningarnas löpnummer (`wp:docPr`). */
export class DocxMedia {
  private readonly files = new Map<string, MediaFile>();
  private drawings = 0;

  /** Bildens sökväg under `word/`; samma namn ger samma fil. */
  file(src: string, mime: OrgImageMime, bytes: Uint8Array): string {
    const existing = this.files.get(src);
    if (existing) return existing.path;
    const path = `media/image${this.files.size + 1}.${EXTENSIONS[mime]}`;
    this.files.set(src, { path, bytes });
    return path;
  }

  /** Nästa ritnings id, unikt i hela dokumentet. */
  nextDrawingId(): number {
    this.drawings += 1;
    return this.drawings;
  }

  /** Bilderna, i den ordning de lades till. */
  list(): MediaFile[] {
    return [...this.files.values()];
  }
}
