/**
 * Felloggen för admin (#2344): den gemensamma hooken "server + ADMIN" och
 * fellogghooksen, som bara frågar servern för en administratör mot en server.
 */
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import { callsTo } from "../../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, type FakeTrpcWrapper } from "../../../helpers/trpc-fake";

const state = { sync: true, role: "ADMIN", summaries: 0, lists: [] as unknown[] };

vi.mock("@/lib/client/capabilities/use-capabilities", () => ({ useCapabilities: () => ({ sync: state.sync }) }));
vi.mock("@/lib/client/backend/server-trpc-client", () => ({
  serverTrpcClient: () => ({
    errorLog: {
      summary: { query: () => { state.summaries++; return Promise.resolve({ day: "2026-11-29", groups: [], text: null }); } },
      list: { query: (input: unknown) => { state.lists.push(input); return Promise.resolve({ items: [], total: 0 }); } },
    },
  }),
}));

const { useIsServerAdmin } = await import("@/lib/client/backend/server-admin");
const { errorLogPeriod, useErrorLogList, useErrorLogSummary } = await import("@/lib/client/backend/error-log");

const trpcWrapper = (): FakeTrpcWrapper => fakeTrpcWrapper({ "user.current": () => ({ role: state.role }) });
const NOW = new Date("2026-11-30T23:30:00Z"); // 1 december 00:30 svensk tid

beforeEach(() => {
  state.sync = true;
  state.role = "ADMIN";
  state.summaries = 0;
  state.lists = [];
});

describe("errorLogPeriod", () => {
  it("de senaste 30 dagarna fram till i dag, svensk tid", () => {
    expect(errorLogPeriod(NOW)).toEqual({ from: "2026-11-01", to: "2026-12-01" });
  });
});

describe("useIsServerAdmin", () => {
  it("sant för ADMIN mot en server", async () => {
    const { wrapper } = trpcWrapper();
    const { result } = renderHook(() => useIsServerAdmin(), { wrapper });
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("falskt för jurist och assistent", async () => {
    for (const role of ["LAWYER", "ASSISTANT"]) {
      state.role = role;
      const w = trpcWrapper();
      const { result } = renderHook(() => useIsServerAdmin(), { wrapper: w.wrapper });
      await waitFor(() => expect(callsTo(w.fake, "user.current")).toHaveLength(1));
      await waitFor(() => expect(w.queryClient.isFetching()).toBe(0));
      expect(result.current).toBe(false);
    }
  });

  it("i demon (ingen server) frågas inte ens efter rollen", async () => {
    state.sync = false;
    const w = trpcWrapper();
    const { result } = renderHook(() => useIsServerAdmin(), { wrapper: w.wrapper });
    await waitFor(() => expect(w.queryClient.isFetching()).toBe(0));
    expect(result.current).toBe(false);
    expect(callsTo(w.fake, "user.current")).toEqual([]);
  });
});

describe("fellogghooksen", () => {
  it("admin mot server: summary och list hämtas från servern, list med slag, period och sida", async () => {
    const { wrapper } = trpcWrapper();
    const summary = renderHook(() => useErrorLogSummary(), { wrapper });
    const list = renderHook(() => useErrorLogList({ event: "trpc.error", code: "INTERNAL" }, 2, NOW), { wrapper });
    await waitFor(() => expect(summary.result.current.data).toEqual({ day: "2026-11-29", groups: [], text: null }));
    await waitFor(() => expect(list.result.current.data).toEqual({ items: [], total: 0 }));
    expect(state.lists).toEqual([{ from: "2026-11-01", to: "2026-12-01", event: "trpc.error", code: "INTERNAL", page: 2, pageSize: 50 }]);
  });

  it("jurist eller demo: servern frågas inte", async () => {
    state.role = "LAWYER";
    const jurist = trpcWrapper();
    renderHook(() => useErrorLogSummary(), { wrapper: jurist.wrapper });
    renderHook(() => useErrorLogList({ event: "trpc.error" }, 1, NOW), { wrapper: jurist.wrapper });
    await waitFor(() => expect(callsTo(jurist.fake, "user.current").length).toBeGreaterThan(0));
    await waitFor(() => expect(jurist.queryClient.isFetching()).toBe(0));
    state.role = "ADMIN";
    state.sync = false;
    const demo = trpcWrapper();
    renderHook(() => useErrorLogSummary(), { wrapper: demo.wrapper });
    renderHook(() => useErrorLogList({ event: "trpc.error" }, 1, NOW), { wrapper: demo.wrapper });
    await waitFor(() => expect(demo.queryClient.isFetching()).toBe(0));
    expect(state.summaries).toBe(0);
    expect(state.lists).toEqual([]);
  });
});
