import { describe, expect, spyOn, test } from "bun:test";

import type { HelperDocumentRef } from "@/lib/shared/helper/protocol";
import { parseErrorReportBuffer, type ErrorReportEntry } from "@/lib/shared/observability/error-report";
import { asId } from "@/lib/shared/schemas/ids";
import { tokenOnlyToApprovedServers, type OriginFileDeps } from "../src/engine/allowed-origins.ts";
import {
  createHelperErrorReporter, fileErrorBuffer, recordProcessErrors, type ProcessLike, type SendToServer,
} from "../src/engine/error-reports.ts";

const FILE = "/data/error-reports.json";
const APPROVED = "https://ava-crm.io";

/** In-memory "filsystem" för error-reports.json (som allowed-origins.test.ts). */
function memFs(initial?: string): { deps: OriginFileDeps; files: Map<string, string> } {
  const files = new Map<string, string>();
  if (initial !== undefined) files.set(FILE, initial);
  return {
    files,
    deps: {
      readText: (p) => { const t = files.get(p); if (t === undefined) throw new Error("ENOENT"); return t; },
      mkdirp: () => {},
      writeText: (p, t) => { files.set(p, t); },
    },
  };
}

/** En sändare som samlar anropen, eller som alltid misslyckas. */
function recorder(fail = false): { send: SendToServer; calls: { url: string; auth: string | undefined; entries: ErrorReportEntry[] }[] } {
  const calls: { url: string; auth: string | undefined; entries: ErrorReportEntry[] }[] = [];
  return {
    calls,
    send: (url, auth, entries) => {
      if (fail) return Promise.reject(new Error("offline"));
      calls.push({ url, auth, entries });
      return Promise.resolve();
    },
  };
}

/** Rapportören med en filbuffert, den riktiga token-grinden och en sändare. */
function setup(o: { fail?: boolean; initial?: string } = {}) {
  const fs = memFs(o.initial);
  const rec = recorder(o.fail);
  const tokenCalls: string[] = [];
  const approved = (): string[] => [APPROVED];
  const serverAuth = tokenOnlyToApprovedServers(() => { tokenCalls.push("token"); return Promise.resolve("Bearer helper-token"); }, approved);
  const reporter = createHelperErrorReporter({ storage: fileErrorBuffer("/data", fs.deps), approved, serverAuth, send: rec.send });
  const buffered = (): unknown[] => parseErrorReportBuffer(fs.files.get(FILE) ?? "");
  return { ...fs, ...rec, reporter, tokenCalls, buffered };
}

const DOC: HelperDocumentRef = { id: asId<"DocumentId">("d1"), trpcUrl: "https://ava-crm.io/api/trpc" };

describe("fileErrorBuffer", () => {
  test("skriver och läser error-reports.json", () => {
    const { deps, files } = memFs();
    const buffer = fileErrorBuffer("/data", deps);
    buffer.write([{ source: "helper", level: "error", event: "helper.start_failed" }]);
    expect(parseErrorReportBuffer(files.get(FILE) ?? "")).toEqual([{ source: "helper", level: "error", event: "helper.start_failed" }]);
    expect(buffer.read()).toEqual([{ source: "helper", level: "error", event: "helper.start_failed" }]);
  });

  test("saknad eller trasig fil ger tom buffert", () => {
    expect(fileErrorBuffer("/data", memFs().deps).read()).toEqual([]);
    expect(fileErrorBuffer("/data", memFs("{inte json").deps).read()).toEqual([]);
  });

  test("utan datakatalog hålls posterna i minnet", () => {
    const buffer = fileErrorBuffer(null, memFs().deps);
    expect(buffer.read()).toEqual([]);
    buffer.write([{ source: "helper", level: "error", event: "x" }]);
    expect(buffer.read()).toEqual([{ source: "helper", level: "error", event: "x" }]);
  });

  test("en disk som inte går att skriva fäller inget", () => {
    const deps: OriginFileDeps = { readText: () => "[]", mkdirp: () => { throw new Error("EACCES"); }, writeText: () => {} };
    expect(() => fileErrorBuffer("/data", deps).write([])).not.toThrow();
  });
});

describe("report (fel utan server)", () => {
  test("buffras i filen med källan helper och platsen", () => {
    const { reporter, buffered } = setup();
    reporter.report(new TypeError("port upptagen"), "helper.start");
    reporter.report(new Error("offline"), "helper.update");
    expect(buffered()).toMatchObject([
      { source: "helper", level: "error", event: "helper.start_failed", location: "helper.start", code: "TypeError", message: "port upptagen" },
      { event: "helper.update_failed", location: "helper.update" },
    ]);
  });

  test("tappar de äldsta vid 50 poster", () => {
    const { reporter, buffered } = setup();
    for (let i = 0; i < 52; i++) reporter.report(new Error(`fel ${i}`), "helper.start");
    const entries = buffered();
    expect(entries.length).toBe(50);
    expect(entries).toMatchObject(expect.arrayContaining([expect.objectContaining({ message: "fel 51" })]));
  });

  test("inga stackspår följer med", () => {
    const { reporter, files } = setup();
    reporter.report(new Error("x"), "helper.process");
    expect(files.get(FILE)).not.toContain("stack");
    expect(files.get(FILE)).not.toContain("at ");
  });
});

describe("reportDocument", () => {
  test("skickas till dokumentets server med helperns token", async () => {
    const { reporter, calls } = setup();
    await reporter.reportDocument(DOC, new Error("hämtning misslyckades"));
    expect(calls).toMatchObject([{
      url: "https://ava-crm.io/api/trpc", auth: "Bearer helper-token",
      entries: [{ source: "helper", event: "helper.document_failed", location: "helper.document" }],
    }]);
  });

  test("webbläsarens header används när den finns", async () => {
    const { reporter, calls, tokenCalls } = setup();
    await reporter.reportDocument(DOC, new Error("x"), "Bearer browser");
    expect(calls[0]?.auth).toBe("Bearer browser");
    expect(tokenCalls).toEqual([]);
  });

  test("går sändningen inte buffras posten i filen", async () => {
    const { reporter, buffered } = setup({ fail: true });
    await reporter.reportDocument(DOC, new Error("x"));
    expect(buffered()).toMatchObject([{ location: "helper.document" }]);
  });
});

describe("sändning med dokumentets tRPC-klient", () => {
  test("errorLog.report med Bearer till endpointen", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = Object.assign((url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: url instanceof Request ? url.url : url.toString(), auth: new Headers(init?.headers).get("authorization") });
      const body = JSON.stringify([{ result: { data: { json: { accepted: 1 } } } }]);
      return Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }));
    }, { preconnect: orig.preconnect });
    try {
      const fs = memFs();
      const reporter = createHelperErrorReporter({
        storage: fileErrorBuffer("/data", fs.deps), approved: () => [APPROVED], serverAuth: () => Promise.resolve("Bearer t"),
      });
      await reporter.reportDocument(DOC, new Error("x"));
      expect(seen[0]?.url).toStartWith("https://ava-crm.io/api/trpc/errorLog.report");
      expect(seen[0]?.auth).toBe("Bearer t");
      expect(fs.files.get(FILE)).toBeUndefined();
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("flushTo", () => {
  const PENDING = JSON.stringify([{ source: "helper", level: "error", event: "helper.start_failed", location: "helper.start" }]);

  test("bufferten skickas till en godkänd https-server på <origin>/api/trpc", async () => {
    const { reporter, calls, buffered } = setup({ initial: PENDING });
    await reporter.flushTo(APPROVED);
    expect(calls).toMatchObject([{ url: "https://ava-crm.io/api/trpc", auth: "Bearer helper-token", entries: [{ location: "helper.start" }] }]);
    expect(buffered()).toEqual([]);
  });

  test("aldrig till en server som inte är godkänd, och ingen token hämtas", async () => {
    const { reporter, calls, tokenCalls, buffered } = setup({ initial: PENDING });
    await reporter.flushTo("https://evil.example");
    await reporter.flushTo("http://ava-crm.io");
    expect(calls).toEqual([]);
    expect(tokenCalls).toEqual([]);
    expect(buffered()).toMatchObject([{ location: "helper.start" }]);
  });

  test("tom buffert: ingen token och ingen sändning", async () => {
    const { reporter, calls, tokenCalls } = setup();
    await reporter.flushTo(APPROVED);
    expect(calls).toEqual([]);
    expect(tokenCalls).toEqual([]);
  });

  test("utan token skickas inget", async () => {
    const fs = memFs(PENDING);
    const rec = recorder();
    const reporter = createHelperErrorReporter({
      storage: fileErrorBuffer("/data", fs.deps), approved: () => [APPROVED], serverAuth: () => Promise.resolve(undefined), send: rec.send,
    });
    await reporter.flushTo(APPROVED);
    expect(rec.calls).toEqual([]);
  });

  test("ett sändningsfel behåller posterna; samtidiga anrop delar en sändning", async () => {
    const { reporter, buffered } = setup({ fail: true, initial: PENDING });
    const a = reporter.flushTo(APPROVED);
    expect(reporter.flushTo(APPROVED)).toBe(a);
    await a;
    expect(buffered()).toMatchObject([{ location: "helper.start" }]);
  });
});

describe("recordProcessErrors", () => {
  /** En process som samlar lyssnarna. */
  function fakeProcess(): ProcessLike & { listeners: Map<string, (err: unknown) => void> } {
    const listeners = new Map<string, (err: unknown) => void>();
    return { listeners, on: (event, listener) => { listeners.set(event, listener); } };
  }

  test("ohanterade fel skrivs till filen som helper.process", () => {
    const { reporter, buffered } = setup();
    const proc = fakeProcess();
    recordProcessErrors(proc, reporter);
    proc.listeners.get("uncaughtExceptionMonitor")?.(new Error("krasch"));
    expect(buffered()).toMatchObject([{ event: "helper.uncaught_exception", location: "helper.process", message: "krasch" }]);
  });

  test("en avvisning skrivs och kastas vidare, utan att räknas två gånger", () => {
    const { reporter, buffered } = setup();
    const proc = fakeProcess();
    recordProcessErrors(proc, reporter);
    const reason = new Error("avvisad");
    expect(() => proc.listeners.get("unhandledRejection")?.(reason)).toThrow("avvisad");
    proc.listeners.get("uncaughtExceptionMonitor")?.(reason);
    expect(buffered()).toMatchObject([{ event: "helper.unhandled_rejection", location: "helper.process" }]);
    expect(buffered().length).toBe(1);
  });

  test("i läget warn (Electron) skrivs avvisningen och en varning, utan att kastas", () => {
    const { reporter, buffered } = setup();
    const proc = fakeProcess();
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    recordProcessErrors(proc, reporter, "warn");
    const reason = new Error("avvisad");
    expect(() => proc.listeners.get("unhandledRejection")?.(reason)).not.toThrow();
    expect(warn).toHaveBeenCalledWith("UnhandledPromiseRejectionWarning:", reason);
    warn.mockRestore();
    expect(buffered()).toMatchObject([{ event: "helper.unhandled_rejection", location: "helper.process" }]);
  });
});
