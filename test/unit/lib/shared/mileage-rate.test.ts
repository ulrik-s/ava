/**
 * Milersättningens omräkning (#1527): lagras i öre/km, visas och matas in i kr/mil.
 */

import { describe, it, expect } from "vitest-compat";
import {
  MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE,
  expenseTripSchema,
  kmFromMil,
  krPerKmFromKrPerMil,
  mileageAmountOre,
  mileageExpensePayload,
  mileageRateFromFormValue,
  mileageRateFromKrPerMil,
  mileageRateKrPerMil,
  mileageRateOrePerMil,
  mileageRateToFormValue,
  standardMileageKrPerMil,
} from "@/lib/shared/mileage-rate";
import { expenseSchema } from "@/lib/shared/schemas/billing";
import { VEHICLE_TYPE_LABELS, vehicleTypeSchema } from "@/lib/shared/schemas/enums";
import { userSchema } from "@/lib/shared/schemas/user";

describe("mileageRateOrePerMil", () => {
  it("räknar om öre/km till öre/mil", () => {
    expect(mileageRateOrePerMil(250)).toBe(2500);
    expect(mileageRateOrePerMil(95)).toBe(950);
  });
});

describe("mileageRateToFormValue", () => {
  it("visar lagrat öre/km som kr/mil", () => {
    expect(mileageRateToFormValue(250)).toBe("25");
    expect(mileageRateToFormValue(95)).toBe("9.5");
    expect(mileageRateToFormValue(120)).toBe("12");
  });

  it("tomt fält utan värde", () => {
    expect(mileageRateToFormValue(null)).toBe("");
    expect(mileageRateToFormValue(undefined)).toBe("");
  });
});

describe("mileageRateFromFormValue", () => {
  it("sparar kr/mil som öre/km", () => {
    expect(mileageRateFromFormValue("25")).toBe(250);
    expect(mileageRateFromFormValue("9.50")).toBe(95);
    expect(mileageRateFromFormValue("12")).toBe(120);
  });

  it("avrundar till närmaste hela öre/km", () => {
    expect(mileageRateFromFormValue("25.04")).toBe(250);
    expect(mileageRateFromFormValue("25.06")).toBe(251);
  });

  it("tomt fält sparar inget värde", () => {
    expect(mileageRateFromFormValue("")).toBeUndefined();
  });

  it("tål en tur och retur utan avvikelse", () => {
    for (const orePerKm of [95, 120, 250]) {
      expect(mileageRateFromFormValue(mileageRateToFormValue(orePerKm))).toBe(orePerKm);
    }
  });
});

describe("Skatteverkets schablon per biltyp (#1528)", () => {
  it("2026: egen bil 25, förmånsbil helt el 9,50, förmånsbil ej helt el 12 kr/mil", () => {
    expect(standardMileageKrPerMil("OWN_CAR")).toBe(25);
    expect(standardMileageKrPerMil("COMPANY_CAR_ELECTRIC")).toBe(9.5);
    expect(standardMileageKrPerMil("COMPANY_CAR_OTHER")).toBe(12);
  });

  it("har en nivå för varje biltyp, och varje nivå lagras exakt i öre/km", () => {
    expect(Object.keys(MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE).sort()).toEqual(Object.keys(VEHICLE_TYPE_LABELS).sort());
    for (const orePerMil of Object.values(MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE)) {
      expect(mileageRateKrPerMil(mileageRateFromKrPerMil(orePerMil / 100))).toBe(orePerMil / 100);
    }
  });
});

describe("mileageRateKrPerMil / mileageRateFromKrPerMil", () => {
  it("räknar om öre/km till kr/mil som tal; inget värde → null", () => {
    expect(mileageRateKrPerMil(250)).toBe(25);
    expect(mileageRateKrPerMil(95)).toBe(9.5);
    expect(mileageRateKrPerMil(null)).toBeNull();
    expect(mileageRateKrPerMil(undefined)).toBeNull();
  });

  it("räknar om kr/mil till närmaste hela öre/km", () => {
    expect(mileageRateFromKrPerMil(9.5)).toBe(95);
    expect(mileageRateFromKrPerMil(18.55)).toBe(186);
  });
});

describe("biltypen i schemat (#1528)", () => {
  it("vehicleTypeSchema tar de tre biltyperna och inget annat", () => {
    for (const t of ["OWN_CAR", "COMPANY_CAR_ELECTRIC", "COMPANY_CAR_OTHER"]) {
      expect(vehicleTypeSchema.parse(t)).toBe(t);
    }
    expect(vehicleTypeSchema.safeParse("BUSS").success).toBe(false);
  });

  it("userSchema tar en biltyp eller null", () => {
    const at = new Date("2026-01-01");
    const base = { id: "u1", organizationId: "o1", email: "a@x", name: "A", createdAt: at, updatedAt: at };
    expect(userSchema.parse({ ...base, vehicleType: "OWN_CAR" }).vehicleType).toBe("OWN_CAR");
    expect(userSchema.parse({ ...base, vehicleType: null }).vehicleType).toBeNull();
    expect(userSchema.safeParse({ ...base, vehicleType: "BUSS" }).success).toBe(false);
  });
});

describe("mileageExpensePayload (#1529)", () => {
  const trip = { date: "2026-03-15", from: "A", to: "B", mil: 3.5, krPerMil: 25 };

  it("3,5 mil à 25 kr → 8 750 öre exkl. moms med svensk decimal i beskrivningen", () => {
    expect(mileageExpensePayload(trip)).toEqual({
      date: "2026-03-15",
      amount: 8750,
      description: "Milersättning A – B, 3,5 mil à 25 kr",
      billable: true,
      vatRate: 0,
      vatIncluded: false,
      passThrough: false,
      trip: { from: "A", to: "B", mil: 3.5, krPerMil: 25 },
    });
  });

  it("avrundar beloppet till hela öre och kr/mil med decimal", () => {
    const p = mileageExpensePayload({ ...trip, mil: 1.23, krPerMil: 9.5 });
    expect(p.amount).toBe(1169); // 11,685 kr → 1 168,5 öre → 1 169
    expect(p.description).toBe("Milersättning A – B, 1,23 mil à 9,5 kr");
  });

  it("mileageAmountOre räknar mil × kr/mil i öre", () => {
    expect(mileageAmountOre(2, 18.5)).toBe(3700);
  });
});

describe("expenseTripSchema (#2292)", () => {
  const trip = { from: "Kontoret", to: "Tingsrätten", mil: 2.5, krPerMil: 25 };

  it("godtar en resa med från, till, mil och kr/mil", () => {
    expect(expenseTripSchema.parse(trip)).toEqual(trip);
  });

  it.each([
    ["tom från", { from: "" }],
    ["tom till", { to: "" }],
    ["noll mil", { mil: 0 }],
    ["negativa mil", { mil: -1 }],
    ["noll kr/mil", { krPerMil: 0 }],
    ["oändliga mil", { mil: Number.POSITIVE_INFINITY }],
  ])("avvisar %s", (_label, change) => {
    expect(expenseTripSchema.safeParse({ ...trip, ...change }).success).toBe(false);
  });

  it("expenseSchema tar en resa, null eller ingen alls", () => {
    const at = new Date("2026-01-01");
    const base = { id: "e1", userId: "u1", matterId: "m1", date: at, amount: 100, description: "X", createdAt: at, updatedAt: at };
    expect(expenseSchema.parse({ ...base, trip }).trip).toEqual(trip);
    expect(expenseSchema.parse({ ...base, trip: null }).trip).toBeNull();
    expect(expenseSchema.parse(base).trip).toBeUndefined();
    expect(expenseSchema.safeParse({ ...base, trip: { ...trip, mil: 0 } }).success).toBe(false);
  });
});

describe("km och kr per km för reseräkningen (#2296)", () => {
  it("mil × 10 och kr/mil ÷ 10", () => {
    expect(kmFromMil(3.5)).toBe(35);
    expect(krPerKmFromKrPerMil(25)).toBe(2.5);
    expect(krPerKmFromKrPerMil(18.5)).toBe(1.85);
  });

  it("avrundar till hundradelar, så att inga flyttalsfel syns", () => {
    expect(kmFromMil(0.1 + 0.2)).toBe(3);
    expect(kmFromMil(1.23456)).toBe(12.35);
    expect(krPerKmFromKrPerMil(0.3)).toBe(0.03);
  });
});
