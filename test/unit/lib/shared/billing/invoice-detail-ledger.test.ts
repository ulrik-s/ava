/**
 * Fakturasidans belopp (#2320): kundfordringen (ADR 0007) och slutfakturans
 * sammanställning (#349 C), utbrutna ur fakturasidan.
 */

import { describe, expect, it } from "vitest-compat";
import {
  accontoDeductionsOf, buildSettlement, creditNoteOf, invoiceLedger, type SettlementMatter,
} from "@/lib/shared/billing/invoice-detail-ledger";
import { computeRadgivningsavgift } from "@/lib/shared/billing/rattshjalp";
import { timeEntryValueOre } from "@/lib/shared/billing/whole-kronor";

describe("invoiceLedger", () => {
  it("faktura utan betalningar: allt är utestående, inga avdrag", () => {
    const l = invoiceLedger({ amount: 10_000_00, payments: [] });
    expect(l).toEqual({
      paidSum: 0, writtenOffSum: 0, writeOffs: [], outstanding: 10_000_00,
      accontoDeductions: [], accontoDeductionTotal: 0, netAmount: 10_000_00,
    });
  });

  it("betalningar dras från utestående", () => {
    const l = invoiceLedger({ amount: 10_000_00, payments: [{ amount: 3_000_00 }, { amount: 2_000_00 }] });
    expect(l.paidSum).toBe(5_000_00);
    expect(l.outstanding).toBe(5_000_00);
  });

  it("kreditnotans belopp (negativt) dras som absolutbelopp", () => {
    const l = invoiceLedger({ amount: 10_000_00, payments: [], creditNote: { amount: -10_000_00 } });
    expect(l.outstanding).toBe(0);
  });

  it("avskrivningar summeras, raderna följer med och dras från utestående", () => {
    const writeOffs = [{ amount: 1_000_00, reason: "a" }, { amount: 500_00, reason: "b" }];
    const l = invoiceLedger({ amount: 10_000_00, payments: [{ amount: 1_000_00 }], writeOffs });
    expect(l.writeOffs).toBe(writeOffs);
    expect(l.writtenOffSum).toBe(1_500_00);
    expect(l.outstanding).toBe(7_500_00);
  });

  it("acontoavdrag summeras (saknad acontofaktura räknas som 0) och ger nettot", () => {
    const deductions = [{ accontoInvoice: { amount: 2_000_00 } }, { accontoInvoice: null }, {}];
    const l = invoiceLedger({ amount: 10_000_00, payments: [], accontoDeductions: deductions });
    expect(l.accontoDeductions).toBe(deductions);
    expect(l.accontoDeductionTotal).toBe(2_000_00);
    expect(l.netAmount).toBe(8_000_00);
    expect(l.outstanding).toBe(10_000_00);
  });

  it("null-listor räknas som tomma", () => {
    const l = invoiceLedger({ amount: 100, payments: [], writeOffs: null, accontoDeductions: null, creditNote: null });
    expect(l.writeOffs).toEqual([]);
    expect(l.accontoDeductions).toEqual([]);
    expect(l.outstanding).toBe(100);
  });
});

describe("accontoDeductionsOf / creditNoteOf", () => {
  it("ger listan eller tom lista, kreditnotan eller null", () => {
    const row = { accontoInvoice: { amount: 1 } };
    expect(accontoDeductionsOf({ accontoDeductions: [row] })).toEqual([row]);
    expect(accontoDeductionsOf({})).toEqual([]);
    const cn = { amount: -5 };
    expect(creditNoteOf({ creditNote: cn })).toBe(cn);
    expect(creditNoteOf({})).toBeNull();
  });
});

describe("buildSettlement", () => {
  const matter = (m: Partial<SettlementMatter> = {}): SettlementMatter => ({ taxaHasFTax: true, ...m });
  const ledger = { accontoDeductionTotal: 0, paidSum: 0 };

  it("arvode ur tiden (saknat timpris = 0) och utlägg summeras", () => {
    const s = buildSettlement({
      timeEntries: [{ minutes: 90, hourlyRate: 1_500_00 }, { minutes: 30, hourlyRate: null }],
      expenses: [{ amount: 200_00 }, { amount: 50_00 }],
      matter: matter(),
    }, ledger);
    expect(s.arvodeOre).toBe(timeEntryValueOre(90, 1_500_00));
    expect(s.utlaggOre).toBe(250_00);
    expect(s.radgivningOre).toBe(0);
    expect(s.bruttoOre).toBe(timeEntryValueOre(90, 1_500_00) + 250_00);
  });

  it("utan tid, utlägg och ärende blir allt 0", () => {
    const s = buildSettlement({ timeEntries: null, expenses: undefined, matter: null }, ledger);
    expect(s.arvodeOre).toBe(0);
    expect(s.utlaggOre).toBe(0);
    expect(s.outstandingOre).toBe(0);
  });

  it("betalda aconton och inbetalt dras av", () => {
    const s = buildSettlement({ expenses: [{ amount: 10_000_00 }], matter: matter() }, { accontoDeductionTotal: 3_000_00, paidSum: 2_000_00 });
    expect(s.accontoPaidOre).toBe(3_000_00);
    expect(s.slutfakturaOre).toBe(7_000_00);
    expect(s.paymentsOre).toBe(2_000_00);
    expect(s.outstandingOre).toBe(5_000_00);
  });

  it("rådgivningstimmen tas med när rättshjälpens rådgivning är betald (#1935), efter F-skatt", () => {
    const paid = { paymentMethod: "RATTSHJALP" as const, radgivningBetaldAt: "2026-01-10" };
    for (const hasFTax of [true, false]) {
      const s = buildSettlement({ matter: matter({ ...paid, taxaHasFTax: hasFTax }) }, ledger);
      expect(s.radgivningOre).toBe(computeRadgivningsavgift({ hasFTax }).beloppExclVatOre);
    }
  });

  it("ingen rådgivningstimme när den inte är betald eller ärendet inte är rättshjälp", () => {
    expect(buildSettlement({ matter: matter({ paymentMethod: "RATTSHJALP", radgivningBetaldAt: null }) }, ledger).radgivningOre).toBe(0);
    expect(buildSettlement({ matter: matter({ paymentMethod: null, radgivningBetaldAt: "2026-01-10" }) }, ledger).radgivningOre).toBe(0);
  });
});
