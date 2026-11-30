/**
 * Enhetstest för offentligt uppdrag per ärendetyp (#1639): exakt
 * namnmatchning mot byråns markerade lista.
 */

import { describe, it, expect } from "vitest-compat";
import {
  DEFAULT_PUBLIC_ASSIGNMENT_TYPES, isPublicAssignmentType, isTaxeMatter, lockedPaymentMethod, withDefaultPublicAssignmentTypes,
} from "@/lib/shared/public-assignment";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/shared/schemas/enums";

const ORG = { publicAssignmentMatterTypes: ["Offentlig försvarare", "Målsägandebiträde"] };

describe("isPublicAssignmentType", () => {
  it("markerad ärendetyp är offentligt uppdrag", () => {
    expect(isPublicAssignmentType(ORG, "Målsägandebiträde")).toBe(true);
  });

  it("omarkerad typ, ingen typ eller annan stavning är det inte", () => {
    expect(isPublicAssignmentType(ORG, "Bodelning")).toBe(false);
    expect(isPublicAssignmentType(ORG, null)).toBe(false);
    expect(isPublicAssignmentType(ORG, "")).toBe(false);
    expect(isPublicAssignmentType(ORG, "målsägandebiträde")).toBe(false);
  });

  it("tom lista, byrå utan fältet, null och okänd byrå: inga markerade", () => {
    expect(isPublicAssignmentType({ publicAssignmentMatterTypes: [] }, "Bodelning")).toBe(false);
    expect(isPublicAssignmentType({}, "Bodelning")).toBe(false);
    expect(isPublicAssignmentType({ publicAssignmentMatterTypes: null }, "Bodelning")).toBe(false);
    expect(isPublicAssignmentType(null, "Bodelning")).toBe(false);
  });
});

describe("lockedPaymentMethod", () => {
  it("markerad typ låser till Offentligt uppdrag, annars inget lås", () => {
    expect(lockedPaymentMethod(ORG, "Offentlig försvarare")).toBe("OFFENTLIGT_UPPDRAG");
    expect(lockedPaymentMethod(ORG, "Bodelning")).toBeUndefined();
  });
});

// #1971: ett taxeärende är offentligt uppdrag OCH taxeflaggan.
describe("isTaxeMatter", () => {
  const methods = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];

  it("alla sex betalningssätt finns med", () => {
    expect(methods).toHaveLength(6);
  });

  it("sann bara för offentligt uppdrag med flaggan true", () => {
    for (const paymentMethod of methods) {
      expect(isTaxeMatter({ paymentMethod, isTaxeArende: true })).toBe(paymentMethod === "OFFENTLIGT_UPPDRAG");
      expect(isTaxeMatter({ paymentMethod, isTaxeArende: false })).toBe(false);
      expect(isTaxeMatter({ paymentMethod, isTaxeArende: null })).toBe(false);
      expect(isTaxeMatter({ paymentMethod })).toBe(false);
    }
  });

  it("saknat eller null betalningssätt ger falskt", () => {
    expect(isTaxeMatter({ isTaxeArende: true })).toBe(false);
    expect(isTaxeMatter({ paymentMethod: null, isTaxeArende: true })).toBe(false);
    expect(isTaxeMatter({})).toBe(false);
  });
});

// #2325 (flyttad från uppstartsfyllningen #1640): en ny byrå får standardtyperna.
describe("withDefaultPublicAssignmentTypes", () => {
  const ALL = ["Offentlig försvarare", "Målsägandebiträde", "Förvaltarskap", "Särskild företrädare"];

  it("lägger till saknade typer sist och markerar alla fyra", () => {
    expect(withDefaultPublicAssignmentTypes(["Bodelning"])).toEqual({
      matterTypes: ["Bodelning", ...ALL], publicAssignmentMatterTypes: ALL,
    });
    expect(DEFAULT_PUBLIC_ASSIGNMENT_TYPES).toEqual(ALL);
  });

  it("en befintlig typ med annat skiftläge återanvänds med byråns stavning", () => {
    expect(withDefaultPublicAssignmentTypes(["offentlig FÖRSVARARE", "Förvaltarskap"])).toEqual({
      matterTypes: ["offentlig FÖRSVARARE", "Förvaltarskap", "Målsägandebiträde", "Särskild företrädare"],
      publicAssignmentMatterTypes: ["offentlig FÖRSVARARE", "Målsägandebiträde", "Förvaltarskap", "Särskild företrädare"],
    });
  });

  it("en tom lista (ny byrå) ger de fyra typerna, alla markerade", () => {
    expect(withDefaultPublicAssignmentTypes([])).toEqual({ matterTypes: ALL, publicAssignmentMatterTypes: ALL });
  });
});
