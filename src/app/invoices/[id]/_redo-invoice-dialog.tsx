"use client";

/**
 * "Fel på fakturan?" (#2260) — EN ingång på fakturasidan för den som gjort fel.
 * Dialogen förklarar och erbjuder rätt väg för fakturans läge, enligt samma
 * regel som servern (`redoOption`):
 *   - ett obokfört utkast makuleras (numret kvar, posterna tillbaka),
 *   - en skickad eller bokförd faktura krediteras och görs om; därefter öppnas
 *     ärendets fakturering så att den rätta fakturan kan skapas direkt,
 *   - annars förklaras varför den inte kan göras om här.
 * En faktura ur en kostnadsräkning (#2359) görs om på samma sätt; punkterna
 * säger då att kostnadsräkningen går tillbaka till Beslutad, och efter en
 * kreditering öppnas ärendets Fakturering utan någon fakturadialog.
 * Slutregleringens två fakturor ur en kostnadsräkning (#2360) görs om
 * tillsammans: läget Gör om slutregleringen nämner båda med nummer och väg,
 * och regelns svar för paret kommer från servern (`settlementOption`).
 *
 * Mutationerna kommer som props (sidan äger dem); dialogen navigerar själv
 * till faktureringen efter en lyckad kreditering.
 */

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { shellPath } from "@/lib/client/demo/entity-href";
import { BILLING_SHORTCUT_PARAM } from "@/lib/shared/billing/billing-flow";
import {
  redoFactsOf, redoOption,
  type InvoiceOrigin, type RedoFacts, type RedoInvoice, type RedoOption, type SettlementRedoPart,
} from "@/lib/shared/billing/invoice-redo";
import { formatKr } from "@/lib/shared/kr-format";
import { ledgerRefOf, type LedgerRefRow } from "@/lib/shared/ledger-ref";
import type { InvoiceType } from "@/lib/shared/schemas/enums";

/** Texten för fakturans väg: rubrik, förklaring och bekräftelseknappen (saknas = ingen väg). */
export interface RedoCopy {
  lead: string;
  points: readonly string[];
  confirm?: string | undefined;
}

/** Det texten behöver om fakturan. */
interface CopyInput {
  invoiceNumber: string;
  amount: number;
  hasActivePlan: boolean;
  /** Fakturans ursprung (`redoFactsOf`): avgör vad som släpps med den. */
  origin: InvoiceOrigin;
}

/** En ensam fakturas väg när den kan göras om. */
type RedoWay = SettlementRedoPart["way"];

const POSTS_BACK = "Tidsposterna och utläggen kommer tillbaka under Fakturera.";
const KR_BACK = [
  "Kostnadsräkningen går tillbaka till Beslutad, och dess tidsposter och utlägg hör fortfarande till den.",
  "Prutningen enligt dom tas bort från fakturan.",
];

const KR_POINTS: Readonly<Record<RedoWay, readonly string[]>> = {
  void: [...KR_BACK, "Du kan sedan rätta beslutet och välja Skapa faktura på kostnadsräkningens kort."],
  credit: [...KR_BACK, "Ärendets fakturering öppnas sedan, där du kan rätta beslutet och välja Skapa faktura på kostnadsräkningens kort."],
};

/** Punkterna om vad som händer efteråt, per ursprung och väg. */
const AFTER_POINTS: Readonly<Record<InvoiceOrigin["kind"], Readonly<Record<RedoWay, readonly string[]>>>> = {
  none: {
    void: [POSTS_BACK, "Aconton som fakturan drog av kan dras av på nästa faktura."],
    credit: [POSTS_BACK, "Faktureringen öppnas sedan, så att du kan skapa den rätta fakturan direkt."],
  },
  kostnadsrakning: KR_POINTS,
  // Slutregleringens fakturor görs om som par (`settlement`); ensamma når de aldrig hit.
  settlement: KR_POINTS,
};

/** Punkterna efter delarna när slutregleringen görs om (#2360). */
const SETTLEMENT_POINTS = [
  "De aconton som klientfakturan drog av dras av igen när slutregleringen görs om.",
  "Byråns prutningspost tas bort.",
  "Kostnadsräkningen går tillbaka till Beslutad, så att beslutet kan rättas och Slutreglera (dom) göras igen.",
  "Ärendets fakturering öppnas sedan.",
];

/** Vad som händer med en av slutregleringens fakturor. */
function settlementPartPoint(part: SettlementRedoPart): string {
  return part.way === "void"
    ? `Faktura ${part.invoiceNumber} makuleras. Den finns kvar som annullerad med sitt nummer, som inte används igen.`
    : `Faktura ${part.invoiceNumber} krediteras. En kreditfaktura får ett nytt nummer och hänvisar till den.`;
}

/** Texten för läget Gör om slutregleringen. */
function settlementCopy(parts: readonly SettlementRedoPart[]): RedoCopy {
  const numbers = parts.map((p) => p.invoiceNumber).join(" och ");
  return {
    lead: `Fakturorna ${numbers} skapades tillsammans när kostnadsräkningen slutreglerades. Gör om slutregleringen.`,
    points: [...parts.map(settlementPartPoint), ...SETTLEMENT_POINTS],
    confirm: "Gör om slutregleringen",
  };
}

/** Dialogens text för vägen — ren funktion, så att varje läge kan prövas för sig. */
export function redoCopy(option: RedoOption, inv: CopyInput): RedoCopy {
  const nr = inv.invoiceNumber;
  switch (option.kind) {
    case "void":
      return {
        lead: `Faktura ${nr} är skapad men inte skickad eller bokförd. Makulera den och skapa en ny.`,
        points: [
          `Fakturan finns kvar som annullerad med sitt nummer ${nr}, som inte används igen.`,
          ...AFTER_POINTS[inv.origin.kind].void,
        ],
        confirm: `Makulera faktura ${nr}`,
      };
    case "credit":
      return {
        lead: `Faktura ${nr} är skickad eller bokförd och kan inte ändras eller makuleras. Kreditera den och gör om.`,
        points: [
          `En kreditfaktura på ${formatKr(-inv.amount)} får ett nytt nummer och hänvisar till faktura ${nr}, som annulleras.`,
          ...(inv.hasActivePlan ? ["Avbetalningsplanen avbryts."] : []),
          ...AFTER_POINTS[inv.origin.kind].credit,
        ],
        confirm: `Kreditera faktura ${nr} och gör om`,
      };
    case "settlement":
      return settlementCopy(option.parts);
    case "blocked":
      return { lead: option.reason, points: [] };
    default: {
      const never: never = option;
      return never;
    }
  }
}

/**
 * Genvägens värde efter en kreditering: aconto för ett aconto, annars faktura.
 * En faktura ur en kostnadsräkning (#2359) öppnar bara Fakturering (`1`), där
 * beslutet rättas och fakturan skapas på kostnadsräkningens kort.
 */
export function redoBillingShortcut(invoiceType: InvoiceType, origin: InvoiceOrigin): "ACCONTO" | "FINAL" | "1" {
  if (origin.kind !== "none") return "1";
  return invoiceType === "ACCONTO" ? "ACCONTO" : "FINAL";
}

/** Fakturan så som dialogen läser den (en delmängd av `invoice.getById`). */
export interface RedoDialogInvoice extends RedoInvoice, LedgerRefRow {
  matterId: string;
  invoiceNumber?: string | null | undefined;
  amount: number;
}

/**
 * Regelns svar i dialogen. För slutregleringens fakturor (#2360) gäller
 * parets svar från servern (`settlementOption`): `undefined` medan det hämtas,
 * `null` när fakturan inte hör till en kopplad slutreglering (då gäller
 * regeln för en ensam faktura).
 */
export function dialogOption(facts: RedoFacts, settlementOption: RedoOption | null | undefined): RedoOption {
  if (facts.origin.kind !== "settlement" || settlementOption === null) return redoOption(facts);
  return settlementOption ?? { kind: "blocked", reason: "Hämtar slutregleringens fakturor …" };
}

/** Behöver vägen en anledning (en kreditfaktura skapas)? */
function createsCredit(option: RedoOption): boolean {
  if (option.kind === "settlement") return option.parts.some((p) => p.way === "credit");
  return option.kind === "credit";
}

interface Props {
  inv: RedoDialogInvoice;
  /** Slutregleringens par (#2360, `billingRun.settlementRedoOption`); se `dialogOption`. */
  settlementOption?: RedoOption | null | undefined;
  paidOre: number;
  writtenOffOre: number;
  hasActivePlan: boolean;
  isPending: boolean;
  error: string | null;
  /** Makulera utkastet. */
  onVoid: () => Promise<unknown>;
  /** Kreditera och gör om, med valfri anledning på kreditfakturan. */
  onCredit: (notes: string | undefined) => Promise<unknown>;
  /** Gör om slutregleringen (#2360), med valfri anledning på kreditfakturorna. */
  onRedoSettlement: (notes: string | undefined) => Promise<unknown>;
  onClose: () => void;
}

/** Kör åtgärden; ett fel visas av sidan (`error`), så det sväljs här. */
async function attempt(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch {
    return false;
  }
}

export function RedoInvoiceDialog(props: Props) {
  const { inv, paidOre, writtenOffOre, hasActivePlan, isPending, error, onVoid, onClose } = props;
  const router = useRouter();
  const [notes, setNotes] = useState("");
  const notesId = useId();
  const facts = redoFactsOf(inv, { ledgerRef: ledgerRefOf(inv), paidOre, writtenOffOre });
  const option = dialogOption(facts, props.settlementOption);
  const copy = redoCopy(option, { invoiceNumber: inv.invoiceNumber ?? "(utan nummer)", amount: inv.amount, hasActivePlan, origin: facts.origin });

  const confirm = async (): Promise<void> => {
    if (option.kind === "void") {
      await onVoid();
      return;
    }
    const redo = option.kind === "settlement" ? props.onRedoSettlement : props.onCredit;
    if (!(await attempt(() => redo(notes.trim() || undefined)))) return;
    router.push(shellPath("matters", inv.matterId, undefined, { [BILLING_SHORTCUT_PARAM]: redoBillingShortcut(inv.invoiceType, facts.origin) }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div role="dialog" aria-labelledby={`${notesId}-title`} className="bg-white rounded-xl shadow-xl p-6 max-w-md w-full mx-4">
        <h3 id={`${notesId}-title`} className="font-semibold mb-2">Fel på fakturan?</h3>
        <p className="text-sm text-gray-700 mb-2">{copy.lead}</p>
        {copy.points.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-gray-600 space-y-1 mb-3">
            {copy.points.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
        {createsCredit(option) && (
          <div className="mb-3">
            <label htmlFor={notesId} className="block text-xs font-medium mb-1">Anledning (valfri, står på kreditfakturan)</label>
            <textarea id={notesId} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
              placeholder="T.ex. fel timpris" className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm" />
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-600 mb-2">{error}</p>}
        <div className="flex gap-2 justify-end mt-4">
          <button onClick={onClose} className="px-3 py-1.5 text-sm border border-gray-300 rounded">{copy.confirm ? "Avbryt" : "Stäng"}</button>
          {copy.confirm && (
            <button disabled={isPending} onClick={() => void attempt(confirm)}
              className="px-4 py-1.5 text-sm bg-orange-600 text-white rounded hover:bg-orange-700 disabled:opacity-50">
              {isPending ? "Arbetar…" : copy.confirm}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
