/**
 * Byråns RESEPLATSER (#2293) — domstolar, häkten, polisstationer och orter som
 * juristerna reser till, med restid och mil tur och retur från kontoret.
 *
 * Listan är BYRÅKONFIGURATION, samma mönster som standardåtgärderna (#956): den
 * bor på organisationen, är identisk för alla och ändras bara av admin. Den här
 * modulen är ren logik utan I/O: schemat, normaliseringen när byrån sparar, och
 * vilka platser en text nämner (grunden för resförslaget i tidsformuläret).
 */

import { z } from "zod";
import { isAllowedMinutes, TIME_NOT_ALLOWED_MESSAGE } from "./time-hours";

export const travelPlaceSchema = z.object({
  /** Stabilt id (uuidv7 när platsen skapas). Inget refererar platsen. */
  id: z.string().min(1),
  /** Platsens namn, t.ex. domstolens. */
  name: z.string().min(1),
  /** Sökorden som känner igen platsen i en text. Minst ett i en sparad post
   *  (normaliseringen ger namnet som sökord när listan är tom). */
  keywords: z.array(z.string()),
  /** Restid tur och retur inklusive ställtid, i minuter. */
  minutes: z.number().int().positive(),
  /** Mil tur och retur, eller `null` för platser utan milersättning. */
  mil: z.number().positive().nullable(),
  /** Egen text för tidsspillan, eller `null`. */
  text: z.string().nullable(),
});

/** En av byråns reseplatser. */
export type TravelPlace = z.infer<typeof travelPlaceSchema>;

/**
 * Listan som INDATA när byrån sparar sina platser: varje plats restid måste
 * vara ett tillåtet tidsvärde (`time-hours`). Regeln ligger här och inte på
 * `travelPlaceSchema`, som även läser sparade byråer.
 */
export const travelPlacesInputSchema = z.array(travelPlaceSchema).superRefine((list, ctx) => {
  list.forEach((p, i) => {
    if (isAllowedMinutes(p.minutes)) return;
    ctx.addIssue({ code: "custom", path: [i, "minutes"], message: `Platsen ”${p.name}”: ${TIME_NOT_ALLOWED_MESSAGE}` });
  });
});

/** Trimmade sökord utan tomma och dubbletter; namnet när inga finns kvar. */
function normalizeKeywords(keywords: readonly string[], name: string): string[] {
  const list = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))];
  return list.length > 0 ? list : [name];
}

/**
 * Normalisera en inkommande lista (admin sparar hela listan): trimma texter,
 * släng poster utan namn, rensa sökorden, och dedupa på `id` — sista vinner,
 * som `normalizeStandardAtgarder`. En tom egen text blir `null`.
 */
export function normalizeTravelPlaces(list: readonly TravelPlace[]): TravelPlace[] {
  const byId = new Map<string, TravelPlace>();
  for (const p of list) {
    const name = p.name.trim();
    if (!name) continue;
    const id = p.id.trim();
    byId.set(id, { ...p, id, name, keywords: normalizeKeywords(p.keywords, name), text: p.text?.trim() || null });
  }
  return [...byId.values()];
}

/** Escapa ett sökord för användning i ett reguljärt uttryck. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Sant om sökordet står i början av ett ord i texten (tecknet före är ingen bokstav eller siffra). */
function mentions(text: string, keyword: string): boolean {
  const word = keyword.trim();
  if (!word) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}`, "iu").test(text);
}

/**
 * Platserna som texten nämner: alla där något sökord står i början av ett ord,
 * utan hänsyn till stora och små bokstäver. Längst restid först, och vid lika
 * restid i namnordning (svensk sortering).
 */
export function matchingTravelPlaces(text: string, places: readonly TravelPlace[]): TravelPlace[] {
  return places
    .filter((p) => p.keywords.some((k) => mentions(text, k)))
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name, "sv"));
}

/**
 * Byråns sparade platser, eller en tom lista. En rad som lästs utan
 * zod-standardvärden (t.ex. ur demo-lagret) kan sakna fältet.
 */
export function travelPlacesOf(org: { readonly travelPlaces?: readonly TravelPlace[] | null }): TravelPlace[] {
  return [...(org.travelPlaces ?? [])];
}
