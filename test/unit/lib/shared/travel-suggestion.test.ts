/**
 * Resförslaget (#2295): raderna ur platsen, färdsättet och profilens kr/mil,
 * och vilka anrop som görs när arbetsposten sparas. Platserna är påhittade.
 */
import { describe, expect, it } from "vitest-compat";
import type { TravelPlace } from "@/lib/shared/travel-places";
import {
  isTravelMode,
  costRowOre, mileageRowOre, spillDescription, suggestTravel, travelCalls, withTravelMode, type TravelSuggestion,
} from "@/lib/shared/travel-suggestion";

const PLACE: TravelPlace = { id: "p1", name: "Påhittade tingsrätten", keywords: ["påhitt"], minutes: 90, mil: 4, text: null };
const DATE = "2026-11-30";

/** Bil med parkeringsbelopp, för anropstesterna. */
function car(over: Partial<TravelSuggestion> = {}): TravelSuggestion {
  const s = suggestTravel(PLACE, "BIL", 25);
  return { ...s, cost: { ...s.cost, amountKr: 40 }, ...over };
}

describe("spillDescription", () => {
  it("ger standardtexten med platsens namn", () => {
    expect(spillDescription(PLACE)).toBe("Spilltid i samband med resa från kontoret – Påhittade tingsrätten t/r");
  });

  it("ger platsens egna text när den finns", () => {
    expect(spillDescription({ ...PLACE, text: "Resa till rätten" })).toBe("Resa till rätten");
  });
});

describe("suggestTravel", () => {
  it("bil: tidsspillan med platsens restid, milersättning ur listan och parkering 25 %", () => {
    const s = suggestTravel(PLACE, "BIL", 25);
    expect(s).toMatchObject({ placeId: "p1", placeName: "Påhittade tingsrätten", mode: "BIL" });
    expect(s.spill).toEqual({ include: true, minutes: 90, description: spillDescription(PLACE), kind: "TIDSSPILLAN" });
    expect(s.mileage).toEqual({ include: true, from: "Kontoret", to: "Påhittade tingsrätten", mil: 4, krPerMil: 25 });
    expect(s.cost).toEqual({ include: true, description: "Parkeringsavgift", amountKr: null, vatRate: 2500 });
  });

  it("tåg: tågbiljett 6 %, ingen milersättning och ingen parkering", () => {
    const s = suggestTravel(PLACE, "TAG", 25);
    expect(s.mileage).toBeNull();
    expect(s.cost).toEqual({ include: true, description: "Tågbiljett – Påhittade tingsrätten t/r", amountKr: null, vatRate: 600 });
  });

  it("ingen milersättning när platsen saknar mil", () => {
    expect(suggestTravel({ ...PLACE, mil: null }, "BIL", 25).mileage).toBeNull();
  });

  it("tomt kr/mil när profilen saknar belopp", () => {
    expect(suggestTravel(PLACE, "BIL", null).mileage?.krPerMil).toBeNull();
  });
});

describe("withTravelMode", () => {
  it("fyller utläggen på nytt men behåller en ändrad tidsspillan", () => {
    const edited = { ...car(), spill: { ...car().spill, minutes: 120 } };
    const train = withTravelMode(edited, PLACE, "TAG", 25);
    expect(train.spill.minutes).toBe(120);
    expect(train.mileage).toBeNull();
    expect(train.cost.vatRate).toBe(600);
    expect(withTravelMode(train, PLACE, "BIL", 25).mileage?.mil).toBe(4);
  });
});

describe("beloppen", () => {
  it("milersättning = mil × kr/mil, 0 när något saknas", () => {
    const row = { include: true, from: "Kontoret", to: "X", mil: 4, krPerMil: 25 };
    expect(mileageRowOre(row)).toBe(10_000);
    expect(mileageRowOre({ ...row, krPerMil: null })).toBe(0);
    expect(mileageRowOre({ ...row, mil: null })).toBe(0);
  });

  it("kostnadsraden i öre, 0 när den är tom", () => {
    expect(costRowOre({ include: true, description: "P", amountKr: 40.5, vatRate: 2500 })).toBe(4050);
    expect(costRowOre({ include: true, description: "P", amountKr: null, vatRate: 2500 })).toBe(0);
  });
});

describe("travelCalls", () => {
  it("inget förslag ger inga anrop", () => {
    expect(travelCalls(null, DATE)).toEqual({ spill: null, expenses: [] });
  });

  it("tidsspillan som TIDSSPILLAN utan timpris, och utläggen debiterbara", () => {
    const calls = travelCalls(car(), DATE);
    expect(calls.spill).toEqual({ date: DATE, minutes: 90, description: spillDescription(PLACE), kind: "TIDSSPILLAN", billable: true });
    expect(calls.spill).not.toHaveProperty("hourlyRate");
    expect(calls.expenses).toEqual([
      { key: "mileage", input: expect.objectContaining({
        date: DATE, amount: 10_000, billable: true, vatRate: 0,
        trip: { from: "Kontoret", to: "Påhittade tingsrätten", mil: 4, krPerMil: 25 },
      }) },
      { key: "cost", input: {
        date: DATE, amount: 4000, description: "Parkeringsavgift", billable: true,
        vatRate: 2500, vatIncluded: false, passThrough: false,
      } },
    ]);
  });

  it("tåg ger tågbiljetten med 6 %", () => {
    const s = withTravelMode(car(), PLACE, "TAG", 25);
    const calls = travelCalls({ ...s, cost: { ...s.cost, amountKr: 300 } }, DATE);
    expect(calls.expenses).toEqual([{ key: "cost", input: expect.objectContaining({ amount: 30_000, vatRate: 600 }) }]);
  });

  it("en urkryssad rad ger inget anrop", () => {
    const s = car();
    const calls = travelCalls({
      ...s,
      spill: { ...s.spill, include: false },
      mileage: s.mileage ? { ...s.mileage, include: false } : null,
      cost: { ...s.cost, include: false },
    }, DATE);
    expect(calls).toEqual({ spill: null, expenses: [] });
  });

  it("en rad utan belopp ger inget anrop: tid 0, tomt belopp, mil × kr/mil = 0", () => {
    const s = suggestTravel(PLACE, "BIL", null);
    const calls = travelCalls({ ...s, spill: { ...s.spill, minutes: 0 } }, DATE);
    expect(calls).toEqual({ spill: null, expenses: [] });
  });

  it("ingen milersättning utan Från eller Till", () => {
    const s = car();
    const blank = s.mileage ? { ...s.mileage, from: " " } : null;
    expect(travelCalls({ ...s, mileage: blank }, DATE).expenses.map((e) => e.key)).toEqual(["cost"]);
  });
});

describe("isTravelMode", () => {
  it("godtar bil och tåg men inget annat", () => {
    expect(isTravelMode("BIL")).toBe(true);
    expect(isTravelMode("TAG")).toBe(true);
    expect(isTravelMode("FLYG")).toBe(false);
    expect(isTravelMode(undefined)).toBe(false);
  });
});
