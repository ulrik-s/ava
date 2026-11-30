"use client";

/**
 * Varningsbadge när ett rättshjälps-/rättsskyddsärende närmar sig taket (#793).
 * Visas när varningsgränsen i `coverageStatus` nås — påminner om att begära
 * utökad rättshjälp / utökat rättsskydd. Self-gating: renderar null för andra
 * betalningssätt / under taket.
 */

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/lib/client/trpc";
import { coverageStatus, type CoverageStatus } from "@/lib/shared/billing/coverage-cap";
import { formatKr } from "@/lib/shared/kr-format";
import type { PaymentMethod } from "@/lib/shared/schemas/enums";
import type { MatterId } from "@/lib/shared/schemas/ids";

interface Props {
  matterId: MatterId;
  paymentMethod: PaymentMethod | null | undefined;
  rattsskyddMaxOre: number | null;
  rattshjalpMaxTimmar: number | null;
  /** `compact` = ärendehuvudet (#1520): tätare, utan bottenmarginal. */
  layout?: CoverageCapLayout | undefined;
}

/** Var varningen sitter: i en panel (standard) eller kompakt i ärendehuvudet. */
export type CoverageCapLayout = "panel" | "compact";

const LAYOUT_CLASS: Record<CoverageCapLayout, string> = {
  panel: "mb-6 px-4 py-2",
  compact: "mt-1 px-3 py-1",
};

function usesCap(method: PaymentMethod | null | undefined): boolean {
  return method === "RATTSSKYDD" || method === "RATTSHJALP";
}

/** Minuter → timmar med en decimal (90 → 1.5). Tid, inte pengar — därför inte
 *  arvodesformeln `timeEntryValueOre`. */
function hoursOneDecimal(minutes: number): number {
  const hours = minutes / 60;
  return Math.round(hours * 10) / 10;
}

/** Upparbetat/tak som text (belopp resp. timmar). I timläget bär `usedOre`/
 *  `capOre` minuter, inte öre. */
function usageText(s: CoverageStatus): { used: string; cap: string } {
  if (s.kind === "amount") return { used: formatKr(s.usedOre), cap: formatKr(s.capOre) };
  return { used: `${hoursOneDecimal(s.usedOre)} tim`, cap: `${s.capOre / 60} tim` };
}

export function CoverageCapWarning({ matterId, paymentMethod, rattsskyddMaxOre, rattshjalpMaxTimmar, layout = "panel" }: Props) {
  const enabled = usesCap(paymentMethod);
  const t = useTRPC();
  const usage = useQuery(t.matter.coverageUsage.queryOptions({ matterId }, { enabled }));
  if (!enabled || !usage.data) return null;
  const status = coverageStatus({
    method: paymentMethod,
    rattsskyddMaxOre,
    rattshjalpMaxTimmar,
    billableMinutes: usage.data.billableMinutes,
    billableValueOre: usage.data.billableValueOre,
  });
  if (!status || !status.nearCap) return null;

  const { used, cap } = usageText(status);
  const pct = Math.round(status.ratio * 100);
  const what = paymentMethod === "RATTSHJALP" ? "utökad rättshjälp" : "utökat rättsskydd";
  const heading = status.overCap ? `Taket passerat (${pct} %)` : `Närmar sig taket (${pct} %)`;
  return (
    <div className={`${LAYOUT_CLASS[layout]} rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900 flex flex-wrap items-center gap-x-2 gap-y-1`}>
      <span className="font-semibold">⚠ {heading}</span>
      <span>{used} av {cap} upparbetat — be om {what}.</span>
    </div>
  );
}
