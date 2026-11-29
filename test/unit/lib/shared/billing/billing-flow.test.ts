/**
 * Faktureringsflöden (#817) — deklarativa flöden, härledd fas och state-maskin.
 */
import { describe, it, expect } from "vitest-compat";
import {
  BILLING_FLOWS, COVERAGE_METHODS, availableActions, billingShortcut, currentPhase, isCoverageMethod, parseBillingShortcut,
  canBillingTransition, assertBillingTransition, type FlowRun,
} from "@/lib/shared/billing/billing-flow";

const sentFinal: FlowRun = { type: "FINAL", status: "SENT" };
const sentAcconto: FlowRun = { type: "ACCONTO", status: "SENT" };
const pendingKr: FlowRun = { type: "KOSTNADSRAKNING", status: "PENDING_VERDICT" };

describe("currentPhase — härledning", () => {
  it("inga runs → flödets initialfas (ARBETE)", () => {
    expect(currentPhase({ paymentMethod: "PRIVAT" }, [])).toBe("ARBETE");
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [])).toBe("ARBETE");
  });

  it("aconto ensam håller kvar i ARBETE (ej slutreglerat)", () => {
    expect(currentPhase({ paymentMethod: "RATTSSKYDD" }, [sentAcconto])).toBe("ARBETE");
  });

  it("kostnadsräkning som väntar på dom → VANTAR_DOM", () => {
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [pendingKr])).toBe("VANTAR_DOM");
    expect(currentPhase({ paymentMethod: "OFFENTLIGT_UPPDRAG" }, [pendingKr])).toBe("VANTAR_DOM");
  });

  it("VANTAR_DOM för inskickad, beslutad, överklagad och äldre KR utan status och faktura (#1859)", () => {
    for (const kostnadsrakningStatus of ["INSKICKAD", "BESLUTAD", "OVERKLAGAD", null] as const) {
      expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [{ ...pendingKr, kostnadsrakningStatus }])).toBe("VANTAR_DOM");
    }
  });

  it("inte VANTAR_DOM för fakturerad eller ångrad KR (#1859)", () => {
    const fakturerad: FlowRun = { type: "KOSTNADSRAKNING", status: "SENT", kostnadsrakningStatus: "FAKTURERAD", invoiceId: "inv-1" };
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [fakturerad])).toBe("SLUTREGLERAD");
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [{ ...pendingKr, status: "VOIDED", kostnadsrakningStatus: "INSKICKAD" }])).toBe("ARBETE");
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, [{ ...pendingKr, kostnadsrakningStatus: null, invoiceId: "inv-1" }])).toBe("ARBETE");
  });

  it("utställd slutfaktura utan väntande → SLUTREGLERAD", () => {
    expect(currentPhase({ paymentMethod: "RATTSSKYDD" }, [sentFinal])).toBe("SLUTREGLERAD");
  });

  it("rättsskydd nekat → NEKAD (även om arbete finns)", () => {
    expect(currentPhase({ paymentMethod: "RATTSSKYDD", rattsskyddNekadAt: "2026-05-01" }, [sentAcconto])).toBe("NEKAD");
  });

  it("PRIVAT saknar SLUTREGLERAD → stannar i ARBETE även efter FINAL (löpande fakturering)", () => {
    expect(currentPhase({ paymentMethod: "PRIVAT" }, [sentFinal])).toBe("ARBETE");
  });
});

describe("availableActions — statemaskinens kanter", () => {
  it("PENDING: som PRIVAT — aconto och faktura till klient medan beslut väntar (#1730)", () => {
    const pending = availableActions({ paymentMethod: "PENDING" }, []);
    expect(pending).toEqual(availableActions({ paymentMethod: "PRIVAT" }, []));
    expect(pending.map((a) => a.label)).toEqual(["Aconto till klient", "Faktura till klient"]);
  });

  it("rättshjälp ARBETE: aconto + kostnadsräkning + slutreglera", () => {
    const types = availableActions({ paymentMethod: "RATTSHJALP" }, []).map((a) => a.type);
    expect(types).toEqual(["ACCONTO", "KOSTNADSRAKNING", "SETTLE"]);
  });

  it("rättshjälp VANTAR_DOM: slutreglera och sedan ny kostnadsräkning (#2299)", () => {
    const types = availableActions({ paymentMethod: "RATTSHJALP" }, [pendingKr]).map((a) => a.type);
    expect(types).toEqual(["SETTLE", "KOSTNADSRAKNING"]);
  });

  it("VANTAR_DOM i rättshjälp och offentligt uppdrag: kostnadsräkning till domstol sist, stannar i VANTAR_DOM (#2299)", () => {
    for (const paymentMethod of ["RATTSHJALP", "OFFENTLIGT_UPPDRAG"] as const) {
      expect(currentPhase({ paymentMethod }, [pendingKr])).toBe("VANTAR_DOM");
      const last = availableActions({ paymentMethod }, [pendingKr]).at(-1);
      expect(last).toEqual({ type: "KOSTNADSRAKNING", label: "Kostnadsräkning till domstol", toPhase: "VANTAR_DOM", recipient: "DOMSTOL", dialog: "kostnadsrakning" });
      expect(canBillingTransition(paymentMethod, "VANTAR_DOM", "KOSTNADSRAKNING")).toBe(true);
      expect(() => assertBillingTransition({ paymentMethod }, [pendingKr], "KOSTNADSRAKNING")).not.toThrow();
    }
  });

  it("offentligt uppdrag VANTAR_DOM: faktura till klient står kvar före kostnadsräkningen (#2299)", () => {
    const types = availableActions({ paymentMethod: "OFFENTLIGT_UPPDRAG" }, [pendingKr]).map((a) => a.type);
    expect(types).toEqual(["FINAL", "KOSTNADSRAKNING"]);
  });

  it("rättsskydd och privat: ingen kostnadsräkning i VANTAR_DOM (#2299)", () => {
    for (const method of ["RATTSSKYDD", "PRIVAT", "MIX", "PENDING"] as const) {
      expect(canBillingTransition(method, "VANTAR_DOM", "KOSTNADSRAKNING")).toBe(false);
    }
  });

  it("rättsskydd: kostnadsräkning till domstol erbjuds INTE (det är försäkring/slutreglering)", () => {
    const types = availableActions({ paymentMethod: "RATTSSKYDD" }, []).map((a) => a.type);
    expect(types).toEqual(["ACCONTO", "FINAL", "SETTLE"]);
    expect(types).not.toContain("KOSTNADSRAKNING");
  });

  it("nekat rättsskydd: inga faktureringsåtgärder", () => {
    expect(availableActions({ paymentMethod: "RATTSSKYDD", rattsskyddNekadAt: "2026-05-01" }, [])).toEqual([]);
  });

  it("SLUTREGLERAD i rättshjälp och offentligt uppdrag: ny kostnadsräkning till domstol (#1892)", () => {
    const settled: FlowRun = { type: "KOSTNADSRAKNING", status: "SENT", kostnadsrakningStatus: "FAKTURERAD", invoiceId: "inv-1" };
    for (const paymentMethod of ["RATTSHJALP", "OFFENTLIGT_UPPDRAG"] as const) {
      expect(currentPhase({ paymentMethod }, [settled])).toBe("SLUTREGLERAD");
      const actions = availableActions({ paymentMethod }, [settled]);
      expect(actions.map((a) => [a.type, a.label, a.toPhase])).toEqual([["KOSTNADSRAKNING", "Kostnadsräkning till domstol", "VANTAR_DOM"]]);
      expect(canBillingTransition(paymentMethod, "SLUTREGLERAD", "KOSTNADSRAKNING")).toBe(true);
    }
  });

  it("en ny kostnadsräkning efter slutregleringen ger VANTAR_DOM igen (#1892)", () => {
    const runs: FlowRun[] = [{ type: "KOSTNADSRAKNING", status: "SENT", kostnadsrakningStatus: "FAKTURERAD", invoiceId: "inv-1" }, pendingKr];
    expect(currentPhase({ paymentMethod: "RATTSHJALP" }, runs)).toBe("VANTAR_DOM");
  });

  it("rättsskyddets SLUTREGLERAD och NEKAD är fortfarande slutfaser (#1892)", () => {
    expect(availableActions({ paymentMethod: "RATTSSKYDD" }, [sentFinal])).toEqual([]);
    expect(canBillingTransition("RATTSSKYDD", "SLUTREGLERAD", "KOSTNADSRAKNING")).toBe(false);
    expect(BILLING_FLOWS.RATTSSKYDD.actionsByPhase.NEKAD).toEqual([]);
  });

  it("SETTLE-action i rättshjälp öppnar settlement-dialogen", () => {
    const settle = availableActions({ paymentMethod: "RATTSHJALP" }, []).find((a) => a.type === "SETTLE");
    expect(settle?.dialog).toBe("settlement");
  });
});

describe("canBillingTransition / assertBillingTransition — guards", () => {
  it("tillåtet steg passerar", () => {
    expect(canBillingTransition("RATTSHJALP", "ARBETE", "KOSTNADSRAKNING")).toBe(true);
    expect(() => assertBillingTransition({ paymentMethod: "RATTSHJALP" }, [], "KOSTNADSRAKNING")).not.toThrow();
  });

  it("otillåtet steg kastar (slutreglera privat)", () => {
    expect(canBillingTransition("PRIVAT", "ARBETE", "SETTLE")).toBe(false);
    expect(() => assertBillingTransition({ paymentMethod: "PRIVAT" }, [], "SETTLE")).toThrow(/inte tillåten/);
  });

  it("otillåtet steg kastar (fakturera nekat rättsskydd)", () => {
    expect(() => assertBillingTransition({ paymentMethod: "RATTSSKYDD", rattsskyddNekadAt: "2026-05-01" }, [], "FINAL")).toThrow(/NEKAD/);
  });

  it("varje flöde har en initialfas som finns i actionsByPhase", () => {
    for (const flow of Object.values(BILLING_FLOWS)) {
      expect(flow.initialPhase in flow.actionsByPhase).toBe(true);
    }
  });
});

describe("isCoverageMethod (#1852)", () => {
  it("rättshjälp och rättsskydd, inget annat", () => {
    expect([...COVERAGE_METHODS].sort()).toEqual(["RATTSHJALP", "RATTSSKYDD"]);
    expect(isCoverageMethod("RATTSHJALP")).toBe(true);
    expect(isCoverageMethod("RATTSSKYDD")).toBe(true);
    for (const m of ["PRIVAT", "MIX", "PENDING", "OFFENTLIGT_UPPDRAG", null, undefined] as const) expect(isCoverageMethod(m)).toBe(false);
  });
});

describe("billingShortcut — vad fakturera nu öppnar (#1853)", () => {
  const nekad = "2026-05-01";
  const cases: ReadonlyArray<[string, Parameters<typeof billingShortcut>[0], FlowRun[], "dialog" | "menu" | "none"]> = [
    ["rättshjälp ARBETE", { paymentMethod: "RATTSHJALP" }, [], "dialog"],
    ["rättshjälp VANTAR_DOM", { paymentMethod: "RATTSHJALP" }, [pendingKr], "menu"],
    ["rättshjälp SLUTREGLERAD", { paymentMethod: "RATTSHJALP" }, [{ type: "KOSTNADSRAKNING", status: "SENT" }], "menu"], // ny kostnadsräkning (#1892)
    ["rättsskydd ARBETE", { paymentMethod: "RATTSSKYDD" }, [sentAcconto], "dialog"],
    ["rättsskydd NEKAD", { paymentMethod: "RATTSSKYDD", rattsskyddNekadAt: nekad }, [], "none"],
    ["rättsskydd SLUTREGLERAD", { paymentMethod: "RATTSSKYDD" }, [sentFinal], "none"],
    ["PRIVAT", { paymentMethod: "PRIVAT" }, [], "menu"],
    ["MIX", { paymentMethod: "MIX" }, [], "menu"],
    ["PENDING", { paymentMethod: "PENDING" }, [], "menu"],
    ["offentligt uppdrag ARBETE", { paymentMethod: "OFFENTLIGT_UPPDRAG" }, [], "menu"],
    ["offentligt uppdrag VANTAR_DOM", { paymentMethod: "OFFENTLIGT_UPPDRAG" }, [pendingKr], "menu"],
    ["offentligt uppdrag SLUTREGLERAD", { paymentMethod: "OFFENTLIGT_UPPDRAG" }, [{ type: "KOSTNADSRAKNING", status: "SENT" }], "menu"], // ny kostnadsräkning (#1892)
  ];

  for (const [name, matter, runs, kind] of cases) {
    it(`${name} → ${kind}`, () => {
      expect(billingShortcut(matter, runs).kind).toBe(kind);
    });
  }

  it("dialogen är flödets acontoåtgärd, samma som menyvalet", () => {
    const shortcut = billingShortcut({ paymentMethod: "RATTSHJALP" }, []);
    const acconto = availableActions({ paymentMethod: "RATTSHJALP" }, []).find((a) => a.type === "ACCONTO");
    expect(shortcut).toEqual({ kind: "dialog", action: acconto });
  });
});

describe("genvägen till en omgjord faktura (#2260)", () => {
  it("parseBillingShortcut: 1 = fakturera, FINAL/ACCONTO = just den, annat = ingen begäran", () => {
    expect(parseBillingShortcut("1")).toEqual({ requested: true });
    expect(parseBillingShortcut("FINAL")).toEqual({ requested: true, preferred: "FINAL" });
    expect(parseBillingShortcut("ACCONTO")).toEqual({ requested: true, preferred: "ACCONTO" });
    expect(parseBillingShortcut("KOSTNADSRAKNING")).toEqual({ requested: false });
    expect(parseBillingShortcut(null)).toEqual({ requested: false });
  });

  it("den önskade fakturan öppnas direkt när fasen erbjuder den", () => {
    const privat = { paymentMethod: "PRIVAT" } as const;
    const final = availableActions(privat, []).find((a) => a.type === "FINAL");
    expect(billingShortcut(privat, [], "FINAL")).toEqual({ kind: "dialog", action: final });
    // Rättshjälp: slutfakturan är ingen åtgärd → flödets eget val (aconto).
    const rh = { paymentMethod: "RATTSHJALP" } as const;
    const acconto = availableActions(rh, []).find((a) => a.type === "ACCONTO");
    expect(billingShortcut(rh, [], "FINAL")).toEqual({ kind: "dialog", action: acconto });
    // En åtgärd som inte öppnar faktureringsdialogen önskas aldrig fram.
    expect(billingShortcut({ paymentMethod: "OFFENTLIGT_UPPDRAG" }, [], "KOSTNADSRAKNING").kind).toBe("menu");
  });
});
