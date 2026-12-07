/**
 * Reseräkningen som CSV för Excel (#2296): byggs i klienten ur
 * `reports.travelClaim`, med samma regler som tidsrapportens export
 * (`_report-csv.ts`, `src/lib/shared/csv.ts`). Omräkningen mil → km och
 * kr/mil → kr/km är grundens (`src/lib/shared/mileage-rate.ts`).
 */

import type { inferRouterOutputs } from "@trpc/server";
import { timeChartPeriodTitle } from "@/components/time/time-chart-labels";
import { downloadTextFile } from "@/lib/client/download-text";
import type { AppRouter } from "@/lib/server/routers/_app";
import { csvKrFromOre, num, text, toCsv, type CsvRow } from "@/lib/shared/csv";
import { matterLabel } from "@/lib/shared/matter-label";
import { kmFromMil, krPerKmFromKrPerMil } from "@/lib/shared/mileage-rate";
import { sumOf } from "./_report-csv";

/** Reseräkningen som dialogen hämtar. */
export type TravelClaim = NonNullable<inferRouterOutputs<AppRouter>["reports"]["travelClaim"]>;
type Trip = TravelClaim["trips"][number];

/** Kolumnrubrikerna i filen. */
export const TRAVEL_CLAIM_COLUMNS = ["Datum", "Ärende", "Från – Till", "Antal km", "Kr per km", "Att erhålla"] as const;

/** Månadens resor summerade: antal, km och att erhålla (öre). */
export interface TravelClaimTotals {
  count: number;
  km: number;
  amountOre: number;
}

/** Antal resor, km (ur summan av mil) och att erhålla. */
export function travelClaimTotals(trips: readonly Trip[]): TravelClaimTotals {
  return {
    count: trips.length,
    km: kmFromMil(sumOf(trips, (t) => t.mil)),
    amountOre: sumOf(trips, (t) => t.amountOre),
  };
}

/** Månadens namn för perioden som börjar `from`, t.ex. "november 2026". */
export function travelClaimMonthName(from: string): string {
  return timeChartPeriodTitle("month", from, new Date());
}

const kr = (ore: number) => text(csvKrFromOre(ore));

function tripRow(t: Trip): CsvRow {
  return [text(t.date), text(matterLabel(t)), text(`${t.from} – ${t.to}`), num(kmFromMil(t.mil)), num(krPerKmFromKrPerMil(t.krPerMil)), kr(t.amountOre)];
}

/** Filens rader: Period och Namn, en tom rad, kolumnerna, resorna och Summa. */
export function travelClaimCsvRows(claim: TravelClaim): CsvRow[] {
  const totals = travelClaimTotals(claim.trips);
  return [
    [text("Period"), text(travelClaimMonthName(claim.period.from))],
    [text("Namn"), text(claim.user.name)],
    [],
    TRAVEL_CLAIM_COLUMNS.map(text),
    ...claim.trips.map(tripRow),
    [text("Summa"), null, null, num(totals.km), null, kr(totals.amountOre)],
  ];
}

/** Ladda ner reseräkningen som `reserakning_<ÅÅÅÅ-MM>.csv`. */
export function exportTravelClaimCsv(claim: TravelClaim): void {
  const month = claim.period.from.slice(0, 7);
  downloadTextFile(`reserakning_${month}.csv`, toCsv(travelClaimCsvRows(claim)), "text/csv;charset=utf-8");
}
