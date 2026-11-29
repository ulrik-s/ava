/** EN värderingsregel för förslag, aconto och kostnadsräkning (rådgivnings-/0-kronorsbuggen). */
import { describe, expect, it } from "vitest-compat";
import { matterArvodeNet, matterEntryValueOre, matterKrArvodeRows } from "@/lib/shared/billing/billing-work-value";
import { timkostnadsnormFtaxForDate } from "@/lib/shared/billing/brottmalstaxa";
import { paymentMethodSchema, type PaymentMethod } from "@/lib/shared/schemas/enums";

const DATE = "2026-09-26";
const NORM = timkostnadsnormFtaxForDate(DATE);
const entry = (minutes: number, hourlyRate: number) => ({ minutes, hourlyRate, billable: true, date: DATE, kind: "ARBETE" as const });
const WORK = { timeEntries: [entry(60, 0), entry(390, 0)] }; // 7,5 h utan timpris

describe("matterArvodeNet", () => {
  it("rättshjälp: normen för HELA den registrerade tiden, oavsett posternas timpris (#1205)", () => {
    // Ingen timme dras av: rådgivningstimmen är en egen låst post som aldrig når underlaget.
    expect(matterArvodeNet({ paymentMethod: "RATTSHJALP" }, WORK, DATE)).toBe(Math.round(7.5 * NORM));
  });

  it("offentligt uppdrag (ej taxa): normen för hela tiden", () => {
    expect(matterArvodeNet({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: false }, WORK, DATE)).toBe(Math.round(7.5 * NORM));
  });

  it("privat, blandat och taxeärende: posternas egna á-priser", () => {
    const own = { timeEntries: [entry(120, 250_000)] };
    expect(matterArvodeNet({ paymentMethod: "PRIVAT" }, own, DATE)).toBe(500_000);
    expect(matterArvodeNet({ paymentMethod: "MIX" }, own, DATE)).toBe(500_000);
    expect(matterArvodeNet({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: true }, own, DATE)).toBe(500_000);
  });

  it("ej fastställt (#1730): som privat, inte på normen som rättshjälp/rättsskydd", () => {
    const own = { timeEntries: [entry(120, 250_000)] };
    expect(matterArvodeNet({ paymentMethod: "PENDING" }, own, DATE)).toBe(matterArvodeNet({ paymentMethod: "PRIVAT" }, own, DATE));
    expect(matterArvodeNet({ paymentMethod: "PENDING" }, own, DATE)).not.toBe(matterArvodeNet({ paymentMethod: "RATTSHJALP" }, own, DATE));
    expect(matterArvodeNet({ paymentMethod: "PENDING" }, own, DATE)).not.toBe(matterArvodeNet({ paymentMethod: "RATTSSKYDD" }, own, DATE));
  });
});

describe("matterEntryValueOre", () => {
  it("normen per post i domstolsersatta ärenden, eget á-pris annars", () => {
    expect(matterEntryValueOre({ paymentMethod: "RATTSHJALP" }, entry(60, 0), DATE)).toBe(NORM);
    expect(matterEntryValueOre({ paymentMethod: "PRIVAT" }, entry(60, 250_000), DATE)).toBe(250_000);
  });
});

// Taxeärendet läses genom `isTaxeMatter` (#1973): samma belopp som de tidigare inline-villkoren.
describe("värderingsregeln per betalningssätt och taxeflagga (#1973)", () => {
  const OWN = { timeEntries: [entry(120, 250_000)] };
  const OWN_RATES: ReadonlySet<PaymentMethod> = new Set(["PRIVAT", "MIX", "PENDING"]);
  const METHODS: readonly PaymentMethod[] = paymentMethodSchema.options;
  const usesOwn = (m: PaymentMethod, flag: boolean | null): boolean =>
    OWN_RATES.has(m) || (m === "OFFENTLIGT_UPPDRAG" && flag === true);
  const cases = METHODS.flatMap((m) => [true, false, null].map((flag) => ({ m, flag })));

  it("alla sex betalningssätt finns med", () => {
    expect(METHODS).toHaveLength(6);
  });

  it.each(cases)("$m med flaggan $flag", ({ m, flag }) => {
    const expected = usesOwn(m, flag) ? 500_000 : 2 * NORM;
    expect(matterArvodeNet({ paymentMethod: m, isTaxeArende: flag }, OWN, DATE)).toBe(expected);
  });

  it("rättshjälp och rättsskydd med taxeflaggan värderas på normen", () => {
    expect(matterArvodeNet({ paymentMethod: "RATTSHJALP", isTaxeArende: true }, OWN, DATE)).toBe(2 * NORM);
    expect(matterArvodeNet({ paymentMethod: "RATTSSKYDD", isTaxeArende: true }, OWN, DATE)).toBe(2 * NORM);
  });

  it("matterEntryValueOre och matterKrArvodeRows följer samma regel", () => {
    expect(matterEntryValueOre({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: true }, entry(60, 250_000), DATE)).toBe(250_000);
    expect(matterEntryValueOre({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: null }, entry(60, 250_000), DATE)).toBe(NORM);
    expect(matterKrArvodeRows({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: true }, OWN, DATE)).toEqual([500_000]);
    expect(matterKrArvodeRows({ paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: false }, OWN, DATE)).toEqual([2 * NORM]);
  });
});
