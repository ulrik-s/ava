/**
 * Valet av kostnadsräkning vid slutreglering (#2297) och domsbeloppet (#828).
 */
import { describe, expect, it } from "vitest-compat";
import {
  KR_NOT_WAITING_MESSAGE, resolveAwardedOre, SEVERAL_KR_WAITING_MESSAGE, settlementKrRun,
} from "@/lib/server/billing/settlement-kr";
import type { BillingRunListRow } from "@/lib/server/repositories/billing-run-repository";
import { asId } from "@/lib/shared/schemas/ids";

const at = new Date("2026-10-01");

/** En körning i ärendet; standard är en väntande, beslutad kostnadsräkning. */
function run(id: string, extra: Partial<BillingRunListRow> = {}): BillingRunListRow {
  return {
    id: asId<"BillingRunId">(id), matterId: asId<"MatterId">("m-1"), type: "KOSTNADSRAKNING", recipient: "DOMSTOL",
    status: "PENDING_VERDICT", kostnadsrakningStatus: "BESLUTAD", awardedOre: 100_000, deductedBillingRunIds: [],
    invoice: null, createdAt: at, updatedAt: at, ...extra,
  } as BillingRunListRow; // testrad: bara fälten valet läser, resten har schemats standardvärden
}

const bad = (message: string) => ({ code: "BAD_REQUEST", message });

describe("settlementKrRun (#2297)", () => {
  const a = run("kr-a");
  const b = run("kr-b");

  it("en vald, väntande kostnadsräkning ges tillbaka", () => {
    expect(settlementKrRun([a, b], b.id)).toBe(b);
  });

  it.each([
    ["fakturerad", run("kr-x", { status: "SENT", kostnadsrakningStatus: "FAKTURERAD" })],
    ["ångrad", run("kr-x", { status: "VOIDED" })],
    ["av annan typ", run("kr-x", { type: "ACCONTO" })],
  ])("en vald körning som är %s avvisas", (_label, chosen) => {
    expect(() => settlementKrRun([a, chosen], chosen.id)).toThrow(expect.objectContaining(bad(KR_NOT_WAITING_MESSAGE)));
  });

  it("en vald körning som inte finns bland ärendets körningar avvisas", () => {
    expect(() => settlementKrRun([a], asId<"BillingRunId">("kr-annat-arende"))).toThrow(expect.objectContaining(bad(KR_NOT_WAITING_MESSAGE)));
  });

  it("utan val: ingen väntande ger ingen, en väntande ger den", () => {
    expect(settlementKrRun([], undefined)).toBeUndefined();
    expect(settlementKrRun([run("kr-x", { status: "VOIDED" })], undefined)).toBeUndefined();
    expect(settlementKrRun([a, run("kr-x", { status: "VOIDED" })], undefined)).toBe(a);
  });

  it("utan val när flera väntar: BAD_REQUEST, servern gissar inte", () => {
    expect(() => settlementKrRun([a, b], undefined)).toThrow(expect.objectContaining(bad(SEVERAL_KR_WAITING_MESSAGE)));
  });
});

describe("resolveAwardedOre (#828)", () => {
  it("utan kostnadsräkning: det inmatade beloppet, annars null", () => {
    expect(resolveAwardedOre(undefined, 5_000)).toBe(5_000);
    expect(resolveAwardedOre(undefined, undefined)).toBeNull();
  });

  it("en beslutad kostnadsräkning ger sitt beslut, inte det inmatade", () => {
    expect(resolveAwardedOre(run("kr-a"), 5_000)).toBe(100_000);
    expect(resolveAwardedOre(run("kr-a", { awardedOre: null }), 5_000)).toBeNull();
  });

  it("en kostnadsräkning utan beslut avvisas", () => {
    expect(() => resolveAwardedOre(run("kr-a", { kostnadsrakningStatus: "INSKICKAD" }), 5_000))
      .toThrow(expect.objectContaining(bad("Registrera domstolens beslut innan du skapar fakturan.")));
  });
});
