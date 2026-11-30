"use client";

/**
 * Fakturasidans specifikations- och avräkningskort (#2320): den persisterade
 * slutregleringen, tids-/utläggsspecen, acontoavdragen och slutfakturans
 * sammanställning. Utbrutna ur `_client.tsx` (filstorleken).
 */

import { Money } from "@/components/ui/money";
import { SECTION_CARD_CLASS } from "@/components/ui/section-tone";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { settlementRowText } from "@/lib/client/kostnadsrakning/faktura-avrakning";
import type { ChargeableExpense } from "@/lib/shared/billing/expense-vat";
import { buildSettlement } from "@/lib/shared/billing/invoice-detail-ledger";
import { specCardTotals, specLineOre } from "@/lib/shared/billing/invoice-specification";
import type { MatterSettlement } from "@/lib/shared/billing/rattshjalp";
import { invoiceBreakdown, type SettlementView } from "@/lib/shared/billing/settlement-view";
import { roundingOf } from "@/lib/shared/billing/whole-kronor";
import { formatDecimalHoursWithUnit, formatKr } from "@/lib/shared/kr-format";
import type { AmountRounding, InvoiceType } from "@/lib/shared/schemas/enums";
import type { AccontoDeductionRow, Inv, LedgerView } from "./_invoice-detail-types";

/** Det specifikationskortet läser av fakturan. */
interface SpecInvoice {
  invoiceType: InvoiceType;
  accontoBreakdown?: SettlementView | null | undefined;
  settlementBreakdown?: SettlementView | null | undefined;
  amountRounding?: AmountRounding | null | undefined;
  timeEntries?: SpecTimeRow[] | null | undefined;
  expenses?: SpecExpenseRow[] | null | undefined;
}

/** Primär specifikation: slutreglering (#876) visar den PERSISTERADE vyn (som dokumentet), övriga tids-/utläggsspecen. */
export function PrimarySpecCard({ inv }: { inv: SpecInvoice }) {
  const view = invoiceBreakdown(inv);
  return view ? <SettlementBreakdownCard view={view} /> : <SpecificationCard timeEntries={inv.timeEntries ?? []} expenses={inv.expenses ?? []} rounding={roundingOf(inv)} />;
}

/** Slutregleringens persisterade vy (#876): tidsspec-tabell + beloppstrappa + total,
 *  renderad ur `settlementBreakdown` så den är IDENTISK med faktura-dokumentet. */
function SettlementBreakdownCard({ view }: { view: SettlementView }) {
  // Á-pris (#891): härlett per rad (belopp/timmar) — arbete och tidsspillan har olika
  // taxor, så per-rad-priset visas i stället för en gemensam timkostnad.
  const aPrisOre = (l: SettlementView["timeLines"][number]) => (l.minutes > 0 ? Math.round(l.amountOre / (l.minutes / 60)) : 0);
  const totalMinutes = view.timeLines.reduce((s, l) => s + l.minutes, 0);
  const totalAmount = view.timeLines.reduce((s, l) => s + l.amountOre, 0);
  return (
    <div className={SECTION_CARD_CLASS}>
      <h2 className="font-semibold text-gray-900 mb-1">Specifikation</h2>
      <p className="text-sm text-gray-500 mb-2">Samma underlag och belopp som faktura-dokumentet.</p>
      {view.timeLines.length > 0 && (
        <table className="min-w-full text-sm mb-2">
          <thead>
            <tr className="text-left text-xs text-gray-500">
              <th className="py-1 font-normal">Datum</th>
              <th className="py-1 font-normal">Beskrivning</th>
              <th className="py-1 font-normal text-right">Á-pris</th>
              <th className="py-1 font-normal text-right">Antal</th>
              <th className="py-1 font-normal text-right">Totalt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {view.timeLines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="py-1.5 whitespace-nowrap">{new Date(l.date).toLocaleDateString("sv-SE")}</td>
                <td className="py-1.5">{l.description}</td>
                <td className="py-1.5 text-right font-mono whitespace-nowrap">{formatKr(aPrisOre(l))}/h</td>
                <td className="py-1.5 text-right whitespace-nowrap">{formatDecimalHoursWithUnit(l.minutes)}</td>
                <td className="py-1.5 text-right font-mono whitespace-nowrap">{formatKr(l.amountOre)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-gray-200 font-medium">
              <td className="py-1.5" colSpan={2}>Summa</td>
              <td></td>
              <td className="py-1.5 text-right whitespace-nowrap">{formatDecimalHoursWithUnit(totalMinutes)}</td>
              <td className="py-1.5 text-right font-mono whitespace-nowrap">{formatKr(totalAmount)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <dl className="divide-y divide-gray-100">
        {view.rows.map((r, i) => (
          <div key={i} className="flex items-center justify-between py-1.5">
            <dt className={`text-sm ${r.kind === "info" ? "text-gray-400" : "text-gray-600"}`}>{settlementRowText(r, formatKr)}</dt>
            <dd className={`text-sm font-mono ${r.kind === "deduct" ? "text-amber-700" : r.kind === "info" ? "text-gray-400" : "text-gray-700"}`}>
              {r.kind === "deduct" ? "−" : r.kind === "info" ? "(" : ""}{formatKr(r.amountOre)}{r.kind === "info" ? ")" : ""}
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between border-t border-gray-300 mt-1 pt-2">
          <dt className="text-sm font-semibold text-gray-900">{view.totalLabel}</dt>
          <dd className="text-sm font-mono font-semibold text-gray-900">{formatKr(view.totalOre)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** En tidsrad i underlaget (saknat timpris visas som 0). */
interface SpecTimeRow { id: string; date: Date | string; description: string; minutes: number; hourlyRate?: number | null | undefined }
/** En utläggsrad i underlaget. */
interface SpecExpenseRow extends ChargeableExpense { id: string; date: Date | string; description: string }


/** Rader för sammanställningskortet (negativa = avdrag). */
function settlementRows(s: MatterSettlement): Array<{ label: string; ore: number; strong?: boolean }> {
  const rows: Array<{ label: string; ore: number; strong?: boolean }> = [
    { label: "Upparbetat arvode", ore: s.arvodeOre },
    { label: "Utlägg", ore: s.utlaggOre },
  ];
  if (s.prutningOre !== 0) rows.push({ label: "Prutning (domstol)", ore: s.prutningOre });
  rows.push({ label: "Brutto", ore: s.bruttoOre, strong: true });
  if (s.accontoPaidOre !== 0) rows.push({ label: "Avgår betalda aconton", ore: -s.accontoPaidOre });
  rows.push({ label: "Slutfaktura", ore: s.slutfakturaOre, strong: true });
  if (s.paymentsOre !== 0) rows.push({ label: "Avgår inbetalt", ore: -s.paymentsOre });
  if (s.radgivningOre !== 0) {
    rows.push({ label: "Rådgivningstimme (rättshjälpstaxa, separat klientfaktura)", ore: s.radgivningOre });
  }
  rows.push({ label: "Utestående", ore: s.outstandingOre, strong: true });
  return rows;
}

/** FINAL-fakturans extra sektioner: accontoavdrag + ärende-sammanställning (#349). */
export function FinalInvoiceExtras({ inv, ledger }: { inv: Inv; ledger: LedgerView }) {
  // Slutregleringsfakturor (#876) visar redan allt i SettlementBreakdownCard.
  if (inv.invoiceType !== "FINAL" || inv.settlementBreakdown) return null;
  return (
    <>
      {ledger.accontoDeductions.length > 0 && <AccontoDeductions deductions={ledger.accontoDeductions} />}
      <SettlementSummaryCard settlement={buildSettlement(inv, ledger)} />
    </>
  );
}

/** Slutfaktura-sammanställning (#349 C): hela ärendets belopp + betalningar. */
function SettlementSummaryCard({ settlement }: { settlement: MatterSettlement }) {
  return (
    <div className={SECTION_CARD_CLASS}>
      <h2 className="font-semibold text-gray-900 mb-1">Sammanställning</h2>
      <p className="text-sm text-gray-500 mb-2">Hela ärendets belopp och betalningar.</p>
      <dl className="divide-y divide-gray-100">
        {settlementRows(settlement).map((r) => (
          <div key={r.label} className="flex items-center justify-between py-1.5">
            <dt className={r.strong ? "text-sm font-semibold text-gray-900" : "text-sm text-gray-600"}>{r.label}</dt>
            <dd className={`text-sm ${r.strong ? "font-semibold text-gray-900" : "text-gray-700"}`}><Money ore={r.ore} basis="gross" className="font-mono" /></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function SpecificationCard({ timeEntries, expenses, rounding }: { timeEntries: SpecTimeRow[]; expenses: SpecExpenseRow[]; rounding: AmountRounding }) {
  if (timeEntries.length === 0 && expenses.length === 0) return null;
  // Samma regler och samma avrundning som fakturan själv (#1438).
  const lineFor = (t: SpecTimeRow) => specLineOre(t.minutes, t.hourlyRate ?? 0, rounding);
  const expenseInclOf = (e: SpecExpenseRow) => specCardTotals([], [e], rounding).expensesGrossOre;
  const { arvodeVatOre: arvodeMomsOre, totalOre: summaUnderlag } = specCardTotals(timeEntries, expenses, rounding);
  return (
    <div className={SECTION_CARD_CLASS}>
      <h2 className="font-semibold mb-2">Underlag (specifikation)</h2>
      {timeEntries.length > 0 && (
        <div className="mb-2">
          <p className="text-xs font-medium text-gray-500 mb-1">Arbetad tid</p>
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th className="py-1 font-normal">Datum</th>
                <th className="py-1 font-normal">Beskrivning</th>
                <th className="py-1 font-normal text-right">Tid</th>
                <th className="py-1 font-normal text-right">Timpris</th>
                <th className="py-1 font-normal text-right">Belopp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {timeEntries.map((t) => (
                <tr key={t.id} className="align-top">
                  <td className="py-1.5 whitespace-nowrap">{new Date(t.date).toLocaleDateString("sv-SE")}</td>
                  <td className="py-1.5">{t.description}</td>
                  <td className="py-1.5 text-right whitespace-nowrap">{formatDecimalHoursWithUnit(t.minutes)}</td>
                  <td className="py-1.5 text-right"><Money ore={t.hourlyRate ?? 0} basis="net" className="font-mono" /></td>
                  <td className="py-1.5 text-right"><Money ore={lineFor(t)} basis="net" className="font-mono" /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between text-xs text-gray-500 mt-1">
            <span>Moms på arvodet (25 %)</span>
            <span className="font-mono">{formatKr(arvodeMomsOre)}</span>
          </div>
        </div>
      )}
      {expenses.length > 0 && (
        <div className="mb-2">
          <p className="text-xs font-medium text-gray-500 mb-1">Utlägg</p>
          <table className="min-w-full text-sm">
            <tbody className="divide-y divide-gray-100">
              {expenses.map((e) => (
                <tr key={e.id} className="align-top">
                  <td className="py-1.5 whitespace-nowrap">{new Date(e.date).toLocaleDateString("sv-SE")}</td>
                  <td className="py-1.5">{e.description}</td>
                  <td className="py-1.5 text-right"><Money ore={expenseInclOf(e)} basis="gross" className="font-mono" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="border-t pt-2 flex justify-between text-sm font-semibold">
        <span>Summa underlag</span>
        <Money ore={summaUnderlag} basis="gross" className="font-mono" />
      </div>
    </div>
  );
}

function AccontoDeductions({ deductions }: { deductions: AccontoDeductionRow[] }) {
  return (
    <div className={SECTION_CARD_CLASS}>
      <h2 className="font-semibold mb-2">Acontoavdrag</h2>
      <table className="min-w-full text-sm">
        <tbody className="divide-y divide-gray-100">
          {deductions.map((d: AccontoDeductionRow) => d.accontoInvoice && (
            <tr key={d.id} className="align-top">
              <td className="py-2">
                <EntityLink route="invoices" id={d.accontoInvoice.id} className="text-blue-600 hover:underline">
                  Aconto {new Date(d.accontoInvoice.invoiceDate).toLocaleDateString("sv-SE")}
                </EntityLink>
              </td>
              <td className="py-2 text-right">−<Money ore={d.accontoInvoice.amount} basis="gross" className="font-mono" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}