/**
 * `errorLog.list` / `errorLog.summary` / `errorLog.report` (#2341): vem som
 * får läsa, vem som rapporterar, och vad som sparas.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { buildGitPorts } from "@/lib/server/adapters/git-ports";
import { buildContext } from "@/lib/server/build-context";
import { DemoDataStore } from "@/lib/server/data-store/DemoDataStore";
import { createHourlyLimit } from "@/lib/server/hourly-limit";
import { acceptReport, clampReportedAt, dayRange, ERROR_REPORTS_PER_HOUR, yesterday } from "@/lib/server/observability/error-log-service";
import type {
  ErrorLogDigestKey, ErrorLogEntry, ErrorLogGroup, ErrorLogItem, ErrorLogQuery, ErrorLogRange, ErrorLogStore,
} from "@/lib/server/observability/error-log-store";
import { appRouter } from "@/lib/server/routers/_app";
import { resetErrorReportLimit } from "@/lib/server/routers/errorLog";
import type { Context } from "@/lib/server/trpc-core";
import type { ErrorReportEntry } from "@/lib/shared/observability/error-report";
import { asId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";

const ORG = uuidv7();
const OTHER_ORG = uuidv7();
const USER = uuidv7();
const DAY_MS = 86_400_000;

const inRange = (e: { organizationId: string; ts: Date }, r: ErrorLogRange): boolean =>
  e.organizationId === r.organizationId && e.ts >= r.from && e.ts < r.to;

/** Felloggen i minnet, med portens avgränsning per byrå och intervall. */
function fakeStore() {
  const rows: ErrorLogEntry[] = [];
  const digests = new Map<string, string>();
  const queries: ErrorLogQuery[] = [];
  const store: ErrorLogStore = {
    writeBatch: (entries) => { rows.push(...entries); return Promise.resolve(); },
    list: (q) => {
      queries.push(q);
      const hits = rows.filter((e) => inRange(e, q) && (q.level === undefined || e.level === q.level) && (q.event === undefined || e.event === q.event))
        .sort((a, b) => b.ts.getTime() - a.ts.getTime());
      const items = hits.slice(q.offset, q.offset + q.limit).map((e, i): ErrorLogItem => ({
        id: String(i), ts: e.ts, level: e.level, event: e.event, source: e.source, location: null, code: null, message: null,
        requestId: null, userId: null, outcome: null, durationMs: null, attempt: null, count: null, total: null, ids: null,
      }));
      return Promise.resolve({ items, total: hits.length });
    },
    groupByDay: (r) => {
      const groups = new Map<string, ErrorLogGroup>();
      for (const e of rows.filter((x) => inRange(x, r))) {
        const key = `${e.event}|${e.code ?? ""}|${e.level}|${e.source}`;
        const g = groups.get(key) ?? { event: e.event, code: e.code ?? null, level: e.level, source: e.source, count: 0 };
        groups.set(key, { ...g, count: g.count + 1 });
      }
      return Promise.resolve([...groups.values()].sort((a, b) => b.count - a.count));
    },
    deleteOlderThan: () => Promise.resolve(0),
    saveDigest: (d) => { digests.set(`${d.organizationId}|${d.day}`, d.text); return Promise.resolve(); },
    getDigest: (k: ErrorLogDigestKey) => Promise.resolve(digests.get(`${k.organizationId}|${k.day}`) ?? null),
  };
  return { store, rows, digests, queries };
}

function caller(role: "ADMIN" | "LAWYER" | "ASSISTANT", errorLog?: ErrorLogStore, user = USER, org = ORG) {
  const ds = new DemoDataStore({});
  const ctx: Context = buildContext({
    dataStore: ds, ports: buildGitPorts(ds),
    principal: { id: asId<"UserId">(user), email: "a@byra.se", name: "A", role, organizationId: asId<"OrganizationId">(org) },
  });
  return appRouter.createCaller(errorLog ? { ...ctx, errorLog } : ctx).errorLog;
}

const entry = (patch: Partial<ErrorReportEntry> = {}): ErrorReportEntry => ({ source: "web", level: "error", event: "sync.failed", ...patch });
const row = (patch: Partial<ErrorLogEntry> = {}): ErrorLogEntry =>
  ({ organizationId: ORG, ts: new Date("2026-11-29T10:00:00Z"), level: "error", event: "sync.failed", source: "web", ...patch });

beforeEach(() => { resetErrorReportLimit(); });
afterEach(() => { vi.useRealTimers(); });

describe("errorLog.list", () => {
  it("ger byråns poster i perioden, filtrerade och nyast först, en sida i taget", async () => {
    const { store, rows, queries } = fakeStore();
    rows.push(
      row({ ts: new Date("2026-11-28T10:00:00Z"), event: "a" }),
      row({ ts: new Date("2026-11-29T10:00:00Z"), event: "b" }),
      row({ ts: new Date("2026-11-29T11:00:00Z"), event: "c", level: "warn" }),
      row({ ts: new Date("2026-11-30T10:00:00Z"), event: "d" }),
      row({ organizationId: OTHER_ORG, ts: new Date("2026-11-29T12:00:00Z"), event: "x" }),
    );
    const all = await caller("ADMIN", store).list({ from: "2026-11-28", to: "2026-11-29" });
    expect(all.total).toBe(3);
    expect(all.items.map((i) => i.event)).toEqual(["c", "b", "a"]);
    const page2 = await caller("ADMIN", store).list({ from: "2026-11-28", to: "2026-11-29", level: "error", page: 2, pageSize: 1 });
    expect(page2).toMatchObject({ total: 2, items: [{ event: "a" }] });
    expect(queries[1]).toEqual({ ...dayRange(ORG, "2026-11-28", "2026-11-29"), level: "error", offset: 1, limit: 1 });
  });

  it("perioden är svenska dagar: från midnatt första dagen till midnatt efter sista", () => {
    expect(dayRange(ORG, "2026-11-28", "2026-11-29")).toEqual({
      organizationId: ORG, from: new Date("2026-11-27T23:00:00Z"), to: new Date("2026-11-29T23:00:00Z"),
    });
  });

  it("pageSize högst 100, och datumen är YYYY-MM-DD", async () => {
    const { store } = fakeStore();
    await expect(caller("ADMIN", store).list({ from: "2026-11-28", to: "2026-11-29", pageSize: 101 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller("ADMIN", store).list({ from: "28/11", to: "2026-11-29" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("errorLog.summary", () => {
  it("i går som standard, grupperna efter antal och dygnets text", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T08:00:00Z"));
    const { store, rows, digests } = fakeStore();
    rows.push(row(), row(), row({ event: "render.error", code: "TypeError" }), row({ ts: new Date("2026-11-30T07:00:00Z") }));
    digests.set(`${ORG}|2026-11-29`, "Synken föll två gånger.");
    expect(await caller("ADMIN", store).summary()).toEqual({
      day: "2026-11-29",
      groups: [
        { event: "sync.failed", code: null, level: "error", source: "web", count: 2 },
        { event: "render.error", code: "TypeError", level: "error", source: "web", count: 1 },
      ],
      text: "Synken föll två gånger.",
    });
  });

  it("en given dag utan text ger null", async () => {
    const { store } = fakeStore();
    expect(await caller("ADMIN", store).summary({ day: "2026-11-01" })).toEqual({ day: "2026-11-01", groups: [], text: null });
  });

  it("i går räknas i svensk tid", () => {
    expect(yesterday(new Date("2026-11-29T23:30:00Z"))).toBe("2026-11-29");
    expect(yesterday(new Date("2026-11-29T22:30:00Z"))).toBe("2026-11-28");
  });
});

describe("errorLog.report", () => {
  it("byrå och användare tas från kontexten; meddelandet maskeras", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T08:00:00Z"));
    const { store, rows } = fakeStore();
    const sneaky = { ...entry({ message: "Fel för anna@byra.se", code: "TypeError", location: "/matters/1?q=x" }), organizationId: OTHER_ORG, userId: "någon" };
    expect(await caller("LAWYER", store).report({ entries: [sneaky] })).toEqual({ accepted: 1, dropped: 0 });
    expect(rows).toEqual([{
      organizationId: ORG, userId: USER, ts: new Date("2026-11-30T08:00:00Z"), level: "error", event: "sync.failed", source: "web",
      code: "TypeError", location: "/matters/1", requestId: undefined, message: expect.not.stringContaining("anna@byra.se"),
    }]);
  });

  it("ett långt meddelande sparas maskerat och högst 500 tecken", async () => {
    const { store, rows } = fakeStore();
    await caller("ASSISTANT", store).report({ entries: [entry({ message: `${"x".repeat(1500)} 19800101-1234` })] });
    expect(rows[0]?.message?.length).toBeLessThanOrEqual(500);
    expect(rows[0]?.message).not.toContain("19800101-1234");
  });

  it(`post ${ERROR_REPORTS_PER_HOUR + 1} inom en timme hamnar i dropped`, async () => {
    const { store, rows } = fakeStore();
    const twenty = { entries: Array.from({ length: 20 }, () => entry()) };
    for (let i = 0; i < 3; i++) expect(await caller("LAWYER", store).report(twenty)).toEqual({ accepted: 20, dropped: 0 });
    expect(await caller("LAWYER", store).report({ entries: [entry(), entry()] })).toEqual({ accepted: 0, dropped: 2 });
    expect(rows).toHaveLength(ERROR_REPORTS_PER_HOUR);
    expect(await caller("LAWYER", store, uuidv7()).report({ entries: [entry()] })).toEqual({ accepted: 1, dropped: 0 });
  });

  it("en post som inte följer schemat ger BAD_REQUEST för hela anropet", async () => {
    const { store, rows } = fakeStore();
    await expect(caller("LAWYER", store).report({ entries: [entry(), entry({ event: "Fel med mellanslag" })] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(rows).toEqual([]);
  });

  it("tiden kläms: framtid blir nu, äldre än 30 dagar blir 30 dagar sedan", () => {
    const now = new Date("2026-11-30T08:00:00Z");
    expect(clampReportedAt("2026-12-24T00:00:00Z", now)).toEqual(now);
    expect(clampReportedAt("2025-01-01T00:00:00Z", now)).toEqual(new Date(now.getTime() - 30 * DAY_MS));
    expect(clampReportedAt("2026-11-29T08:00:00Z", now)).toEqual(new Date("2026-11-29T08:00:00Z"));
    expect(clampReportedAt(undefined, now)).toBe(now);
  });

  it("acceptReport skriver bara posterna inom taket", async () => {
    const { store, rows } = fakeStore();
    const limit = createHourlyLimit();
    const who = { organizationId: ORG, userId: USER };
    const many = Array.from({ length: ERROR_REPORTS_PER_HOUR + 5 }, () => entry({ at: "2026-11-30T07:00:00Z" }));
    expect(await acceptReport(store, limit, who, many, new Date("2026-11-30T08:00:00Z"))).toEqual({ accepted: 60, dropped: 5 });
    expect(rows.every((r) => r.ts.getTime() === Date.parse("2026-11-30T07:00:00Z"))).toBe(true);
  });
});

describe("errorLog: behörighet och backend", () => {
  it("list och summary bara för admin", async () => {
    const { store } = fakeStore();
    for (const role of ["LAWYER", "ASSISTANT"] as const) {
      await expect(caller(role, store).list({ from: "2026-11-28", to: "2026-11-29" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(role, store).summary()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("en annan byrås poster syns aldrig", async () => {
    const { store, rows } = fakeStore();
    rows.push(row({ organizationId: OTHER_ORG }));
    expect((await caller("ADMIN", store).list({ from: "2026-11-29", to: "2026-11-29" })).total).toBe(0);
    expect((await caller("ADMIN", store).summary({ day: "2026-11-29" })).groups).toEqual([]);
    expect((await caller("ADMIN", store, USER, OTHER_ORG).list({ from: "2026-11-29", to: "2026-11-29" })).total).toBe(1);
  });

  it("utan port (demo) → NOT_IMPLEMENTED för varje procedur", async () => {
    await expect(caller("ADMIN").list({ from: "2026-11-28", to: "2026-11-29" })).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
    await expect(caller("ADMIN").summary()).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
    await expect(caller("ADMIN").report({ entries: [entry()] })).rejects.toMatchObject({ code: "NOT_IMPLEMENTED" });
  });
});
