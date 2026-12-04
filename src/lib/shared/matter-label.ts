/**
 * Ärendets rad i listor och väljare (#2381): `<nummer> — <titel>`, med
 * ärendetypen sist när ärendet har en (`2026-0012 — Klient A — LVU`). Titeln
 * är ofta klientens namn, så typen skiljer klientens ärenden åt. Ren logik,
 * ingen I/O. Ärendetypen visas som den står på ärendet.
 */

/** Det ur ärendet som raden byggs av. */
export interface MatterLabelInput {
  matterNumber: string;
  title: string;
  /** Ärendetypen (fritext på ärendet). Saknas, `null` eller tom: ingen typ på raden. */
  matterType?: string | null;
}

/** `<nummer> — <titel>[ — <typ>]`; utan typ exakt som tidigare, utan avslutande tankstreck. */
export function matterLabel(m: MatterLabelInput): string {
  const base = `${m.matterNumber} — ${m.title}`;
  return m.matterType ? `${base} — ${m.matterType}` : base;
}
