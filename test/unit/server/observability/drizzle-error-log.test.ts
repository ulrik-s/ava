/**
 * Felloggen i Postgres (#2340, ADR 0043) — pglite.
 *
 * Det som skyddas: posterna skrivs i batch och listas nyast först med varje
 * filter, sidindelning och total; grupperingen sorteras störst först;
 * rensningen tar gamla poster och dygnstexter men inte nya; dygnstexten skrivs
 * över; och ingen läsning når en annan byrås poster.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest-compat";
import { DrizzleErrorLog } from "@/lib/server/observability/drizzle-error-log";
import type { ErrorLogEntry } from "@/lib/server/observability/error-log-store";
import { uuidv7 } from "@/lib/shared/uuid";
import { createTestDb, type TestDbHandle } from "../db/pg-test-db";

const at = (iso: string): Date => new Date(iso);
const FROM = at("2026-11-29T00:00:00Z");
const TO = at("2026-11-30T00:00:00Z");

function entry(organizationId: string, ts: string, extra: Partial<ErrorLogEntry> = {}): ErrorLogEntry {
  return { organizationId, ts: at(ts), level: "error", event: "trpc.call", source: "server", ...extra };
}

describe("DrizzleErrorLog (#2340)", () => {
  let handle: TestDbHandle;
  let store: DrizzleErrorLog;

  beforeAll(async () => {
    handle = await createTestDb();
    store = new DrizzleErrorLog(handle.db);
  });
  afterAll(async () => { await handle.close(); });

  it("writeBatch skriver alla fält; tomma fält blir null; en tom batch skriver inget", async () => {
    const org = uuidv7();
    const user = uuidv7();
    await store.writeBatch([]);
    await store.writeBatch([
      entry(org, "2026-11-29T08:00:00Z", {
        level: "warn", event: "job.failed", source: "web", location: "content-integrity", code: "INTERNAL",
        message: "fel", requestId: "R1", userId: user, outcome: "error", durationMs: 12, attempt: 2, count: 3, total: 4, ids: ["a"],
      }),
      entry(org, "2026-11-29T09:00:00Z"),
    ]);
    const { items, total } = await store.list({ organizationId: org, from: FROM, to: TO, offset: 0, limit: 10 });
    expect(total).toBe(2);
    expect(items[1]).toMatchObject({
      ts: at("2026-11-29T08:00:00Z"), level: "warn", event: "job.failed", source: "web", location: "content-integrity",
      code: "INTERNAL", message: "fel", requestId: "R1", userId: user, outcome: "error", durationMs: 12, attempt: 2,
      count: 3, total: 4, ids: ["a"],
    });
    expect(items[0]).toMatchObject({ level: "error", source: "server", location: null, message: null, userId: null, ids: null });
    expect(typeof items[0]?.id).toBe("string");
  });

  it("list: nyast först, filter på händelse, kod, nivå och källa, intervallet och sidor", async () => {
    const org = uuidv7();
    await store.writeBatch([
      entry(org, "2026-11-28T23:59:59Z"),
      entry(org, "2026-11-29T01:00:00Z", { code: "A" }),
      entry(org, "2026-11-29T02:00:00Z", { code: "B", level: "warn" }),
      entry(org, "2026-11-29T03:00:00Z", { event: "sync.failed", source: "web" }),
      entry(org, "2026-11-30T00:00:00Z"),
    ]);
    const list = (extra: object = {}) => store.list({ organizationId: org, from: FROM, to: TO, offset: 0, limit: 10, ...extra });
    expect((await list()).items.map((i) => i.ts.toISOString())).toEqual([
      "2026-11-29T03:00:00.000Z", "2026-11-29T02:00:00.000Z", "2026-11-29T01:00:00.000Z",
    ]);
    expect((await list({ event: "sync.failed" })).total).toBe(1);
    expect((await list({ code: "A" })).items.map((i) => i.code)).toEqual(["A"]);
    expect((await list({ level: "warn" })).items.map((i) => i.code)).toEqual(["B"]);
    expect((await list({ source: "web" })).items.map((i) => i.event)).toEqual(["sync.failed"]);
    const page = await list({ offset: 1, limit: 1 });
    expect({ codes: page.items.map((i) => i.code), total: page.total }).toEqual({ codes: ["B"], total: 3 });
  });

  it("groupByDay grupperar på händelse, kod, nivå och källa, störst antal först", async () => {
    const org = uuidv7();
    await store.writeBatch([
      entry(org, "2026-11-29T01:00:00Z", { event: "sync.failed", source: "web" }),
      entry(org, "2026-11-29T02:00:00Z", { code: "X" }),
      entry(org, "2026-11-29T03:00:00Z", { code: "X" }),
      entry(org, "2026-11-29T04:00:00Z", { code: "X", level: "warn" }),
      entry(org, "2026-11-30T04:00:00Z", { code: "X" }),
    ]);
    expect(await store.groupByDay({ organizationId: org, from: FROM, to: TO })).toEqual([
      { event: "trpc.call", code: "X", level: "error", source: "server", count: 2 },
      { event: "sync.failed", code: null, level: "error", source: "web", count: 1 },
      { event: "trpc.call", code: "X", level: "warn", source: "server", count: 1 },
    ]);
  });

  it("deleteOlderThan tar gamla poster och dygnstexter men inte nya", async () => {
    const org = uuidv7();
    await store.writeBatch([entry(org, "2026-10-01T00:00:00Z"), entry(org, "2026-11-29T00:00:00Z")]);
    await store.saveDigest({ organizationId: org, day: "2026-10-01", text: "gammal" });
    await store.saveDigest({ organizationId: org, day: "2026-11-29", text: "ny" });
    expect(await store.deleteOlderThan(at("2026-10-31T00:00:00Z"))).toBeGreaterThanOrEqual(1);
    const all = await store.list({ organizationId: org, from: at("2026-01-01T00:00:00Z"), to: TO, offset: 0, limit: 10 });
    expect(all.items.map((i) => i.ts.toISOString())).toEqual(["2026-11-29T00:00:00.000Z"]);
    expect(await store.getDigest({ organizationId: org, day: "2026-10-01" })).toBeNull();
    expect(await store.getDigest({ organizationId: org, day: "2026-11-29" })).toBe("ny");
  });

  it("saveDigest skriver över samma dygn; getDigest ger null när ingen finns", async () => {
    const org = uuidv7();
    await store.saveDigest({ organizationId: org, day: "2026-11-29", text: "första" });
    await store.saveDigest({ organizationId: org, day: "2026-11-29", text: "andra" });
    expect(await store.getDigest({ organizationId: org, day: "2026-11-29" })).toBe("andra");
    expect(await store.getDigest({ organizationId: org, day: "2026-11-28" })).toBeNull();
  });

  it("ingen läsning når en annan byrås poster eller dygnstext", async () => {
    const org = uuidv7();
    const other = uuidv7();
    await store.writeBatch([entry(other, "2026-11-29T05:00:00Z")]);
    await store.saveDigest({ organizationId: other, day: "2026-11-29", text: "annan byrå" });
    expect(await store.list({ organizationId: org, from: FROM, to: TO, offset: 0, limit: 10 })).toEqual({ items: [], total: 0 });
    expect(await store.groupByDay({ organizationId: org, from: FROM, to: TO })).toEqual([]);
    expect(await store.getDigest({ organizationId: org, day: "2026-11-29" })).toBeNull();
  });
});
