/**
 * Reseräkningens tjänst (#2296) mot riktig DemoDataStore och in-memory-repona:
 * bara utlägg med resa, bara den valda juristens, bara perioden (svensk tid vid
 * månadsskiftet), också fakturerade, och att erhålla ur resan.
 */
import { describe, expect, it } from "vitest-compat";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { loadTravelClaim, travelClaimTrips } from "@/lib/server/reports/travel-claim";
import { buildInMemoryRepositories } from "@/lib/server/repositories/in-memory-repositories";
import { asId } from "@/lib/shared/schemas/ids";

const ORG = asId<"OrganizationId">("org-1");
const U1 = asId<"UserId">("u-1");
const TRIP = { from: "Kontoret", to: "Tingsrätten", mil: 3.5, krPerMil: 25 };
const NOVEMBER = { from: "2026-11-01", to: "2026-11-30", userId: U1 };

const expense = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
  id, userId: "u-1", matterId: "m-1", date: new Date(at), amount: 8_750, billable: true,
  description: id, trip: TRIP, ...extra,
});

function setup() {
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "Byrå" }],
    users: [
      { id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "LAWYER" },
      { id: "u-2", organizationId: "org-1", email: "b@x", name: "Bo", role: "LAWYER" },
    ],
    matters: [{ id: "m-1", organizationId: "org-1", matterNumber: "2026-0001", title: "Tvist", status: "ACTIVE", paymentMethod: "PRIVAT" }],
    expenses: [
      expense("ex-resa", "2026-11-10T09:00:00Z"),
      expense("ex-fakturerad", "2026-11-12T09:00:00Z", { invoiceId: "inv-1", trip: { ...TRIP, mil: 1.2, krPerMil: 18.5 } }),
      expense("ex-tag", "2026-11-13T09:00:00Z", { trip: null, description: "Tåg" }),
      expense("ex-bo", "2026-11-14T09:00:00Z", { userId: "u-2" }),
      // 1 december 00:30 svensk tid är 30 november 23:30 UTC: hör till december.
      expense("ex-december", "2026-11-30T23:30:00Z"),
      // 1 november 00:30 svensk tid är 31 oktober 23:30 UTC: hör till november.
      expense("ex-forsta", "2026-10-31T23:30:00Z"),
    ],
  }, async () => {});
  return buildInMemoryRepositories(ds);
}

describe("loadTravelClaim", () => {
  it("en okänd jurist ger null", async () => {
    expect(await loadTravelClaim(setup(), ORG, { ...NOVEMBER, userId: asId("finns-ej") })).toBeNull();
  });

  it("juristens resor i månaden, också fakturerade, utan utlägg utan resa", async () => {
    const claim = await loadTravelClaim(setup(), ORG, NOVEMBER);
    expect(claim?.user).toEqual({ id: U1, name: "Anna" });
    expect(claim?.period).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(claim?.trips.map((t) => [t.expenseId, t.date])).toEqual([
      ["ex-forsta", "2026-11-01"], ["ex-resa", "2026-11-10"], ["ex-fakturerad", "2026-11-12"],
    ]);
    expect(claim?.trips[1]).toMatchObject({ matterNumber: "2026-0001", title: "Tvist", ...TRIP, amountOre: 8_750 });
  });

  it("att erhålla räknas ur resan, inte ur utläggets belopp", async () => {
    const claim = await loadTravelClaim(setup(), ORG, NOVEMBER);
    expect(claim?.trips.find((t) => t.expenseId === "ex-fakturerad")?.amountOre).toBe(2_220);
  });
});

describe("travelClaimTrips", () => {
  it("hoppar över utlägg utan ärende", () => {
    const orphan = { id: asId<"ExpenseId">("ex-x"), date: new Date("2026-11-10T09:00:00Z"), trip: TRIP, matter: null };
    expect(travelClaimTrips([orphan])).toEqual([]);
  });
});
