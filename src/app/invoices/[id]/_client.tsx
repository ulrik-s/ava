"use client";

/**
 * Fakturadetaljsida — sammanställer header, summering, modals och betalningar.
 * Detaljerad UI är extraherad till _underscore-prefixade child-moduler.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { useState } from "react";
import { PanelPage } from "@/components/layout/panel-page";
import { Money } from "@/components/ui/money";
import { SECTION_CARD_CLASS } from "@/components/ui/section-tone";
import { invalidateBillingSideEffects } from "@/lib/client/billing/invalidate-billing-side-effects";
import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { useRouteId } from "@/lib/client/demo/use-route-id";
import { settlementRowText } from "@/lib/client/kostnadsrakning/faktura-avrakning";
import { useTRPC } from "@/lib/client/trpc";
import type { AppRouter } from "@/lib/server/routers/_app";
import { specCardTotals, specLineOre } from "@/lib/shared/billing/invoice-specification";
import { computeMatterSettlement, computeRadgivningsavgift, isRadgivningInvoiced, type MatterSettlement } from "@/lib/shared/billing/rattshjalp";
import { invoiceBreakdown, type SettlementView } from "@/lib/shared/billing/settlement-view";
import { roundingOf, timeEntryValueOre } from "@/lib/shared/billing/whole-kronor";
import { computeInvoiceLedger } from "@/lib/shared/billing/write-off-calc";
import { formatDecimalHoursWithUnit, formatKr } from "@/lib/shared/kr-format";
import { ledgerRefOf } from "@/lib/shared/ledger-ref";
import { INVOICE_STATUS_LABELS, type AmountRounding, type PaymentMethod } from "@/lib/shared/schemas/enums";
import { asId, type InvoiceId } from "@/lib/shared/schemas/ids";
import { AmountHeading } from "./_amount-heading";
import { DispatchHistory } from "./_dispatch-history";
import { InvoiceActions } from "./_invoice-actions";
import { InvoiceDocumentsCard } from "./_invoice-documents";
import { InvoiceHeader } from "./_invoice-header";
import { invoiceLayout } from "./_invoice-layout";
import { LedgerBooking } from "./_ledger-booking";
import { PaymentModal } from "./_payment-modal";
import { PaymentsTable } from "./_payments-table";
import { PlanModal } from "./_plan-modal";
import { RedoInvoiceDialog } from "./_redo-invoice-dialog";
import { SendInvoiceModal } from "./_send-invoice-modal";
import { WriteOffModal } from "./_write-off-modal";

/** All state + mutationer för fakturadetaljsidan (sätter/öppnar modals, fel). */
function useInvoiceDetail(id: InvoiceId) {
  const t = useTRPC(), queryClient = useQueryClient(), billing = useBillingQueryUtils();
  const [showPayment, setShowPayment] = useState(false);
  const [showPlan, setShowPlan] = useState(false);
  const [showRedo, setShowRedo] = useState(false);
  const [showWriteOff, setShowWriteOff] = useState(false);
  const [showSend, setShowSend] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invalidateInvoice = (invoiceId: InvoiceId) => {
    void queryClient.invalidateQueries(t.invoice.getById.queryFilter({ id: invoiceId }));
    void queryClient.invalidateQueries(t.invoice.list.queryFilter());
  };
  const refetchAll = () => { invalidateBillingSideEffects(billing); invalidateInvoice(id); };
  /** Efter ett utskick: historiken, och fakturan (#392: utskick flippar DRAFT→SENT). */
  const onDispatchRecorded = (invoiceId: InvoiceId) => {
    void queryClient.invalidateQueries(t.invoiceDispatch.list.queryFilter({ invoiceId }));
    invalidateInvoice(invoiceId);
  };
  /** Lyckat svar: hämta om, stäng modalen (`close`) och nollställ felet; fel visas. */
  const closing = (close: () => void) => ({
    onSuccess: () => { refetchAll(); close(); setError(null); },
    onError: (e: { message: string }) => setError(e.message),
  });
  const recordPayment = useMutation(t.invoice.recordPayment.mutationOptions(closing(() => setShowPayment(false))));
  const createPlan = useMutation(t.invoice.createPaymentPlan.mutationOptions(closing(() => setShowPlan(false))));
  const cancelPlan = useMutation(t.invoice.cancelPaymentPlan.mutationOptions({ onSuccess: refetchAll }));
  const setStatus = useMutation(t.invoice.setStatus.mutationOptions({ onSuccess: refetchAll }));
  const writeOff = useMutation(t.invoice.writeOff.mutationOptions(closing(() => setShowWriteOff(false))));
  // "Fel på fakturan?" (#2260): makulera stänger dialogen; kreditera och gör om navigerar vidare.
  const voidDraft = useMutation(t.invoice.voidDraft.mutationOptions(closing(() => setShowRedo(false))));
  const creditAndRedo = useMutation(t.invoice.creditAndRedo.mutationOptions(closing(() => {})));

  return {
    onDispatchRecorded, error, setError,
    show: { payment: showPayment, plan: showPlan, redo: showRedo, writeOff: showWriteOff, send: showSend },
    setShowPayment, setShowPlan, setShowRedo, setShowWriteOff, setShowSend,
    recordPayment, createPlan, cancelPlan, setStatus, writeOff, voidDraft, creditAndRedo,
  };
}
type InvoiceDetailState = ReturnType<typeof useInvoiceDetail>;

type WriteOffRow = Inv["writeOffs"][number];
interface LedgerView {
  paidSum: number; writtenOffSum: number; writeOffs: WriteOffRow[]; outstanding: number;
  accontoDeductions: AccontoDeductionRow[]; accontoDeductionTotal: number; netAmount: number;
}

/** Kundfordrings-ledger (ADR 0007): outstanding = belopp − betalt − krediterat − avskrivet. */
function invoiceLedger(inv: Inv): LedgerView {
  const paidSum = inv.payments.reduce((s: number, p: { amount: number }) => s + p.amount, 0);
  const writeOffs = inv.writeOffs ?? [];
  const writtenOffSum = writeOffs.reduce((s, w) => s + w.amount, 0);
  const creditedSum = Math.abs(creditNoteOf(inv)?.amount ?? 0);
  const { outstanding } = computeInvoiceLedger(inv.amount, paidSum, creditedSum, writtenOffSum);
  const accontoDeductions = accontoDeductionsOf(inv);
  const accontoDeductionTotal = accontoDeductions.reduce((s, d) => s + (d.accontoInvoice?.amount ?? 0), 0);
  return { paidSum, writtenOffSum, writeOffs, outstanding, accontoDeductions, accontoDeductionTotal, netAmount: inv.amount - accontoDeductionTotal };
}

export default function InvoiceDetailClient({ id: paramId }: { id: string }) {
  // Static export: sentinel-shell för nya id:n → läs riktiga id:t ur URL:en.
  const id = asId<"InvoiceId">(useRouteId() ?? paramId);
  const t = useTRPC();
  const invoice = useQuery(t.invoice.getById.queryOptions({ id }));
  const s = useInvoiceDetail(id);

  if (invoice.isLoading) return <p className="p-6 text-sm text-gray-400">Laddar…</p>;
  if (invoice.error || !invoice.data) return <p className="p-6 text-sm text-red-600">Kunde inte ladda fakturan.</p>;
  const inv = invoice.data;
  const ledger = invoiceLedger(inv);

  const onCancelPlan = () => { if (inv.paymentPlan) s.cancelPlan.mutate({ planId: inv.paymentPlan.id }); };
  const panels = [
    { id: "summary", title: "Översikt", render: () => <><InvoiceSummaryCard inv={inv} ledger={ledger} s={s} /><CreditBanners inv={inv} /></> },
    { id: "spec", title: "Specifikation", render: () => <><PrimarySpecCard inv={inv} /><FinalInvoiceExtras inv={inv} ledger={ledger} /></> },
    { id: "documents", title: "Fakturadokument", render: () => <InvoiceDocumentsCard documents={inv.documents ?? []} /> },
    { id: "payments", title: "Betalningar", render: () => <InvoicePaymentsPanel inv={inv} ledger={ledger} onCancelPlan={onCancelPlan} /> },
    { id: "dispatch", title: "Utskick", render: () => <DispatchHistory invoiceId={inv.id} /> },
  ];

  return (
    <>
      <PanelPage page="invoice" panels={panels} defaultLayout={invoiceLayout} header={<div className="mb-2"><InvoiceHeader inv={inv} /></div>} />
      <InvoiceModals inv={inv} ledger={ledger} s={s} />
    </>
  );
}

/** Betalningar, ev. avbetalningsplan och avskrivningar — det som rör vad som kommit in. */
function InvoicePaymentsPanel({ inv, ledger, onCancelPlan }: { inv: Inv; ledger: LedgerView; onCancelPlan: () => void }) {
  return (
    <div className="space-y-2">
      {inv.paymentPlan && <PaymentPlanCard plan={inv.paymentPlan} onCancel={onCancelPlan} />}
      <PaymentsTable payments={inv.payments} paidSum={ledger.paidSum} />
      {ledger.writeOffs.length > 0 && <WriteOffsCard writeOffs={ledger.writeOffs} />}
    </div>
  );
}

/** Vita summerings-kortet: SummaryGrid + åtgärdsknappar + ev. notering. */
function InvoiceSummaryCard({ inv, ledger, s }: { inv: Inv; ledger: LedgerView; s: InvoiceDetailState }) {
  return (
    <div className={SECTION_CARD_CLASS}>
      <SummaryGrid
        inv={inv} paidSum={ledger.paidSum} writtenOffSum={ledger.writtenOffSum}
        outstanding={ledger.outstanding} accontoDeductionTotal={ledger.accontoDeductionTotal} netAmount={ledger.netAmount}
      />
      <InvoiceActions
        invoiceType={inv.invoiceType}
        status={inv.status}
        hasPlan={inv.paymentPlan?.status === "ACTIVE"}
        outstanding={ledger.outstanding}
        onShowPayment={() => s.setShowPayment(true)}
        onShowPlan={() => s.setShowPlan(true)}
        onShowRedo={() => s.setShowRedo(true)}
        onShowWriteOff={() => s.setShowWriteOff(true)}
        onShowSend={() => s.setShowSend(true)}
        onSetStatus={(status) => s.setStatus.mutate({ invoiceId: inv.id, status: status as Parameters<typeof s.setStatus.mutate>[0]["status"] })}
      />
      <LedgerBooking invoiceId={inv.id} status={inv.status} ledgerRef={ledgerRefOf(inv)} payments={inv.payments} />
      {inv.notes && <p className="mt-2 text-sm text-gray-600 border-t pt-3">{inv.notes}</p>}
    </div>
  );
}

/** Primär specifikation: slutreglering (#876) visar den PERSISTERADE vyn (som dokumentet), övriga tids-/utläggsspecen. */
function PrimarySpecCard({ inv }: { inv: Inv }) {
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

/** Alla åtgärds-modals (betalning, kredit, plan, avskrivning, skicka). */
function InvoiceModals({ inv, ledger, s }: { inv: Inv; ledger: LedgerView; s: InvoiceDetailState }) {
  return (
    <>
      {s.show.payment && (
        <PaymentModal invoiceId={inv.id} isPending={s.recordPayment.isPending} error={s.error}
          onSubmit={(data) => s.recordPayment.mutate(data)} onClose={() => s.setShowPayment(false)} />
      )}
      {s.show.redo && (
        <RedoInvoiceDialog inv={inv} paidOre={ledger.paidSum} writtenOffOre={ledger.writtenOffSum} hasActivePlan={inv.paymentPlan?.status === "ACTIVE"}
          isPending={s.voidDraft.isPending || s.creditAndRedo.isPending} error={s.error}
          onVoid={() => s.voidDraft.mutateAsync({ invoiceId: inv.id })}
          onCredit={(notes) => s.creditAndRedo.mutateAsync({ invoiceId: inv.id, ...(notes ? { notes } : {}) })}
          onClose={() => { s.setShowRedo(false); s.setError(null); }} />
      )}
      {s.show.plan && (
        <PlanModal invoiceId={inv.id} isPending={s.createPlan.isPending} error={s.error}
          onSubmit={(data) => s.createPlan.mutate(data)} onClose={() => s.setShowPlan(false)} />
      )}
      {s.show.writeOff && (
        <WriteOffModal invoiceId={inv.id} outstanding={ledger.outstanding} isPending={s.writeOff.isPending} error={s.error}
          onSubmit={(data) => s.writeOff.mutate(data)} onClose={() => { s.setShowWriteOff(false); s.setError(null); }} />
      )}
      {s.show.send && (
        <SendInvoiceModal
          invoiceId={inv.id}
          matterId={inv.matter.id}
          invoiceNumber={(inv as { invoiceNumber?: string | null }).invoiceNumber}
          amount={inv.amount}
          vatOre={(inv as { vatOre?: number | null }).vatOre}
          ocrReference={(inv as { ocrReference?: string | null }).ocrReference}
          invoiceDate={inv.invoiceDate} dueDate={inv.dueDate}
          invoiceType={inv.invoiceType}
          notes={inv.notes} purpose={inv.purpose}
          amountRounding={roundingOf(inv)}
          settlementBreakdown={invoiceBreakdown(inv)}
          matterNumber={inv.matter.matterNumber}
          matterTitle={inv.matter.title}
          onRecorded={() => s.onDispatchRecorded(inv.id)}
          onClose={() => s.setShowSend(false)}
        />
      )}
    </>
  );
}

function WriteOffsCard({ writeOffs }: { writeOffs: ReadonlyArray<{ amount: number; writtenOffAt?: string | Date; reason?: string | null | undefined }> }) {
  return (
    <div className="bg-white rounded-lg border border-red-200 p-2">
      <h2 className="font-semibold text-red-900 mb-2">Konstaterad kundförlust</h2>
      <table className="min-w-full text-sm">
        <tbody className="divide-y divide-gray-100">
          {writeOffs.map((w, i) => (
            <tr key={i} className="align-top">
              <td className="py-1.5 whitespace-nowrap text-gray-600">
                {w.writtenOffAt ? new Date(w.writtenOffAt).toLocaleDateString("sv-SE") : "—"}
              </td>
              <td className="py-1.5 text-gray-700">{w.reason ?? "Avskriven"}</td>
              <td className="py-1.5 text-right text-red-700">−<Money ore={w.amount} basis="gross" className="font-mono text-red-700" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Inv = NonNullable<inferRouterOutputs<AppRouter>["invoice"]["getById"]>;

// Boundary-vyer härleds direkt ur router-outputen (`invoice.getById` bär nu
// riktiga branded-typer hela vägen, #562) — inga castar behövs.
type AccontoDeductionRow = Inv["accontoDeductions"][number];
type CreditRefView = Inv["creditNote"];

const accontoDeductionsOf = (inv: Inv): AccontoDeductionRow[] => inv.accontoDeductions ?? [];
const creditNoteOf = (inv: Inv): CreditRefView => inv.creditNote ?? null;
const creditedInvoiceOf = (inv: Inv): CreditRefView => inv.creditedInvoice ?? null;

function SummaryGrid({
  inv, paidSum,
  writtenOffSum,
  outstanding,
  accontoDeductionTotal,
  netAmount,
}: {
  inv: Inv;
  paidSum: number;
  writtenOffSum: number;
  outstanding: number;
  accontoDeductionTotal: number;
  netAmount: number;
}) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
      <div><p className="text-xs text-gray-500">Status</p><p className="font-medium">{INVOICE_STATUS_LABELS[inv.status] ?? inv.status}</p></div>
      <div><AmountHeading /><p><Money ore={inv.amount} basis="gross" className="font-mono" /></p></div>
      {inv.invoiceType === "FINAL" && (
        <>
          <div><p className="text-xs text-gray-500">Acontoavdrag</p><p>−<Money ore={accontoDeductionTotal} basis="gross" className="font-mono" /></p></div>
          <div><p className="text-xs text-gray-500">Netto att betala</p><p><Money ore={netAmount} basis="gross" className="font-mono font-semibold" /></p></div>
        </>
      )}
      {inv.dueDate && <div><p className="text-xs text-gray-500">Förfallodatum</p><p>{new Date(inv.dueDate).toLocaleDateString("sv-SE")}</p></div>}
      <div><p className="text-xs text-gray-500">Betalat totalt</p><p><Money ore={paidSum} basis="gross" className="font-mono" /></p></div>
      {writtenOffSum > 0 && (
        <div><p className="text-xs text-gray-500">Avskrivet</p><p className="text-red-700">−<Money ore={writtenOffSum} basis="gross" className="font-mono text-red-700" /></p></div>
      )}
      <div><p className="text-xs text-gray-500">Utestående</p><p><Money ore={outstanding} basis="gross" className="font-mono font-semibold" /></p></div>
    </div>
  );
}

function CreditBanners({ inv }: { inv: Inv }) {
  const creditNote = creditNoteOf(inv);
  const creditedInvoice = creditedInvoiceOf(inv);
  return (
    <>
      {creditNote && (
        <div className="bg-orange-50 border border-orange-200 rounded-lg p-2 text-sm">
          <p className="font-medium text-orange-900">Denna faktura är krediterad.</p>
          <p className="text-orange-800 mt-1">
            <EntityLink route="invoices" id={creditNote.id} className="underline">
              Kreditfaktura {new Date(creditNote.invoiceDate).toLocaleDateString("sv-SE")}
            </EntityLink>
            {" "}— belopp <Money ore={creditNote.amount} basis="gross" />
          </p>
        </div>
      )}
      {inv.invoiceType === "CREDIT" && creditedInvoice && (
        <div className="bg-orange-50 border border-orange-200 rounded-lg p-2 text-sm">
          <p className="font-medium text-orange-900">Detta är en kreditfaktura.</p>
          <p className="text-orange-800 mt-1">
            Krediterar{" "}
            <EntityLink route="invoices" id={creditedInvoice.id} className="underline">
              faktura från {new Date(creditedInvoice.invoiceDate).toLocaleDateString("sv-SE")}
            </EntityLink>
            {" "}(ursprungligt belopp <Money ore={creditedInvoice.amount} basis="gross" />)
          </p>
        </div>
      )}
    </>
  );
}

function PaymentPlanCard({
  plan,
  onCancel,
}: {
  plan: NonNullable<Inv["paymentPlan"]>;
  onCancel: () => void;
}) {
  return (
    <div className="bg-white rounded-lg border border-indigo-200 p-2">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="font-semibold text-indigo-900">Avbetalningsplan</h2>
          <p className="text-sm text-gray-600 mt-1">
            <Money ore={plan.monthlyAmount} basis="gross" />/månad • dag {plan.dayOfMonth} • från {new Date(plan.startDate).toLocaleDateString("sv-SE")}
          </p>
          <p className="text-xs text-gray-500 mt-1">Status: {plan.status}</p>
          {plan.notes && <p className="text-xs text-gray-500 mt-1">{plan.notes}</p>}
        </div>
        {plan.status === "ACTIVE" && (
          <button onClick={onCancel} className="text-xs text-red-600 hover:underline">
            Avbryt planen
          </button>
        )}
      </div>
      {plan.reminders.length > 0 && (
        <div className="mt-2 pt-2 border-t">
          <p className="text-xs font-medium mb-2">Utskick</p>
          <ul className="text-xs text-gray-600 space-y-1">
            {plan.reminders.map((r: { id: string; type: string; dueMonth: string; sentAt: string | Date }) => (
              <li key={r.id}>
                {r.type === "DUE" ? "📅" : "⚠️"} {r.dueMonth} — {r.type === "DUE" ? "Månadspåminnelse" : "Förseningspåminnelse"} skickat {new Date(r.sentAt).toLocaleString("sv-SE")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type SpecTimeRow = Inv["timeEntries"][number];
type SpecExpenseRow = Inv["expenses"][number];

/** Bygg slutfaktura-sammanställningen (#349 C) ur fakturans spec + ledger.
 *  Rådgivningstimmen tas med när ärendets rådgivning är fakturerad (#1935). */
function buildSettlement(inv: Inv, ledger: LedgerView): MatterSettlement {
  const times = inv.timeEntries ?? [];
  const exps = inv.expenses ?? [];
  const arvodeOre = times.reduce((s, t) => s + timeEntryValueOre(t.minutes, t.hourlyRate ?? 0), 0);
  const utlaggOre = exps.reduce((s, e) => s + e.amount, 0);
  const m = inv.matter as { paymentMethod?: PaymentMethod | null; radgivningBetaldAt?: Date | string | null; taxaHasFTax: boolean } | null;
  const radgivningOre = m !== null && isRadgivningInvoiced(m)
    ? computeRadgivningsavgift({ hasFTax: m.taxaHasFTax }).beloppExclVatOre
    : 0;
  return computeMatterSettlement({
    arvodeOre, utlaggOre, radgivningOre,
    accontoPaidOre: ledger.accontoDeductionTotal,
    paymentsOre: ledger.paidSum,
  });
}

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
function FinalInvoiceExtras({ inv, ledger }: { inv: Inv; ledger: LedgerView }) {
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
