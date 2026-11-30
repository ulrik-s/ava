/**
 * Outlook-tilläggets rapportör till felloggen (#2343): källan `outlook`,
 * bufferten i `localStorage` med minnet som reserv, och ett sändningsfel som
 * behåller posterna.
 */

import { beforeEach, describe, expect, it } from "vitest-compat";
import {
  ADDIN_ERROR_STORAGE_KEY, addinErrorBuffer, addinErrors, createAddinErrorReporter, type ErrorLogClient, type StringStore,
} from "@/lib/client/addin/error-report";
import { parseErrorReportBuffer, type ErrorReportEntry } from "@/lib/shared/observability/error-report";

/** En klient som samlar det som skickas, eller som alltid misslyckas. */
function fakeClient(fail = false): ErrorLogClient & { sent: ErrorReportEntry[][] } {
  const sent: ErrorReportEntry[][] = [];
  return {
    sent,
    errorLog: {
      report: {
        mutate: ({ entries }) => {
          if (fail) return Promise.reject(new Error("offline"));
          sent.push(entries);
          return Promise.resolve({ accepted: entries.length });
        },
      },
    },
  };
}

/** En lagring som kastar vid läsning och skrivning (spärrad i webbvyn). */
const blockedStore: StringStore = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("SecurityError"); },
};

beforeEach(() => { localStorage.clear(); });

describe("addinErrorBuffer", () => {
  it("buffrar i localStorage under tilläggets egen nyckel", () => {
    const reporter = createAddinErrorReporter(addinErrorBuffer());
    reporter.report(new TypeError("boom"), "addin.search");
    const stored = parseErrorReportBuffer(localStorage.getItem(ADDIN_ERROR_STORAGE_KEY) ?? "");
    expect(stored).toMatchObject([
      { source: "outlook", level: "error", event: "addin.search_failed", location: "addin.search", code: "TypeError", message: "boom" },
    ]);
  });

  it("faller tillbaka på minnet när lagringen kastar", async () => {
    const reporter = createAddinErrorReporter(addinErrorBuffer(() => blockedStore));
    reporter.report(new Error("a"), "addin.save");
    reporter.report(new Error("b"), "addin.login");
    const client = fakeClient();
    await reporter.flush(client);
    expect(client.sent.flat().map((e) => e.location)).toEqual(["addin.save", "addin.login"]);
  });

  it("håller posterna i minnet när bara skrivningen kastar", () => {
    const store: StringStore = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
    const buffer = addinErrorBuffer(() => store);
    createAddinErrorReporter(buffer).report(new Error("x"), "addin.connect");
    expect(buffer.read()).toMatchObject([{ location: "addin.connect" }]);
  });

  it("en trasig post i lagringen ger en tom buffert", () => {
    localStorage.setItem(ADDIN_ERROR_STORAGE_KEY, "{inte json");
    expect(addinErrorBuffer().read()).toEqual([]);
  });

  it("tappar de äldsta över 50 poster", () => {
    const buffer = addinErrorBuffer();
    const reporter = createAddinErrorReporter(buffer);
    for (let i = 0; i < 55; i++) reporter.report(new Error(`fel ${i}`), "addin.search");
    const entries = buffer.read();
    expect(Array.isArray(entries) ? entries.length : 0).toBe(50);
    expect(entries).toMatchObject(expect.arrayContaining([expect.objectContaining({ message: "fel 54" })]));
  });
});

describe("flush", () => {
  it("skickar med klienten och tömmer bufferten", async () => {
    const client = fakeClient();
    addinErrors.report(new Error("x"), "addin.start");
    await addinErrors.flush(client);
    expect(client.sent).toMatchObject([[{ source: "outlook", location: "addin.start" }]]);
    expect(parseErrorReportBuffer(localStorage.getItem(ADDIN_ERROR_STORAGE_KEY) ?? "")).toEqual([]);
  });

  it("ett sändningsfel behåller posterna och kastar inte", async () => {
    addinErrors.report(new Error("x"), "addin.save");
    await addinErrors.flush(fakeClient(true));
    expect(parseErrorReportBuffer(localStorage.getItem(ADDIN_ERROR_STORAGE_KEY) ?? "")).toMatchObject([{ location: "addin.save" }]);
  });

  it("inga indata eller stackspår följer med", () => {
    const err = Object.assign(new Error("fel"), { input: { client: "hemligt" } });
    addinErrors.report(err, "addin.save");
    const raw = localStorage.getItem(ADDIN_ERROR_STORAGE_KEY) ?? "";
    expect(raw).not.toContain("hemligt");
    expect(raw).not.toContain("stack");
  });
});
