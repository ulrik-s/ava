/**
 * Resan på utlägget (#2292) genom `appRouter`: `expense.create` sparar resan och
 * `expense.list` ger den tillbaka; utan resa blir `trip` null, en ogiltig resa
 * avvisas, och `expense.update` rör aldrig resan.
 */
import { describe, expect, it } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import { asId } from "@/lib/shared/schemas/ids";

const PRINCIPAL: Principal = {
  id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "LAWYER", organizationId: asId<"OrganizationId">("org-1"),
};
const MATTER = asId<"MatterId">("m-1");
const TRIP = { from: "Kontoret", to: "Tingsrätten", mil: 3.5, krPerMil: 25 };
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

describe("resan på utlägget (#2292)", () => {
  it("create med resa sparar den, och list ger den", async () => {
    const caller = setup();
    const created = await caller.expense.create({ ...base, trip: TRIP });
    expect(created.trip).toEqual(TRIP);
    const { expenses } = await caller.expense.list({ matterId: MATTER });
    expect(expenses.map((e) => e.trip)).toEqual([TRIP]);
  });

  it("utan resa blir trip null", async () => {
    const caller = setup();
    await caller.expense.create(base);
    const { expenses } = await caller.expense.list({ matterId: MATTER });
    expect(expenses.map((e) => e.trip)).toEqual([null]);
  });

  it("en ogiltig resa avvisas med BAD_REQUEST, inget sparas", async () => {
    const caller = setup();
    await expect(caller.expense.create({ ...base, trip: { ...TRIP, mil: 0 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.expense.create({ ...base, trip: { ...TRIP, from: "" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await caller.expense.list({ matterId: MATTER })).total).toBe(0);
  });

  it("update rör inte resan", async () => {
    const caller = setup();
    const created = await caller.expense.create({ ...base, trip: TRIP });
    // update tar inget trip-fält: zod tar bort nyckeln, och resan ligger kvar.
    await caller.expense.update({ id: created.id, description: "Ny text", trip: null } as never);
    const { expenses } = await caller.expense.list({ matterId: MATTER });
    expect(expenses[0]).toMatchObject({ description: "Ny text", trip: TRIP });
  });
});
