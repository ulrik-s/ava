"use client";

/**
 * KR-korten i ärendets Fakturering (#828, #2298): ett kort per kostnadsräkning
 * som väntar på domstolens beslut, äldst först som i listan under dem. Varje
 * kort och dess knappar verkar på sin egen körning. Utbrutet ur
 * `_billing-panel.tsx` på samma sätt som `_billing-runs-list.tsx`.
 */

import { useMatterDocuments } from "@/lib/client/documents/use-matter-documents";
import { useTRPCClient } from "@/lib/client/trpc";
import { krCanCreateInvoice } from "@/lib/shared/billing/billing-todo";
import { availableKrActions, canVoidKostnadsrakning, isActiveKr, krStateOf, type KostnadsrakningState } from "@/lib/shared/billing/kostnadsrakning-flow";
import type { BillingRunId, MatterId } from "@/lib/shared/schemas/ids";
import { krCardSuffix, openKrDoc, pickKrDoc, runDateOf, type BillingRunRow, type KrDocInfo } from "./_billing-runs-list";

function useKrDocument(matterId: MatterId, run: BillingRunRow): KrDocInfo | null {
  return pickKrDoc(useMatterDocuments(matterId) ?? [], run);
}

/** Etikett för KR:ns nästa beslut-knapp (tingsrätt först, sen hovrätt). */
function beslutButtonLabel(state: KostnadsrakningState): string {
  return state.status === "OVERKLAGAD" ? "Registrera hovrättens beslut" : "Registrera beslut";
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
      <KrCardButtons state={state} canInvoice={krCanCreateInvoice(run)} onRegistreraBeslut={onRegistreraBeslut} onOverklaga={onOverklaga} onSkapaFaktura={onSkapaFaktura} onAngra={onAngra} />
    </div>
  );
}

/** KR-kortets nästa-stegs-knappar — vilka som visas styrs av availableKrActions. */
function KrCardButtons({ state, canInvoice, onRegistreraBeslut, onOverklaga, onSkapaFaktura, onAngra }: {
  state: KostnadsrakningState;
  /** `krCanCreateInvoice` — samma predikat som Att bevakas "Skapa faktura för kostnadsräkningen". */
  canInvoice: boolean;
  onRegistreraBeslut: () => void; onOverklaga: () => void; onSkapaFaktura: () => void;
  /** Satt bara när kostnadsräkningen får ångras (före domstolens beslut, #1121). */
  onAngra?: (() => void) | undefined;
}) {
  const acts = availableKrActions(state);
  const canBeslut = acts.includes("REGISTRERA_BESLUT") || acts.includes("REGISTRERA_HOVRATT_BESLUT");
  return (
    <div className="flex gap-2 whitespace-nowrap">
      {canBeslut && <button onClick={onRegistreraBeslut} className="text-xs px-3 py-1 bg-amber-600 text-white rounded hover:bg-amber-700">{beslutButtonLabel(state)}</button>}
      {canInvoice && <button onClick={onSkapaFaktura} className="text-xs px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700">Skapa faktura</button>}
      {acts.includes("OVERKLAGA") && <button onClick={onOverklaga} className="text-xs px-3 py-1 border border-amber-600 text-amber-800 rounded hover:bg-amber-100">Överklaga prutning</button>}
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
