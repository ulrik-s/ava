/**
 * Milersättning (#1527): lagras som heltal öre per **km** (`users.mileage_rate`),
 * men visas och matas in i kr per **mil** som Skatteverket anger den (1 mil = 10 km).
 * Lagringen ändras inte; omräkningen finns bara här.
 */

import { z } from "zod";
import type { VehicleType } from "./schemas/enums";

/** Kilometer per mil. */
const KM_PER_MIL = 10;

/**
 * Skatteverkets skattefria schablon för milersättning per biltyp (#1528),
 * i öre per mil. Inkomstår 2026 (oförändrat sedan 2025).
 *
 * Källa: skatteverket.se, "Belopp och procent – inkomstår 2026"
 *   (https://www.skatteverket.se/privat/skatter/beloppochprocent/2026):
 *   egen bil 25 kr/mil, förmånsbil som drivs helt med el 9,50 kr/mil,
 *   förmånsbil som inte drivs helt med el 12 kr/mil.
 */
export const MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE = {
  OWN_CAR: 2500,
  COMPANY_CAR_ELECTRIC: 950,
  COMPANY_CAR_OTHER: 1200,
} as const satisfies Record<VehicleType, number>;

/** Lagrat värde (öre/km) → öre/mil, för beloppsvisning med `formatKr`. */
export function mileageRateOrePerMil(orePerKm: number): number {
  return orePerKm * KM_PER_MIL;
}

/** Lagrat värde (öre/km) → kr/mil som tal; inget värde → null (tomt fält). */
export function mileageRateKrPerMil(orePerKm: number | null | undefined): number | null {
  return orePerKm != null ? mileageRateOrePerMil(orePerKm) / 100 : null;
}

/** Avrundat till hundradelar, så att flyttalsfel (0,30000000000000004) inte syns. */
function hundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/** En resas längd i km ur mil (mil × 10), avrundad till hundradelar (#2296). */
export function kmFromMil(mil: number): number {
  return hundredths(mil * KM_PER_MIL);
}

/** Ersättningen i kr per km ur kr per mil (kr/mil ÷ 10), avrundad till hundradelar (#2296). */
export function krPerKmFromKrPerMil(krPerMil: number): number {
  return hundredths(krPerMil / KM_PER_MIL);
}

/** Kr/mil → lagrat värde (närmaste hela öre/km). */
export function mileageRateFromKrPerMil(krPerMil: number): number {
  return Math.round((krPerMil * 100) / KM_PER_MIL);
}

/** Skatteverkets schablon för biltypen, i kr/mil (#1528). */
export function standardMileageKrPerMil(vehicleType: VehicleType): number {
  return MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE[vehicleType] / 100;
}

/** Lagrat värde (öre/km) → formulärets text i kr/mil; inget värde → tomt fält. */
export function mileageRateToFormValue(orePerKm: number | null | undefined): string {
  const krPerMil = mileageRateKrPerMil(orePerKm);
  return krPerMil != null ? String(krPerMil) : "";
}

/** Formulärets text i kr/mil → lagrat värde (närmaste hela öre/km); tomt fält → inget värde. */
export function mileageRateFromFormValue(krPerMil: string): number | undefined {
  return krPerMil ? mileageRateFromKrPerMil(Number(krPerMil)) : undefined;
}

/**
 * Resan ett utlägg ersätter (#2292), sparad på utlägget (`expenses.trip`).
 * De fyra värdena sätts alltid tillsammans; `trip` null = utlägget är ingen resa.
 */
export const expenseTripSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  /** Antal mil, får ha decimaler. */
  mil: z.number().positive(),
  /** Ersättning i kr per mil för just den här resan. */
  krPerMil: z.number().positive(),
});

/** Resan ett utlägg ersätter (#2292). */
export type ExpenseTrip = z.infer<typeof expenseTripSchema>;

/** En resa som milersättning i ett ärende (#1529). */
export type MileageTrip = ExpenseTrip & {
  /** Resans datum, `YYYY-MM-DD`. */
  date: string;
};

/** Utläggets fält för en milersättning, i den form `expense.create` tar emot dem. */
export interface MileageExpensePayload {
  date: string;
  /** Öre exkl. moms. */
  amount: number;
  description: string;
  billable: true;
  vatRate: 0;
  vatIncluded: false;
  passThrough: false;
  /** Resan utlägget ersätter (#2292). */
  trip: ExpenseTrip;
}

const SV_DECIMAL = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 2 });

/** Milersättningens belopp i hela öre: mil × kr/mil. */
export function mileageAmountOre(mil: number, krPerMil: number): number {
  return Math.round(mil * krPerMil * 100);
}

/**
 * Resan → ett vanligt debiterbart utlägg (#1529). Ingen ingående moms att räkna
 * av (`vatRate` 0) och inget äkta utlägg, så 25 % läggs på vid debiteringen.
 */
export function mileageExpensePayload(trip: MileageTrip): MileageExpensePayload {
  const mil = SV_DECIMAL.format(trip.mil);
  const kr = SV_DECIMAL.format(trip.krPerMil);
  return {
    date: trip.date,
    amount: mileageAmountOre(trip.mil, trip.krPerMil),
    description: `Milersättning ${trip.from} – ${trip.to}, ${mil} mil à ${kr} kr`,
    billable: true,
    vatRate: 0,
    vatIncluded: false,
    passThrough: false,
    trip: { from: trip.from, to: trip.to, mil: trip.mil, krPerMil: trip.krPerMil },
  };
}
