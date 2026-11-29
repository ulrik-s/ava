"use client";

/**
 * Reseräkning (#2296): knappen på Rapporter och dialogen med en månad i taget.
 * Gäller personen i fältet Advokat (`resolveSubject`), som resten av rapporten:
 * vid **Alla**, och tills rollen är känd, är knappen avstängd. Filen byggs i
 * klienten (`_travel-claim-csv.ts`), som tidsrapportens export.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DayStepper } from "@/components/ui/day-stepper";
import { Modal } from "@/components/ui/modal";
import { useTRPC } from "@/lib/client/trpc";
import { periodContaining } from "@/lib/shared/calendar-periods";
import { formatKr, formatQuantity } from "@/lib/shared/kr-format";
import type { UserId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { exportTravelClaimCsv, travelClaimMonthName, travelClaimTotals, type TravelClaim } from "./_travel-claim-csv";

/** Juristen reseräkningen gäller. */
export interface TravelClaimLawyer {
  userId: UserId;
  name: string;
}

const BUTTON_CLASS = "px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 disabled:opacity-50";
const NO_LAWYER_TITLE = "Välj en jurist i fältet Advokat";

/** "N bilresor, X km, Y kr att erhålla", eller att månaden saknar resor. */
export function travelClaimSummary(claim: TravelClaim): string {
  const { count, km, amountOre } = travelClaimTotals(claim.trips);
  if (count === 0) return "Inga bilresor med resefält den här månaden.";
  return `${count} ${count === 1 ? "bilresa" : "bilresor"}, ${formatQuantity(km)} km, ${formatKr(amountOre)} att erhålla`;
}

/** Dialogens innehåll: månaden mellan pilarna, summeringen och Ladda ner. */
function TravelClaimDialog({ lawyer, onClose }: { lawyer: TravelClaimLawyer; onClose: () => void }) {
  const [day, setDay] = useState(() => stockholmDay(new Date()));
  const month = periodContaining(day, "month");
  const t = useTRPC();
  const claim = useQuery(t.reports.travelClaim.queryOptions({ from: month.from, to: month.to, userId: lawyer.userId }));
  const data = claim.data;
  return (
    <Modal open title={`Reseräkning – ${lawyer.name}`} onClose={onClose} widthClass="max-w-md">
      <div className="space-y-4 text-sm">
        <DayStepper ymd={day} onChange={setDay} unit="month">
          <span className="min-w-32 text-center font-medium text-gray-900">{travelClaimMonthName(month.from)}</span>
        </DayStepper>
        <p className="text-gray-700">{data ? travelClaimSummary(data) : "Laddar…"}</p>
        <button type="button" className={BUTTON_CLASS} disabled={!data?.trips.length}
          onClick={() => { if (data) exportTravelClaimCsv(data); }}>
          Ladda ner
        </button>
      </div>
    </Modal>
  );
}

/** Knappen **Reseräkning**; `lawyer` null (Alla, eller rollen inte känd) stänger av den. */
export function TravelClaimButton({ lawyer }: { lawyer: TravelClaimLawyer | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={!lawyer}
        title={lawyer ? "Laddar ner en månads bilresor som en CSV-fil för Excel" : NO_LAWYER_TITLE}
        className={BUTTON_CLASS}>
        Reseräkning
      </button>
      {open && lawyer && <TravelClaimDialog lawyer={lawyer} onClose={() => setOpen(false)} />}
    </>
  );
}
