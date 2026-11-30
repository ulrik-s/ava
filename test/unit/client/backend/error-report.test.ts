/**
 * Webbläsarens rapportör till felloggen (#2342): ingenting före start (demon),
 * `localStorage` som buffert, sökvägen utan frågesträng, och ohanterade fel,
 * avvisade löften och `online` när den är startad.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import {
  browserErrorReporter, ERROR_REPORT_STORAGE_KEY, flushClientErrors, localStorageErrorBuffer, reportClientError,
  startErrorReporter, type ErrorReporter,
} from "@/lib/client/backend/error-report";
import type { ErrorReportEntry } from "@/lib/shared/observability/error-report";

/** En rapportör i minnet som samlar det som skickas. */
function fakeReporter(fail = false): ErrorReporter & { buffer: unknown; sent: ErrorReportEntry[][] } {
  const r = {
    buffer: [] as unknown,
    sent: [] as ErrorReportEntry[][],
    storage: { read: () => r.buffer, write: (e: ErrorReportEntry[]) => { r.buffer = e; } },
    send: (batch: ErrorReportEntry[]): Promise<void> => {
      if (fail) return Promise.reject(new Error("offline"));
      r.sent.push(batch);
      return Promise.resolve();
    },
  };
  return r;
}

let stop: (() => void) | null = null;
beforeEach(() => { localStorage.clear(); window.history.replaceState(null, "", "/matters/abc?q=Andersson#x"); });
afterEach(() => { stop?.(); stop = null; vi.restoreAllMocks(); });

describe("reportClientError", () => {
  it("gör ingenting innan rapportören har startats", async () => {
    reportClientError(new Error("x"), "render.failed");
    await flushClientErrors();
    expect(localStorage.getItem(ERROR_REPORT_STORAGE_KEY)).toBeNull();
  });

  it("buffrar posten med källan web och sidans sökväg utan frågesträng", () => {
    const r = fakeReporter(true);
    stop = startErrorReporter(r);
    reportClientError(new TypeError("boom"), "render.failed");
    reportClientError("varning", "sync.slow", "warn");
    expect(r.buffer).toMatchObject([
      { source: "web", level: "error", event: "render.failed", code: "TypeError", location: "/matters/abc", message: "boom" },
      { level: "warn", event: "sync.slow", message: "varning" },
    ]);
  });

  it("efter stopp buffras inget mer", () => {
    const r = fakeReporter(true);
    startErrorReporter(r)();
    reportClientError(new Error("x"), "render.failed");
    expect(r.buffer).toEqual([]);
  });
});

describe("startErrorReporter", () => {
  it("skickar bufferten vid start och vid online", async () => {
    const r = fakeReporter();
    r.buffer = [{ source: "web", level: "error", event: "sync.failed", message: "gammalt" }];
    stop = startErrorReporter(r);
    await flushClientErrors();
    expect(r.sent).toEqual([[{ source: "web", level: "error", event: "sync.failed", message: "gammalt" }]]);
    reportClientError(new Error("nytt"), "sync.failed");
    window.dispatchEvent(new Event("online"));
    await flushClientErrors();
    expect(r.sent[1]).toMatchObject([{ message: "nytt" }]);
    expect(r.buffer).toEqual([]);
  });

  it("ohanterade fel och avvisade löften buffras; lyssnarna tas bort vid stopp", () => {
    const r = fakeReporter(true);
    const stopIt = startErrorReporter(r);
    window.dispatchEvent(new ErrorEvent("error", { error: new RangeError("utanför"), message: "utanför" }));
    window.dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    const rejection = Object.assign(new Event("unhandledrejection"), { reason: new Error("avvisat") });
    window.dispatchEvent(rejection);
    expect(r.buffer).toMatchObject([
      { event: "window.error", code: "RangeError", message: "utanför" },
      { event: "window.error", message: "Script error." },
      { event: "window.unhandled_rejection", code: "Error", message: "avvisat" },
    ]);
    stopIt();
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("efter") }));
    expect(r.buffer).toHaveLength(3);
  });

  it("två samtidiga sändningar blir en", async () => {
    const r = fakeReporter();
    r.buffer = [{ source: "web", level: "error", event: "sync.failed" }];
    stop = startErrorReporter(r);
    await Promise.all([flushClientErrors(), flushClientErrors()]);
    expect(r.sent).toHaveLength(1);
  });
});

describe("localStorageErrorBuffer", () => {
  it("läser och skriver en nyckel i localStorage", () => {
    localStorageErrorBuffer.write([{ source: "web", level: "error", event: "sync.failed" }]);
    expect(localStorageErrorBuffer.read()).toEqual([{ source: "web", level: "error", event: "sync.failed" }]);
  });

  it("trasig JSON eller en lagring som kastar fäller inget", () => {
    localStorage.setItem(ERROR_REPORT_STORAGE_KEY, "{trasig");
    expect(localStorageErrorBuffer.read()).toEqual([]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    expect(() => localStorageErrorBuffer.write([])).not.toThrow();
  });

  it("en lagring som kastar håller posterna i minnet", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    localStorageErrorBuffer.write([{ source: "web", level: "error", event: "sync.failed" }]);
    expect(localStorageErrorBuffer.read()).toEqual([{ source: "web", level: "error", event: "sync.failed" }]);
  });

  it("webbläsarens rapportör skickar till servern; utan server ligger posten kvar", async () => {
    stop = startErrorReporter(browserErrorReporter);
    reportClientError(new Error("x"), "render.failed");
    await flushClientErrors();
    expect(localStorageErrorBuffer.read()).toMatchObject([{ event: "render.failed" }]);
  });
});
