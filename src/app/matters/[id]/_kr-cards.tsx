"use client";

/**
 * KR-korten i ärendets Fakturering (#828, #2298): ett kort per kostnadsräkning
 * som väntar på domstolens beslut, äldst först som i listan under dem. Varje
 * kort och dess knappar verkar på sin egen körning. Utbrutet ur
 * `_billing-panel.tsx` på samma sätt som `_billing-runs-list.tsx`.
 */

import { useMatterDocuments } from "@/lib/client/documents/use-matter-documents";
import { useTRPCClient } from "@/lib/client/trpc";
import {
  availableKrActions, canVoidKostnadsrakning, isActiveKr, krStateOf, type KostnadsrakningAction, type KostnadsrakningState,
} from "@/lib/shared/billing/kostnadsrakning-flow";
import type { BillingRunId, MatterId } from "@/lib/shared/schemas/ids";
import { krCardSuffix, openKrDoc, pickKrDoc, runDateOf, type BillingRunRow, type KrDocInfo } from "./_billing-runs-list";

function useKrDocument(matterId: MatterId, run: BillingRunRow): KrDocInfo | null {
  return pickKrDoc(useMatterDocuments(matterId) ?? [], run);
}

/** Knapparnas åtgärder; var och en får kortets egen körning. */
export interface KrCardHandlers {
  onRegistreraBeslut: (id: BillingRunId) => void;
  onOverklaga: (id: BillingRunId) => void;
  onSkapaFaktura: (id: BillingRunId) => void;
  /** Ångrar körningen (anropas först efter bekräftelse). */
  onVoid: (id: BillingRunId) => void;
}

interface KrCardProps {
  matterId: MatterId; run: BillingRunRow;
  onRegistreraBeslut: () => void; onOverklaga: () => void; onSkapaFaktura: () => void;
  onAngra?: (() => void) | undefined;
}

/**
 * Kostnadsräknings-kort (#828) — KR:ns dokument och de tillåtna nästa-stegen (registrera beslut → skapa faktura /
 * överklaga → registrera hovrättens beslut). Ersätter den gamla dom-bannern.
 */
function KostnadsrakningCard({ matterId, run, onRegistreraBeslut, onOverklaga, onSkapaFaktura, onAngra }: KrCardProps) {
  const doc = useKrDocument(matterId, run);
  const client = useTRPCClient();
  const state = krStateOf(run);
  return (
    <div className="mx-2 my-2 rounded border border-amber-300 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div className="text-sm text-amber-900 space-y-1">
        {/* Status, dömt belopp och övriga händelser står i ärendets Anteckningar
            (#1221) — kortet bär bara dokumentet och nästa steg. */}
        <div><strong>Kostnadsräkning</strong>{krCardSuffix(run)}</div>
        {doc && (
          <div className="text-xs text-amber-800">
            Dokument:{" "}
            <button type="button" onClick={() => void openKrDoc(doc, client)}
              className="underline hover:text-amber-900 text-amber-900 cursor-pointer">{doc.fileName}</button>
          </div>
        )}
      </div>
      <KrCardButtons state={state} onRegistreraBeslut={onRegistreraBeslut} onOverklaga={onOverklaga} onSkapaFaktura={onSkapaFaktura} onAngra={onAngra} />
    </div>
  );
}

type KrButtonHandlers = Pick<KrCardProps, "onRegistreraBeslut" | "onOverklaga" | "onSkapaFaktura">;

const PRIMARY = "text-xs px-3 py-1 bg-amber-600 text-white rounded hover:bg-amber-700";
const OUTLINE = "text-xs px-3 py-1 border border-amber-600 text-amber-800 rounded hover:bg-amber-100";

/**
 * Kortets knapp per åtgärd (#2359), uttryckligen: en ny åtgärd i maskinen måste
 * få en rad här. Registrera, hovrättens beslut och Rätta beslut öppnar samma
 * dialog, som väljer rubrik ur tillståndet. Att göra om fakturan sker från
 * fakturan (Fel på fakturan?) och är ingen knapp.
 */
const KR_ACTION_BUTTONS: Readonly<Record<KostnadsrakningAction, { label: string; className: string; handler: keyof KrButtonHandlers } | null>> = {
  REGISTRERA_BESLUT: { label: "Registrera beslut", className: PRIMARY, handler: "onRegistreraBeslut" },
  REGISTRERA_HOVRATT_BESLUT: { label: "Registrera hovrättens beslut", className: PRIMARY, handler: "onRegistreraBeslut" },
  SKAPA_FAKTURA: { label: "Skapa faktura", className: "text-xs px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700", handler: "onSkapaFaktura" },
  RATTA_BESLUT: { label: "Rätta beslut", className: OUTLINE, handler: "onRegistreraBeslut" },
  OVERKLAGA: { label: "Överklaga prutning", className: OUTLINE, handler: "onOverklaga" },
  GOR_OM_FAKTURA: null,
};

/** KR-kortets nästa-stegs-knappar — vilka som visas styrs av availableKrActions. */
function KrCardButtons({ state, onAngra, ...handlers }: KrButtonHandlers & {
  state: KostnadsrakningState;
  /** Satt bara när kostnadsräkningen får ångras (före domstolens beslut, #1121). */
  onAngra?: (() => void) | undefined;
}) {
  return (
    <div className="flex gap-2 whitespace-nowrap">
      {availableKrActions(state).map((action) => {
        const button = KR_ACTION_BUTTONS[action];
        return button && <button key={action} onClick={handlers[button.handler]} className={button.className}>{button.label}</button>;
      })}
      {onAngra && <button onClick={onAngra} className="text-xs px-3 py-1 border border-gray-400 text-gray-700 rounded hover:bg-gray-100">Ångra kostnadsräkning</button>}
    </div>
  );
}

/** Ångra-åtgärden för KR-kortet — bara när den är tillåten, och efter bekräftelse. */
function angraHandler(run: BillingRunRow, voidKr: (id: BillingRunId) => void): (() => void) | undefined {
  if (!canVoidKostnadsrakning(run)) return undefined;
  return () => {
    const ok = confirm("Ångra kostnadsräkningen? Tidposter och utlägg låses upp så att du kan komplettera och skapa en ny. Det genererade kostnadsräkningsdokumentet tas bort ur ärendets dokument.");
    if (ok) voidKr(run.id);
  };
}

/** Väntande kostnadsräkningar (≠ FAKTURERAD, #828) i inskickningsordning, äldst först. */
export function activeKrRuns(rows: readonly BillingRunRow[]): BillingRunRow[] {
  const time = (r: BillingRunRow): number => new Date(runDateOf(r)).getTime();
  return rows.filter(isActiveKr).sort((a, b) => time(a) - time(b));
}

/** Ett KR-kort per väntande kostnadsräkning; varje knapp får kortets körning. */
export function KostnadsrakningCards({ matterId, rows, handlers }: { matterId: MatterId; rows: readonly BillingRunRow[]; handlers: KrCardHandlers }) {
  return (
    <>
      {activeKrRuns(rows).map((run) => (
        <KostnadsrakningCard key={run.id} matterId={matterId} run={run}
          onRegistreraBeslut={() => handlers.onRegistreraBeslut(run.id)}
          onOverklaga={() => handlers.onOverklaga(run.id)}
          onSkapaFaktura={() => handlers.onSkapaFaktura(run.id)}
          onAngra={angraHandler(run, handlers.onVoid)} />
      ))}
    </>
  );
}
