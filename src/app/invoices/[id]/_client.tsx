"use client";

/**
 * Fakturadetaljsida — sammanställer header, summering, modals och betalningar.
 * Detaljerad UI är extraherad till _underscore-prefixade child-moduler.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PanelPage } from "@/components/layout/panel-page";
import { Money } from "@/components/ui/money";
import { SECTION_CARD_CLASS } from "@/components/ui/section-tone";
import { invalidateBillingSideEffects } from "@/lib/client/billing/invalidate-billing-side-effects";
import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { useRouteId } from "@/lib/client/demo/use-route-id";
import { useTRPC } from "@/lib/client/trpc";
import { creditNoteOf, invoiceLedger } from "@/lib/shared/billing/invoice-detail-ledger";
import { settlementKrIdOf } from "@/lib/shared/billing/invoice-redo";
import { invoiceBreakdown } from "@/lib/shared/billing/settlement-view";
import { roundingOf } from "@/lib/shared/billing/whole-kronor";
import { ledgerRefOf } from "@/lib/shared/ledger-ref";
import { INVOICE_STATUS_LABELS } from "@/lib/shared/schemas/enums";
import { asId, type InvoiceId } from "@/lib/shared/schemas/ids";
import { AmountHeading } from "./_amount-heading";
import { DispatchHistory } from "./_dispatch-history";
import { InvoiceActions } from "./_invoice-actions";
import type { Inv, LedgerView } from "./_invoice-detail-types";
import { InvoiceDocumentsCard } from "./_invoice-documents";
import { InvoiceHeader } from "./_invoice-header";
import { invoiceLayout } from "./_invoice-layout";
import { FinalInvoiceExtras, PrimarySpecCard } from "./_invoice-spec-cards";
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
  // Gör om slutregleringen (#2360): navigerar vidare som krediteringen.
  const redoSettlement = useMutation(t.billingRun.redoSettlement.mutationOptions(closing(() => {})));

  return {
    onDispatchRecorded, error, setError,
    show: { payment: showPayment, plan: showPlan, redo: showRedo, writeOff: showWriteOff, send: showSend },
    setShowPayment, setShowPlan, setShowRedo, setShowWriteOff, setShowSend,
    recordPayment, createPlan, cancelPlan, setStatus, writeOff, voidDraft, creditAndRedo, redoSettlement,
  };
}
type InvoiceDetailState = ReturnType<typeof useInvoiceDetail>;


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


/**
 * "Fel på fakturan?" (#2260). För slutregleringens fakturor (#2360) hämtas
 * parets väg från servern, så att dialogen visar samma svar som omgörningen.
 */
function RedoModal({ inv, ledger, s }: { inv: Inv; ledger: LedgerView; s: InvoiceDetailState }) {
  const t = useTRPC();
  const pair = useQuery(t.billingRun.settlementRedoOption.queryOptions({ invoiceId: inv.id }, { enabled: settlementKrIdOf(inv) !== null }));
  const notesOf = (notes: string | undefined) => ({ invoiceId: inv.id, ...(notes ? { notes } : {}) });
  return (
    <RedoInvoiceDialog inv={inv} paidOre={ledger.paidSum} writtenOffOre={ledger.writtenOffSum} hasActivePlan={inv.paymentPlan?.status === "ACTIVE"}
      settlementOption={pair.data}
      isPending={s.voidDraft.isPending || s.creditAndRedo.isPending || s.redoSettlement.isPending} error={s.error}
      onVoid={() => s.voidDraft.mutateAsync({ invoiceId: inv.id })}
      onCredit={(notes) => s.creditAndRedo.mutateAsync(notesOf(notes))}
      onRedoSettlement={(notes) => s.redoSettlement.mutateAsync(notesOf(notes))}
      onClose={() => { s.setShowRedo(false); s.setError(null); }} />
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
      {s.show.redo && <RedoModal inv={inv} ledger={ledger} s={s} />}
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

type CreditRefView = Inv["creditNote"];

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
