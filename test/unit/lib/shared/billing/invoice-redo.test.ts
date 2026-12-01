/**
 * "Fel på fakturan?" (#2260) — regeln för hur en felaktig faktura görs om.
 * Ett obokfört utkast makuleras, en utställd eller bokförd faktura krediteras
 * och görs om; annars ingen väg, med skälet.
 */

import { describe, expect, it } from "vitest-compat";
import {
  ISSUED_CANCEL_REASON, PAID_REDO_REASON, SETTLEMENT_REDO_REASON, WRITTEN_OFF_REDO_REASON,
  isLiveDeduction, redoFactsOf, redoOption, settlementKrIdOf, settlementRedoOption,
  type RedoFacts, type SettlementPartFacts,
} from "@/lib/shared/billing/invoice-redo";
import { asId } from "@/lib/shared/schemas/ids";
import { releasePatch } from "@/lib/shared/time-entry-lock";

const base: RedoFacts = {
  origin: { kind: "none" }, status: "DRAFT", invoiceType: "FINAL", purpose: null, hasSettlementBreakdown: false,
  ledgerRef: null, hasCreditNote: false, paidOre: 0, writtenOffOre: 0, liveDeductingFinals: [],
};

describe("redoOption", () => {
  it("ett obokfört utkast makuleras", () => {
    expect(redoOption(base)).toEqual({ kind: "void" });
  });

  it("ett bokfört utkast krediteras", () => {
    expect(redoOption({ ...base, ledgerRef: "A/1" })).toEqual({ kind: "credit" });
  });

  it("skickad och avbetalningsplan krediteras och görs om", () => {
    for (const status of ["SENT", "INSTALLMENT_PLAN"] as const) expect(redoOption({ ...base, status })).toEqual({ kind: "credit" });
  });

  const blocked: ReadonlyArray<[string, Partial<RedoFacts>, string | RegExp]> = [
    ["kreditfaktura", { invoiceType: "CREDIT", status: "SENT" }, /kreditfaktura kan inte göras om/],
    ["annullerad", { status: "CANCELLED" }, /redan annullerad eller krediterad/],
    ["redan krediterad", { status: "SENT", hasCreditNote: true }, /redan annullerad eller krediterad/],
    ["rådgivningstimmen", { purpose: "RADGIVNING" }, /Rådgivningstimmens faktura/],
    ["slutreglering", { status: "SENT", hasSettlementBreakdown: true }, /Slutregleringens fakturor/],
    ["aconto på en levande slutfaktura", { invoiceType: "ACCONTO", status: "SENT", liveDeductingFinals: ["F-2026-0009"] }, /slutfaktura F-2026-0009/],
    ["betald", { status: "PAID", paidOre: 100 }, PAID_REDO_REASON],
    ["delbetald", { status: "SENT", paidOre: 1 }, PAID_REDO_REASON],
    ["kundförlust", { status: "BAD_DEBT", writtenOffOre: 100 }, WRITTEN_OFF_REDO_REASON],
    ["betald ur en kostnadsräkning", { origin: { kind: "kostnadsrakning" }, status: "PAID", paidOre: 100 }, PAID_REDO_REASON],
    ["avskriven ur en kostnadsräkning", { origin: { kind: "kostnadsrakning" }, status: "BAD_DEBT", writtenOffOre: 1 }, WRITTEN_OFF_REDO_REASON],
    ["delvis avskriven", { status: "SENT", writtenOffOre: 1 }, WRITTEN_OFF_REDO_REASON],
  ];
  for (const [name, facts, reason] of blocked) {
    it(`${name}: ingen väg, med skälet`, () => {
      const option = redoOption({ ...base, ...facts });
      expect(option.kind).toBe("blocked");
      if (option.kind === "blocked") expect(option.reason).toMatch(reason);
    });
  }

  it("ursprunget kostnadsräkning görs om som andra fakturor (#2359)", () => {
    const kr = { ...base, origin: { kind: "kostnadsrakning" } } as const;
    expect(redoOption(kr)).toEqual({ kind: "void" });
    expect(redoOption({ ...kr, ledgerRef: "A/1" })).toEqual({ kind: "credit" });
    expect(redoOption({ ...kr, status: "SENT" })).toEqual({ kind: "credit" });
  });

  it("en ACCONTO med settlementBreakdown (acontots nedbrytning) är ingen slutreglering", () => {
    expect(redoOption({ ...base, invoiceType: "ACCONTO", hasSettlementBreakdown: true })).toEqual({ kind: "void" });
  });

  it("skälet för en skickad faktura nämner kreditnotan och lagrummet", () => {
    expect(ISSUED_CANCEL_REASON).toMatch(/kreditnota.*17 kap\. 22–23 §§/);
  });
});

describe("redoFactsOf", () => {
  it("läser fakturan: kreditnota, slutreglering och levande avdragande slutfakturor", () => {
    const facts = redoFactsOf({
      status: "SENT", invoiceType: "ACCONTO", purpose: undefined, settlementBreakdown: { x: 1 }, creditNote: null,
      deductedOnFinals: [
        { finalInvoice: { status: "CANCELLED", invoiceNumber: "F-1" } },
        { finalInvoice: { status: "DRAFT", invoiceNumber: "F-2" } },
        { finalInvoice: { status: "SENT", invoiceNumber: null } },
        { finalInvoice: null },
      ],
    }, { ledgerRef: "A/1", paidOre: 5, writtenOffOre: 6 });
    expect(facts).toEqual({
      origin: { kind: "none" },
      status: "SENT", invoiceType: "ACCONTO", purpose: undefined, hasSettlementBreakdown: true, hasCreditNote: false,
      liveDeductingFinals: ["F-2", "(utan nummer)"], ledgerRef: "A/1", paidOre: 5, writtenOffOre: 6,
    });
  });

  it("utan relationer: inga avdragande slutfakturor och ingen kreditnota", () => {
    const facts = redoFactsOf({ status: "DRAFT", invoiceType: "FINAL" }, { ledgerRef: null, paidOre: 0, writtenOffOre: 0 });
    expect(facts).toMatchObject({ origin: { kind: "none" }, hasCreditNote: false, hasSettlementBreakdown: false, liveDeductingFinals: [] });
  });

  it("ursprunget: en KOSTNADSRAKNING-körning ger kostnadsräkning, andra körningar inget (#2357)", () => {
    const ledger = { ledgerRef: null, paidOre: 0, writtenOffOre: 0 };
    const inv = { status: "DRAFT", invoiceType: "FINAL" } as const;
    expect(redoFactsOf({ ...inv, billingRuns: [{ type: "FINAL" }, { type: "KOSTNADSRAKNING" }] }, ledger).origin)
      .toEqual({ kind: "kostnadsrakning" });
    expect(redoFactsOf({ ...inv, billingRuns: [{ type: "FINAL" }] }, ledger).origin).toEqual({ kind: "none" });
  });
});

describe("ursprunget slutreglering med kostnadsräkning (#2360)", () => {
  const ledger = { ledgerRef: null, paidOre: 0, writtenOffOre: 0 };
  const inv = { status: "DRAFT", invoiceType: "FINAL", settlementBreakdown: { x: 1 } } as const;

  it("en levande körning med krBillingRunId ger slutreglering", () => {
    const runs = [{ type: "FINAL", status: "SENT", krBillingRunId: "kr-1" }] as const;
    expect(redoFactsOf({ ...inv, billingRuns: runs }, ledger).origin).toEqual({ kind: "settlement" });
    expect(settlementKrIdOf({ billingRuns: runs })).toBe("kr-1");
  });

  it("en annullerad körning, eller ingen koppling, ger ingen slutreglering", () => {
    expect(settlementKrIdOf({ billingRuns: [{ type: "FINAL", status: "VOIDED", krBillingRunId: "kr-1" }] })).toBeNull();
    expect(settlementKrIdOf({ billingRuns: [{ type: "FINAL", status: "SENT", krBillingRunId: null }] })).toBeNull();
    expect(settlementKrIdOf({})).toBeNull();
    expect(redoFactsOf({ ...inv, billingRuns: [{ type: "FINAL", krBillingRunId: null }] }, ledger).origin).toEqual({ kind: "none" });
  });

  it("ensam behåller slutregleringens faktura dagens skäl", () => {
    expect(redoOption({ ...base, origin: { kind: "settlement" }, hasSettlementBreakdown: true }))
      .toEqual({ kind: "blocked", reason: SETTLEMENT_REDO_REASON });
  });
});

describe("settlementRedoOption (#2360)", () => {
  const payerId = asId<"InvoiceId">("inv-payer");
  const clientId = asId<"InvoiceId">("inv-client");
  const settled: RedoFacts = { ...base, origin: { kind: "settlement" }, hasSettlementBreakdown: true };
  const part = (id: typeof payerId, nr: string, facts: Partial<RedoFacts> = {}): SettlementPartFacts =>
    ({ invoiceId: id, invoiceNumber: nr, facts: { ...settled, ...facts } });

  it("båda utkast: båda makuleras", () => {
    expect(settlementRedoOption([part(payerId, "F-1"), part(clientId, "F-2")], payerId)).toEqual({
      kind: "settlement",
      parts: [{ invoiceId: payerId, invoiceNumber: "F-1", way: "void" }, { invoiceId: clientId, invoiceNumber: "F-2", way: "void" }],
    });
  });

  it("ett utkast och en skickad: varje del följer sin egen regel", () => {
    const option = settlementRedoOption([part(payerId, "F-1", { status: "SENT" }), part(clientId, "F-2")], clientId);
    expect(option).toEqual({
      kind: "settlement",
      parts: [{ invoiceId: payerId, invoiceNumber: "F-1", way: "credit" }, { invoiceId: clientId, invoiceNumber: "F-2", way: "void" }],
    });
  });

  it("en betald del blockerar paret; skälet nämner den andra fakturans nummer", () => {
    const parts = [part(payerId, "F-1", { status: "PAID", paidOre: 100 }), part(clientId, "F-2")];
    expect(settlementRedoOption(parts, clientId)).toEqual({ kind: "blocked", reason: `Faktura F-1 i samma slutreglering: ${PAID_REDO_REASON}` });
    expect(settlementRedoOption(parts, payerId)).toEqual({ kind: "blocked", reason: PAID_REDO_REASON });
  });

  it("en avskriven del blockerar paret", () => {
    const parts = [part(payerId, "F-1"), part(clientId, "F-2", { status: "SENT", writtenOffOre: 1 })];
    expect(settlementRedoOption(parts, payerId)).toEqual({ kind: "blocked", reason: `Faktura F-2 i samma slutreglering: ${WRITTEN_OFF_REDO_REASON}` });
  });

  it("en klientdel som blev kreditfaktura blockeras som i dag", () => {
    const option = settlementRedoOption([part(payerId, "F-1"), part(clientId, "F-2", { invoiceType: "CREDIT", status: "SENT" })], clientId);
    expect(option).toEqual({ kind: "blocked", reason: expect.stringMatching(/^En kreditfaktura kan inte göras om/) });
  });

  it("ett par som inte är två fakturor görs inte om här", () => {
    expect(settlementRedoOption([part(payerId, "F-1")], payerId)).toEqual({ kind: "blocked", reason: SETTLEMENT_REDO_REASON });
  });
});

describe("isLiveDeduction (#2360)", () => {
  it("bara ett oraderat avdrag på en levande slutfaktura gäller", () => {
    expect(isLiveDeduction({ finalInvoice: { status: "DRAFT" } })).toBe(true);
    expect(isLiveDeduction({ deletedAt: null, finalInvoice: { status: "SENT", deletedAt: null } })).toBe(true);
    expect(isLiveDeduction({ finalInvoice: { status: "CANCELLED" } })).toBe(false);
    expect(isLiveDeduction({ finalInvoice: { status: "SENT", deletedAt: new Date() } })).toBe(false);
    expect(isLiveDeduction({ deletedAt: new Date(), finalInvoice: { status: "SENT" } })).toBe(false);
    expect(isLiveDeduction({ finalInvoice: null })).toBe(false);
  });
});

describe("releasePatch (#2260)", () => {
  const run = asId<"BillingRunId">("run-1");
  const other = asId<"BillingRunId">("run-kr");
  const r = { invoiceId: "inv-1", billingRunIds: [run] };

  it("egen faktura och släppt körning → allt nollas", () => {
    expect(releasePatch({ invoiceId: "inv-1", frozenAt: "2026-11-28", frozenByBillingRunId: run }, r))
      .toEqual({ invoiceId: null, frozenAt: null, frozenByBillingRunId: null });
  });

  it("fryst av körningen utan faktura (ej debiterbar) → frysningen nollas", () => {
    expect(releasePatch({ invoiceId: null, frozenAt: "2026-11-28", frozenByBillingRunId: run }, r))
      .toEqual({ frozenAt: null, frozenByBillingRunId: null });
  });

  it("fryst av en kostnadsräkning → bara kopplingen till fakturan nollas", () => {
    expect(releasePatch({ invoiceId: "inv-1", frozenAt: "2026-11-28", frozenByBillingRunId: other }, r)).toEqual({ invoiceId: null });
  });

  it("en annan fakturas post berörs inte, inte heller en olåst", () => {
    expect(releasePatch({ invoiceId: "inv-2", frozenAt: "2026-11-28", frozenByBillingRunId: run }, r)).toEqual({});
    expect(releasePatch({}, r)).toEqual({});
  });
});
