/**
 * Layoutträdets punkter (pt) och färger (RGB 0–1) i Words enheter (#2406):
 * twips (1/20 pt) för mått, halva punkter för teckenstorlek, åttondels punkter
 * för linjer, EMU för bilder och hex för färger.
 */

import type { LayoutColor } from "@/lib/shared/documents/layout-ast";

/** Punkter → twips (1/20 pt), heltal. */
export function twips(pt: number): number {
  return Math.round(pt * 20);
}

/** Punkter → halva punkter (`w:sz`), heltal. */
export function halfPoints(pt: number): number {
  return Math.round(pt * 2);
}

/** Punkter → EMU (12 700 per pt), bildernas mått. */
export function emu(pt: number): number {
  return Math.round(pt * 12_700);
}

/** Linjens tjocklek i åttondels punkter, inom det Word tillåter (2–96). */
export function borderSize(pt: number): number {
  return Math.min(96, Math.max(2, Math.round(pt * 8)));
}

/** RGB 0–1 → `RRGGBB`. */
export function hexColor(color: LayoutColor): string {
  return color.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}
