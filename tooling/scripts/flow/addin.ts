/**
 * Påminnelsen om Outlook-tillägget: Microsoft 365 admin center hämtar aldrig
 * ett eget tilläggs manifest igen, så när en release ändrar manifestet ska
 * statussidan påminna Ulrik. Rena funktioner utan I/O: minnet står i
 * statussidans egen text (som larmnycklarna i `health.ts`), och jämförelsen
 * mellan releaser injiceras.
 */
import { manifestVersion } from "../../../office-addin/manifest";
import type { ChangedFiles } from "./github";
import type { AddinSettings } from "./schema";

/** En väntande påminnelse: kryssrutan för releasen `tag`. */
export interface AddinRow { tag: string; ticked: boolean }

/** Vad förra statussidan mindes: den kvitterade releasen och kryssrutan som väntade. */
export interface AddinMemory { acked: string | null; row: AddinRow | null }

/** Påminnelsens nästa läge. `isNew` är sant när en rad dyker upp där ingen väntade (push). */
export interface AddinState { acked: string | null; pending: string | null; isNew: boolean }

const MARKER = /<!-- tillägg-kvitterat: (\S+) -->/;
const ROW = /^- \[([ xX])\] Uppdatera Outlook-tillägget i admin center \(([^,)]+), manifestversion [^)]*\)/m;

/** Läser markören och kryssrutan ur förra statussidan. */
export function readAddinMemory(body: string): AddinMemory {
  const row = ROW.exec(body);
  return {
    acked: MARKER.exec(body)?.[1] ?? null,
    row: row?.[2] === undefined ? null : { tag: row[2], ticked: row[1] !== " " },
  };
}

/** Sant om någon bevakad sökväg ändrats, eller om listan inte är hel (en missad påminnelse är värre än en onödig). */
export function manifestChanged(changed: ChangedFiles, paths: readonly string[]): boolean {
  return !changed.complete || changed.files.some((f) => paths.includes(f));
}

/** Steg 1: en ibockad ruta blir kvittens; annars gäller markören och raden som väntar. */
export function current(memory: AddinMemory): { acked: string | null; pending: string | null } {
  if (memory.row?.ticked === true) return { acked: memory.row.tag, pending: null };
  return { acked: memory.acked, pending: memory.row?.tag ?? null };
}

/** Steg 4–5: manifestet har (inte) ändrats sedan `from`. */
function advance(acked: string | null, pending: string | null, latest: string, changed: boolean): AddinState {
  if (changed) return { acked, pending: latest, isNew: pending === null };
  return pending === null ? { acked: latest, pending: null, isNew: false } : { acked, pending, isNew: false };
}

/**
 * Påminnelsens nästa läge efter releasen `latest`. `changedSince(from)` ger
 * filerna som skiljer `from` och `latest`; `paths` är de bevakade filerna.
 */
export function nextAddin(
  memory: AddinMemory,
  latest: string,
  changedSince: (from: string) => ChangedFiles,
  paths: readonly string[],
): AddinState {
  const { acked, pending } = current(memory);
  const from = pending ?? acked;
  if (from === null) return { acked: latest, pending: null, isNew: false };
  if (from === latest) return { acked, pending, isNew: false };
  return advance(acked, pending, latest, manifestChanged(changedSince(from), paths));
}

/** Raderna under "Väntar på dig": kryssrutan för releasen `pending` och de tre stegen under den. */
export function addinLines(pending: string, settings: AddinSettings): string[] {
  const version = manifestVersion({ AVA_VERSION: pending });
  return [
    `- [ ] Uppdatera Outlook-tillägget i admin center (${pending}, manifestversion ${version})`,
    `   1. Microsoft 365 admin center → Inställningar → Integrerade appar → AVA → Uppdatera tillägget, med manifestet ${settings.manifest_url}`,
    `   2. Kontrollera att admin center visar manifestversion ${version} eller senare, och att användarna får den nya versionen. Det kan ta 24–72 timmar.`,
    "   3. Outlook för Mac: uppdateras det inte, töm hela Wef-mappen (inte enskilda filer).",
  ];
}

/** Markörraden som minns den kvitterade releasen till nästa körning. */
export function addinMarker(acked: string): string {
  return `<!-- tillägg-kvitterat: ${acked} -->`;
}
