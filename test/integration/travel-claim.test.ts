/**
 * Reseräkningen (#2296) genom `appRouter`: `reports.travelClaim` ger juristens
 * resor i perioden, och en milersättning vars belopp ändrats med `expense.update`
 * visar resan som den registrerades (km × kr/km), inte det ändrade beloppet.
 */
import { describe, expect, it } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import { asId } from "@/lib/shared/schemas/ids";

const USER = asId<"UserId">("u-1");
const PRINCIPAL: Principal = {
  id: USER, email: "a@x", name: "Anna", role: "LAWYER", organizationId: asId<"OrganizationId">("org-1"),
};
const MATTER = asId<"MatterId">("m-1");
const TRIP = { from: "Kontoret", to: "Tingsrätten", mil: 3.5, krPerMil: 25 };
const SEPTEMBER = { from: "2026-09-01", to: "2026-09-30", userId: USER };
const base = { matterId: MATTER, date: "2026-09-21", amount: 8750, description: "Milersättning", vatRate: 0 };

function setup() {
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{ id: MATTER, organizationId: "org-1", matterNumber: "2026-0001", title: "Ärende", status: "ACTIVE", paymentMethod: "PRIVAT", createdAt: new Date() }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "LAWYER" }],
    expenses: [],
  }, async () => { /* skrivbar */ });
  return appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL }));
}

describe("reports.travelClaim (#2296)", () => {
  it("ger juristens resor i perioden, utan utlägg utan resa", async () => {
    const caller = setup();
    await caller.expense.create({ ...base, trip: TRIP });
    await caller.expense.create({ ...base, description: "Parkering", amount: 4000 });
    const claim = await caller.reports.travelClaim(SEPTEMBER);
    expect(claim?.user.name).toBe("Anna");
    expect(claim?.trips.map((t) => [t.date, t.matterNumber, t.from, t.to, t.amountOre])).toEqual([
      ["2026-09-21", "2026-0001", "Kontoret", "Tingsrätten", 8750],
    ]);
    expect((await caller.reports.travelClaim({ ...SEPTEMBER, from: "2026-10-01", to: "2026-10-31" }))?.trips).toEqual([]);
  });

  it("ett ändrat belopp rör inte resan: att erhålla är fortfarande km × kr/km", async () => {
    const caller = setup();
    const created = await caller.expense.create({ ...base, trip: TRIP });
    await caller.expense.update({ id: created.id, amount: 12_000 });
    const claim = await caller.reports.travelClaim(SEPTEMBER);
    expect(claim?.trips.map((t) => [t.mil, t.krPerMil, t.amountOre])).toEqual([[3.5, 25, 8750]]);
  });
});
