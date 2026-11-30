/**
 * Fakturasidans belopp (#2320): kundfordringen (ADR 0007) och slutfakturans
 * sammanställning (#349 C). Utbrutet oförändrat ur fakturasidans `_client.tsx`
 * så att React-lagret inte räknar belopp själv. Indata är smala strukturtyper,
 * inte tRPC-svaret; raderna (avskrivningar, acontoavdrag) skickas vidare med
 * anroparens egen typ.
 */

import type { PaymentMethod } from "../schemas/enums";
import { computeMatterSettlement, computeRadgivningsavgift, isRadgivningInvoiced, type MatterSettlement } from "./rattshjalp";
import { timeEntryValueOre } from "./whole-kronor";
import { computeInvoiceLedger } from "./write-off-calc";

/** En avskrivning: bara beloppet räknas. */
export interface WriteOffAmount { amount: number }
/** Ett acontoavdrag på en slutfaktura: acontofakturans belopp, om den finns. */
export interface AccontoDeductionAmount { accontoInvoice?: { amount: number } | null | undefined }

/** Fakturans fält som kundfordringen läser. */
export interface LedgerInvoice<W extends WriteOffAmount, A extends AccontoDeductionAmount> {
  amount: number;
  payments: ReadonlyArray<{ amount: number }>;
  writeOffs?: W[] | null | undefined;
  accontoDeductions?: A[] | null | undefined;
  creditNote?: { amount: number } | null | undefined;
}

/** Kundfordringen som fakturasidan visar. */
export interface InvoiceLedgerView<W, A> {
  paidSum: number; writtenOffSum: number; writeOffs: W[]; outstanding: number;
  accontoDeductions: A[]; accontoDeductionTotal: number; netAmount: number;
}

/** Fakturans acontoavdrag (tom lista om de saknas). */
export const accontoDeductionsOf = <A>(inv: { accontoDeductions?: A[] | null | undefined }): A[] => inv.accontoDeductions ?? [];
/** Fakturans kreditnota, eller `null`. */
export const creditNoteOf = <C>(inv: { creditNote?: C | null | undefined }): C | null => inv.creditNote ?? null;

/** Kundfordrings-ledger (ADR 0007): outstanding = belopp − betalt − krediterat − avskrivet. */
export function invoiceLedger<W extends WriteOffAmount, A extends AccontoDeductionAmount>(
  inv: LedgerInvoice<W, A>,
): InvoiceLedgerView<W, A> {
  const paidSum = inv.payments.reduce((s: number, p: { amount: number }) => s + p.amount, 0);
  const writeOffs = inv.writeOffs ?? [];
  const writtenOffSum = writeOffs.reduce((s, w) => s + w.amount, 0);
  const creditedSum = Math.abs(creditNoteOf(inv)?.amount ?? 0);
  const { outstanding } = computeInvoiceLedger(inv.amount, paidSum, creditedSum, writtenOffSum);
  const accontoDeductions = accontoDeductionsOf(inv);
  const accontoDeductionTotal = accontoDeductions.reduce((s, d) => s + (d.accontoInvoice?.amount ?? 0), 0);
  return { paidSum, writtenOffSum, writeOffs, outstanding, accontoDeductions, accontoDeductionTotal, netAmount: inv.amount - accontoDeductionTotal };
}

/** Ärendets fält som avgör om rådgivningstimmen tas med (#1935). */
export interface SettlementMatter {
  paymentMethod?: PaymentMethod | null | undefined;
  radgivningBetaldAt?: Date | string | null | undefined;
  taxaHasFTax: boolean;
}

/** Fakturans fält som slutfakturans sammanställning läser. */
export interface SettlementInvoice {
  timeEntries?: ReadonlyArray<{ minutes: number; hourlyRate?: number | null | undefined }> | null | undefined;
  expenses?: ReadonlyArray<{ amount: number }> | null | undefined;
  matter: SettlementMatter | null;
}

/** Bygg slutfaktura-sammanställningen (#349 C) ur fakturans spec + ledger.
 *  Rådgivningstimmen tas med när ärendets rådgivning är fakturerad (#1935). */
export function buildSettlement(
  inv: SettlementInvoice,
  ledger: Pick<InvoiceLedgerView<unknown, unknown>, "accontoDeductionTotal" | "paidSum">,
): MatterSettlement {
  const times = inv.timeEntries ?? [];
  const exps = inv.expenses ?? [];
  const arvodeOre = times.reduce((s, t) => s + timeEntryValueOre(t.minutes, t.hourlyRate ?? 0), 0);
  const utlaggOre = exps.reduce((s, e) => s + e.amount, 0);
  const m = inv.matter;
  const radgivningOre = m !== null && isRadgivningInvoiced(m)
    ? computeRadgivningsavgift({ hasFTax: m.taxaHasFTax }).beloppExclVatOre
    : 0;
  return computeMatterSettlement({
    arvodeOre, utlaggOre, radgivningOre,
    accontoPaidOre: ledger.accontoDeductionTotal,
    paymentsOre: ledger.paidSum,
  });
}
