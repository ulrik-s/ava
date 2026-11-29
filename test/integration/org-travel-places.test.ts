/**
 * Byråns reseplatser (#2293) genom `appRouter`: admin sparar listan och
 * `getSettings` ger den normaliserad; en jurist får FORBIDDEN; en byrå utan
 * lista får `[]`. Kön (anropet spelat upp av servern) prövas i
 * `procedure-replayer-admin.test.ts`. Platserna är påhittade.
 */
import { describe, expect, it } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import type { UserRole } from "@/lib/shared/schemas/enums";
import { asId } from "@/lib/shared/schemas/ids";

const PLACE = { id: "p-1", name: " Exempelby tingsrätt ", keywords: [" exempelby ", "exempelby"], minutes: 120, mil: 8, text: " " };

function setup(role: UserRole = "ADMIN") {
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role }],
  }, async () => { /* skrivbar */ });
  const principal: Principal = { id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role, organizationId: asId<"OrganizationId">("org-1") };
  return appRouter.createCaller(buildContext({ dataStore: ds, ports: noopPorts, principal }));
}

describe("byråns reseplatser i organization-routern (#2293)", () => {
  it("en byrå utan lista får en tom lista", async () => {
    expect((await setup().organization.getSettings()).travelPlaces).toEqual([]);
  });

  it("admin sparar listan och getSettings ger den normaliserad", async () => {
    const caller = setup();
    await caller.organization.updateSettings({ travelPlaces: [PLACE, { ...PLACE, id: "p-2", name: "  " }] });
    expect((await caller.organization.getSettings()).travelPlaces).toEqual([
      { id: "p-1", name: "Exempelby tingsrätt", keywords: ["exempelby"], minutes: 120, mil: 8, text: null },
    ]);
  });

  it("hela listan ersätts", async () => {
    const caller = setup();
    await caller.organization.updateSettings({ travelPlaces: [PLACE] });
    await caller.organization.updateSettings({ travelPlaces: [] });
    expect((await caller.organization.getSettings()).travelPlaces).toEqual([]);
  });

  it("en otillåten restid avvisas och felet namnger platsen", async () => {
    await expect(setup().organization.updateSettings({ travelPlaces: [{ ...PLACE, name: "Exempelby", minutes: 20 }] }))
      .rejects.toThrow(/Platsen ”Exempelby”/);
  });

  it.each(["LAWYER", "ASSISTANT"] as const)("%s: får inte ändra listan (FORBIDDEN)", async (role) => {
    const caller = setup(role);
    await expect(caller.organization.updateSettings({ travelPlaces: [PLACE] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await caller.organization.getSettings()).travelPlaces).toEqual([]);
  });
});
