/**
 * `ServerFirstSync` och felloggen (#2342): rapportören startas bara mot en
 * server, ohanterade fel och synkfel buffras, och bufferten skickas efter varje
 * synkrunda och vid `online`. Lyssnarna tas bort när komponenten avmonteras.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest-compat";
import { ServerFirstSync, type SyncableStore } from "@/components/shell/server-first-sync";
import type { ErrorReporter } from "@/lib/client/backend/error-report";
import type { ErrorReportEntry } from "@/lib/shared/observability/error-report";

/** En store vars synk lyckas, felar eller fastnar på en ändring. */
function fakeStore(outcome: "ok" | "fail" | "blocked"): { store: SyncableStore; reconciles: () => number } {
  let reconciles = 0;
  const entry = { mutationId: "m1", entity: "invoice", kind: "update" as const, row: { id: "i1" }, enqueuedAt: 0 };
  const result = { pulled: 0, pushed: 0, rebased: 0, replayed: 0, restored: 0, pruned: 0, conflicts: [], cursor: 0 };
  const store: SyncableStore = {
    reconcile: () => {
      reconciles++;
      if (outcome === "fail") return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve({ ...result, blocked: outcome === "blocked" ? { mutation: entry, error: new Error("låst period"), attempts: 1 } : null });
    },
    pendingCount: () => 0,
    oldestPendingAt: () => null,
    onLocalChange: () => () => {},
    requeue: async () => {},
    restore: () => Promise.resolve(0),
  };
  return { store, reconciles: () => reconciles };
}

/** Rapportör i minnet; `online` styr om sändningen går fram. */
function fakeReporter(): ErrorReporter & { buffer: ErrorReportEntry[]; sent: ErrorReportEntry[][]; online: boolean } {
  const r = {
    buffer: [] as ErrorReportEntry[],
    sent: [] as ErrorReportEntry[][],
    online: false,
    storage: { read: () => r.buffer, write: (e: ErrorReportEntry[]) => { r.buffer = e; } },
    send: (batch: ErrorReportEntry[]): Promise<void> => {
      if (!r.online) return Promise.reject(new Error("offline"));
      r.sent.push(batch);
      return Promise.resolve();
    },
  };
  return r;
}

const noReport = async (): Promise<void> => {};

function mount(store: SyncableStore | null, reporter: ErrorReporter) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerFirstSync store={store} reportDevice={noReport} requestPersistence={() => Promise.resolve("persisted")} errorReporter={reporter} />
    </QueryClientProvider>,
  );
}

describe("ServerFirstSync — felloggen (#2342)", () => {
  it("utan server startas ingen rapportör", () => {
    const r = fakeReporter();
    const { unmount } = mount(null, r);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("x") }));
    expect(r.buffer).toEqual([]);
    unmount();
  });

  it("ett misslyckat reconcile ger sync.failed; bufferten skickas vid online", async () => {
    const r = fakeReporter();
    const { store } = fakeStore("fail");
    const { unmount } = mount(store, r);
    await waitFor(() => expect(r.buffer).toMatchObject([{ source: "web", event: "sync.failed", code: "TypeError", message: "Failed to fetch" }]));
    r.online = true;
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(r.sent.flat().some((e) => e.event === "sync.failed")).toBe(true));
    unmount();
  });

  it("en ändring som fastnar rapporteras också som sync.failed", async () => {
    const r = fakeReporter();
    const { unmount } = mount(fakeStore("blocked").store, r);
    await waitFor(() => expect(r.buffer).toMatchObject([{ event: "sync.failed", message: "låst period" }]));
    unmount();
  });

  it("bufferten skickas efter en synkrunda", async () => {
    const r = fakeReporter();
    r.online = true;
    r.buffer = [{ source: "web", level: "error", event: "render.failed", message: "från förra besöket" }];
    const { store, reconciles } = fakeStore("ok");
    const { unmount } = mount(store, r);
    await waitFor(() => expect(reconciles()).toBeGreaterThan(0));
    await waitFor(() => expect(r.sent).toEqual([[{ source: "web", level: "error", event: "render.failed", message: "från förra besöket" }]]));
    expect(r.buffer).toEqual([]);
    unmount();
  });

  it("error och unhandledrejection buffras; lyssnarna tas bort vid avmontering", async () => {
    const r = fakeReporter();
    const { store, reconciles } = fakeStore("ok");
    const { unmount } = mount(store, r);
    await waitFor(() => expect(reconciles()).toBeGreaterThan(0));
    window.dispatchEvent(new ErrorEvent("error", { error: new RangeError("utanför") }));
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("avvisat") }));
    expect(r.buffer.map((e) => e.event)).toEqual(["window.error", "window.unhandled_rejection"]);
    unmount();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("efter") }));
    expect(r.buffer).toHaveLength(2);
  });
});
