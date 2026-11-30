/**
 * Resförslaget i tidsformuläret (#2295): när beskrivningen av en ny arbetspost
 * nämner en av byråns reseplatser (#2293) föreslås tidsspillan, milersättning
 * och parkering eller tågbiljett. Den här modulen är ren logik utan I/O:
 * raderna ur platsen, färdsättet och profilens kr/mil, och vilka anrop som ska
 * göras när arbetsposten sparas. Förebild: `standard-atgard.ts`.
 *
 * Förslaget sparar inget själv. Raderna är debiterbara som en manuellt inlagd
 * rad (`billable: true`, som `mileageExpensePayload`), och tidsspillan skickas
 * utan timpris så att servern sätter tidsspillanpriset (`rateOnCreate`).
 */

import type { VatRate } from "./billing/vat";
import { mileageAmountOre, mileageExpensePayload, type MileageExpensePayload, type MileageTrip } from "./mileage-rate";
import type { TimeEntryKind } from "./schemas/enums";
import type { TravelPlace } from "./travel-places";

/** Hur juristen reser: bil ger milersättning och parkering, tåg en tågbiljett. */
export const TRAVEL_MODES = ["BIL", "TAG"] as const;
/** Färdsättet: bil eller tåg. */
export type TravelMode = (typeof TRAVEL_MODES)[number];

/** Typvakt för ett valt färdsätt (värdet ur en `<select>`). */
export function isTravelMode(v: unknown): v is TravelMode {
  return (TRAVEL_MODES as readonly unknown[]).includes(v);
}

/** Varifrån resan utgår, i milersättningens Från. */
export const TRAVEL_ORIGIN = "Kontoret";

/** Momsen på en parkeringsavgift, i basis points. */
export const PARKING_VAT_RATE: VatRate = 2500;
/** Momsen på en tågbiljett (persontransport), i basis points. */
export const TRAIN_VAT_RATE: VatRate = 600;

/** Tidsspillanraden. */
export interface SpillRow {
  include: boolean;
  minutes: number;
  description: string;
  kind: TimeEntryKind;
}

/** Milersättningsraden; `krPerMil` null när profilen saknar belopp. */
export interface MileageRow {
  include: boolean;
  from: string;
  to: string;
  mil: number | null;
  krPerMil: number | null;
}

/** Parkerings- eller tågbiljettsraden; beloppet i kr exkl. moms, null = tomt. */
export interface CostRow {
  include: boolean;
  description: string;
  amountKr: number | null;
  vatRate: VatRate;
}

/** Hela förslaget för en plats och ett färdsätt. */
export interface TravelSuggestion {
  placeId: string;
  placeName: string;
  mode: TravelMode;
  spill: SpillRow;
  /** Bara med bil, och bara när platsen har mil. */
  mileage: MileageRow | null;
  cost: CostRow;
}

/** Tidsspillanpostens indata till `timeEntry.create` (utan ärende och utan timpris). */
export interface SpillCall {
  date: string;
  minutes: number;
  description: string;
  kind: TimeEntryKind;
  billable: true;
}

/** Ett vanligt utlägg till `expense.create` (utan ärende). */
export interface CostCall {
  date: string;
  /** Öre exkl. moms. */
  amount: number;
  description: string;
  billable: true;
  vatRate: VatRate;
  vatIncluded: false;
  passThrough: false;
}

/** Ett utlägg som ska sparas, med en nyckel som är stabil mellan försöken. */
export interface ExpenseCall {
  key: "mileage" | "cost";
  input: MileageExpensePayload | CostCall;
}

/** Anropen förslaget ger, i ordning: tidsspillan, sedan utläggen. */
export interface TravelCalls {
  spill: SpillCall | null;
  expenses: ExpenseCall[];
}

/** Tidsspillanens standardtext, eller platsens egen text. */
export function spillDescription(place: TravelPlace): string {
  return place.text ?? `Spilltid i samband med resa från kontoret – ${place.name} t/r`;
}

function mileageRow(place: TravelPlace, krPerMil: number | null): MileageRow | null {
  if (place.mil === null) return null;
  return { include: true, from: TRAVEL_ORIGIN, to: place.name, mil: place.mil, krPerMil };
}

function costRow(place: TravelPlace, mode: TravelMode): CostRow {
  return mode === "BIL"
    ? { include: true, description: "Parkeringsavgift", amountKr: null, vatRate: PARKING_VAT_RATE }
    : { include: true, description: `Tågbiljett – ${place.name} t/r`, amountKr: null, vatRate: TRAIN_VAT_RATE };
}

/**
 * Byt färdsätt: utläggen fylls i på nytt ur platsen, tidsspillanraden (som
 * juristen kan ha ändrat) behålls.
 */
export function withTravelMode(
  s: TravelSuggestion, place: TravelPlace, mode: TravelMode, krPerMil: number | null,
): TravelSuggestion {
  return { ...s, mode, mileage: mode === "BIL" ? mileageRow(place, krPerMil) : null, cost: costRow(place, mode) };
}

/** Förslaget för en plats: alla rader ikryssade, utläggen utan belopp. */
export function suggestTravel(place: TravelPlace, mode: TravelMode, krPerMil: number | null): TravelSuggestion {
  const spill: SpillRow = { include: true, minutes: place.minutes, description: spillDescription(place), kind: "TIDSSPILLAN" };
  const base: TravelSuggestion = { placeId: place.id, placeName: place.name, mode, spill, mileage: null, cost: costRow(place, mode) };
  return withTravelMode(base, place, mode, krPerMil);
}

/** Milersättningens belopp i öre; 0 när något saknas. */
export function mileageRowOre(row: MileageRow): number {
  return row.mil && row.krPerMil ? mileageAmountOre(row.mil, row.krPerMil) : 0;
}

/** Kostnadsradens belopp i öre exkl. moms; 0 när det är tomt. */
export function costRowOre(row: CostRow): number {
  return Math.round((row.amountKr ?? 0) * 100);
}

function spillCall(row: SpillRow, date: string): SpillCall | null {
  if (!row.include || row.minutes <= 0) return null;
  return { date, minutes: row.minutes, description: row.description, kind: row.kind, billable: true };
}

/** Komplett resa, eller null så länge något fält saknas (som `_mileage-form.tsx`). */
function mileageTrip(row: MileageRow, date: string): MileageTrip | null {
  const from = row.from.trim();
  const to = row.to.trim();
  if (!row.mil || !row.krPerMil || !from || !to) return null;
  return { date, from, to, mil: row.mil, krPerMil: row.krPerMil };
}

function mileageCall(row: MileageRow | null, date: string): ExpenseCall[] {
  const trip = row?.include ? mileageTrip(row, date) : null;
  if (!trip || mileageAmountOre(trip.mil, trip.krPerMil) <= 0) return [];
  return [{ key: "mileage", input: mileageExpensePayload(trip) }];
}

function costCall(row: CostRow, date: string): ExpenseCall[] {
  const amount = costRowOre(row);
  if (!row.include || amount <= 0) return [];
  const input: CostCall = {
    date, amount, description: row.description, billable: true,
    vatRate: row.vatRate, vatIncluded: false, passThrough: false,
  };
  return [{ key: "cost", input }];
}

/**
 * Anropen som ska göras efter arbetsposten, med dess datum. En urkryssad rad
 * och en rad utan belopp (tid 0, tomt belopp, mil × kr/mil = 0) ger inget anrop.
 */
export function travelCalls(s: TravelSuggestion | null, date: string): TravelCalls {
  if (!s) return { spill: null, expenses: [] };
  return { spill: spillCall(s.spill, date), expenses: [...mileageCall(s.mileage, date), ...costCall(s.cost, date)] };
}
