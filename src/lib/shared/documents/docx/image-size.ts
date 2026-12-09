/**
 * En bilds storlek i pixlar, läst ur PNG- eller JPEG-huvudet (#2406). Word
 * behöver bildens mått för att skala in den i rutan med bevarade proportioner,
 * som PDF:en gör med pdf-lib.
 */

import type { OrgImageMime } from "@/lib/shared/org-image";

/** Bredd och höjd i pixlar. */
export interface PixelSize {
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function u16(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}

function u32(bytes: Uint8Array, at: number): number {
  return ((u16(bytes, at) << 16) >>> 0) + u16(bytes, at + 2);
}

/** PNG: signaturen, sedan IHDR med bredd och höjd (big-endian) på byte 16 och 20. */
function pngSize(bytes: Uint8Array): PixelSize | undefined {
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return undefined;
  return { width: u32(bytes, 16), height: u32(bytes, 20) };
}

/** SOF-markörerna (C0–CF utom C4 DHT, C8 JPG och CC DAC) bär bildens mått. */
function isStartOfFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/** Markörer utan längdfält: TEM och RST0–RST7. */
function isStandalone(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

/** JPEG: segmenten i tur och ordning tills en SOF-markör (höjden före bredden). */
function jpegSize(bytes: Uint8Array): PixelSize | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (isStartOfFrame(marker)) return { width: u16(bytes, at + 7), height: u16(bytes, at + 5) };
    at += isStandalone(marker) ? 2 : 2 + u16(bytes, at + 2);
  }
  return undefined;
}

/** Bildens storlek, eller `undefined` när huvudet inte går att läsa eller en sida är 0. */
export function imagePixelSize(mime: OrgImageMime, bytes: Uint8Array): PixelSize | undefined {
  const size = mime === "image/png" ? pngSize(bytes) : jpegSize(bytes);
  return size && size.width > 0 && size.height > 0 ? size : undefined;
}
