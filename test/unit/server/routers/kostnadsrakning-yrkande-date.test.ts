/**
 * Kostnadsräkningens datum (#2372).
 *
 * `billingRun.createKostnadsrakning` tar det valfria `yrkandeDate`, i dag eller
 * framåt, som fakturadatumet i `createFinal`. Datumet styr värderingen (normåret,
 * samma belopp som dokumentbyggaren), referensens år och anteckningens datum.
 * `periodTo` och frysningen följer anropstiden. Körs genom hela routern mot en
 * riktig in-memory-store, med ett köat anrop så att anropstiden är känd.
 */
import { describe, expect, it } from "vitest-compat";
import { noopPorts } from "@/lib/server/adapters/noop-ports";
import type { Principal } from "@/lib/server/auth/principal";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { appRouter } from "@/lib/server/routers/_app";
import { kostnadsrakningClaimInclVat } from "@/lib/shared/billing/kostnadsrakning";
import { asId } from "@/lib/shared/schemas/ids";

const PRINCIPAL: Principal = {
  id: asId<"UserId">("u-1"), email: "a@x", name: "Anna", role: "ADMIN", organizationId: asId<"OrganizationId">("org-1"),
};
const MATTER = asId<"MatterId">("m-1");
/** Anropet köades 30/9 2026 kl. 12 svensk tid. */
const CALL_AT = Date.UTC(2026, 8, 30, 10);
const QUEUED = { mutationId: "019a0000-0000-7000-8000-00000000bbbb", at: CALL_AT };
const HUF = { hufStart: "2026-09-22T09:00:00.000Z", hufEnd: "2026-09-22T10:35:00.000Z" }; // 95 min
const NEXT_YEAR = "2027-03-15";

function setup() {
  const ds = new DemoDataStore({
    organizations: [{ id: "org-1", name: "X" }],
    matters: [{
      id: MATTER, organizationId: "org-1", matterNumber: "2026-0016", title: "Brottmål", status: "ACTIVE",
      paymentMethod: "OFFENTLIGT_UPPDRAG", isTaxeArende: true, taxaLevel: 1, createdAt: new Date(),
    }],
    users: [{ id: "u-1", organizationId: "org-1", email: "a@x", name: "Anna", role: "ADMIN" }],
    timeEntries: [{
      id: "te-1", organizationId: "org-1", userId: "u-1", matterId: MATTER, date: new Date("2026-09-20T10:00:00.000Z"),
      minutes: 150, description: "Post", hourlyRate: 250_000, billable: true, kind: "TIDSSPILLAN",
    }],
    expenses: [],
  }, async () => { /* writable */ });
  const ctx = buildContext({ dataStore: ds, ports: noopPorts, principal: PRINCIPAL });
  const caller = appRouter.createCaller({ ...ctx, queued: QUEUED });
  return { caller, ds };
}

async function frozenAt(ds: DemoDataStore): Promise<Date | null | undefined> {
  const te = await ds.timeEntries.findFirst({ where: { id: "te-1" } }) as { frozenAt?: Date | null };
  return te.frozenAt;
}

describe("createKostnadsrakning med kostnadsräkningens datum (#2372)", () => {
  it("ett datum nästa år: samma belopp som dokumentet, nästa års referens och anteckningens datum", async () => {
    const { caller } = setup();
    const { run } = await caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, taxaLevel: 1, yrkandeDate: NEXT_YEAR });
    const documentClaim = kostnadsrakningClaimInclVat({
      hufStart: new Date(HUF.hufStart), hufEnd: new Date(HUF.hufEnd), yrkandeDate: new Date(NEXT_YEAR), taxaLevel: 1,
      hasFTax: true, isTaxeArende: true,
      timeEntries: [{ id: "te-1", date: new Date("2026-09-20T10:00:00.000Z"), minutes: 150, description: "Post", billable: true, kind: "TIDSSPILLAN" }],
      expenses: [],
    });
    expect(run.workValueOreAtRun).toBe(documentClaim);
    expect(run.reference).toBe("KR-2027-0001");
    const notes = await caller.serviceNote.list({ matterId: MATTER });
    expect(notes.at(-1)?.date).toBe(NEXT_YEAR);
  });

  it("periodTo och posternas frozenAt är anropstiden, också med ett kommande datum", async () => {
    const { caller, ds } = setup();
    const { run } = await caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, taxaLevel: 1, yrkandeDate: NEXT_YEAR });
    expect(new Date(String(run.periodTo)).getTime()).toBe(CALL_AT);
    expect((await frozenAt(ds))?.getTime()).toBe(CALL_AT);
  });

  it("utan fältet: anropets dag, som förut", async () => {
    const { caller, ds } = setup();
    const { run } = await caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, taxaLevel: 1 });
    expect(run.reference).toBe("KR-2026-0001");
    expect((await caller.serviceNote.list({ matterId: MATTER })).at(-1)?.date).toBe("2026-09-30");
    expect(new Date(String(run.periodTo)).getTime()).toBe(CALL_AT);
    expect((await frozenAt(ds))?.getTime()).toBe(CALL_AT);
  });

  it("gårdagens datum ger PRECONDITION_FAILED, och ingen körning skapas eller post fryses", async () => {
    const { caller, ds } = setup();
    await expect(caller.billingRun.createKostnadsrakning({ matterId: MATTER, ...HUF, taxaLevel: 1, yrkandeDate: "2026-09-29" }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "Kostnadsräkningens datum kan inte vara före i dag." });
    expect((await caller.billingRun.list({ matterId: MATTER })).runs).toHaveLength(0);
    expect(await frozenAt(ds)).toBeFalsy();
  });
});
