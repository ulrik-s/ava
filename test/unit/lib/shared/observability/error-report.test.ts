/**
 * Klientens felrapport (#2341): mönstren stänger fri text i allt utom
 * `message`, `location` kortas före kontrollen, och anropet har 1–20 poster.
 */

import { describe, expect, it } from "vitest-compat";
import {
  bufferErrorReport, errorCodeOf, errorReportEntry, errorReportEntrySchema, errorReportSchema, flushErrorReports,
  MAX_BUFFERED_ERROR_REPORTS, MAX_ERROR_REPORT_ENTRIES, MAX_ERROR_REPORT_MESSAGE, parseErrorReportBuffer, stringStoreErrorBuffer, withoutQuery,
  type ErrorReportEntry, type ErrorReportStorage, type StringStore,
} from "@/lib/shared/observability/error-report";
import { newRequestId } from "@/lib/shared/observability/request-id";

const base = { source: "web" as const, level: "error" as const, event: "sync.failed" };
const ok = (patch: Record<string, unknown>): boolean => errorReportEntrySchema.safeParse({ ...base, ...patch }).success;

describe("errorReportEntrySchema", () => {
  it("godtar en minimal post och en fullständig", () => {
    expect(ok({})).toBe(true);
    expect(errorReportEntrySchema.parse({
      ...base, code: "INTERNAL_SERVER_ERROR", location: "/matters/abc", requestId: newRequestId(),
      at: "2026-11-30T10:00:00.000Z", message: "Något gick fel",
    })).toMatchObject({ code: "INTERNAL_SERVER_ERROR", location: "/matters/abc" });
  });

  it("källan och nivån är slutna listor; servern är ingen klient", () => {
    expect(ok({ source: "helper" })).toBe(true);
    expect(ok({ source: "outlook", level: "warn" })).toBe(true);
    expect(ok({ source: "server" })).toBe(false);
    expect(ok({ level: "info" })).toBe(false);
  });

  it("event: gemen först, inga mellanslag, @, : eller siffra först", () => {
    expect(ok({ event: "render_error.boundary-1" })).toBe(true);
    for (const event of ["Sync.failed", "1sync", "sync failed", "a@b.se", "sync:failed", "19800101-1234", "", "a".repeat(65)]) {
      expect(ok({ event }), event).toBe(false);
    }
  });

  it("code: tRPC-koder och felnamn, men ingen fri text", () => {
    expect(ok({ code: "TypeError" })).toBe(true);
    expect(ok({ code: "INTERNAL_SERVER_ERROR" })).toBe(true);
    for (const code of ["19800101-1234", "anna@byra.se", "Type Error", "Error:x", "_x", "A".repeat(65)]) {
      expect(ok({ code }), code).toBe(false);
    }
  });

  it("location: frågesträng och fragment skärs bort före kontrollen", () => {
    expect(errorReportEntrySchema.parse({ ...base, location: "/matters/abc?q=Andersson#x" }).location).toBe("/matters/abc");
    expect(errorReportEntrySchema.parse({ ...base, location: "document.list#rad" }).location).toBe("document.list");
    expect(ok({ location: "?bara=fråga" })).toBe(false);
    expect(ok({ location: "/a b" })).toBe(false);
    expect(ok({ location: "/a@b.se" })).toBe(false);
    expect(ok({ location: "https://x.se/a" })).toBe(false);
    expect(ok({ location: `/${"a".repeat(200)}` })).toBe(false);
  });

  it("requestId: bara våra id:n", () => {
    expect(ok({ requestId: newRequestId() })).toBe(true);
    expect(ok({ requestId: "19800101-1234" })).toBe(false);
    expect(ok({ requestId: "abc" })).toBe(false);
  });

  it("at är ISO-tid; message högst 2000 tecken", () => {
    expect(ok({ at: "i går" })).toBe(false);
    expect(ok({ message: "x".repeat(MAX_ERROR_REPORT_MESSAGE) })).toBe(true);
    expect(ok({ message: "x".repeat(MAX_ERROR_REPORT_MESSAGE + 1) })).toBe(false);
  });
});

describe("errorReportSchema", () => {
  it("1–20 poster", () => {
    expect(errorReportSchema.safeParse({ entries: [] }).success).toBe(false);
    expect(errorReportSchema.safeParse({ entries: Array(MAX_ERROR_REPORT_ENTRIES).fill(base) }).success).toBe(true);
    expect(errorReportSchema.safeParse({ entries: Array(MAX_ERROR_REPORT_ENTRIES + 1).fill(base) }).success).toBe(false);
  });
});

describe("withoutQuery", () => {
  it("skär från första ? eller #, också över radbrytning", () => {
    expect(withoutQuery("/a?b#c")).toBe("/a");
    expect(withoutQuery("/a#b?c")).toBe("/a");
    expect(withoutQuery("/a?x\ny")).toBe("/a");
    expect(withoutQuery("/a")).toBe("/a");
  });
});

/* ── Klientens buffert (#2342) ── */

const NOW = new Date("2026-11-30T10:00:00.000Z");
const CTX = { source: "web" as const, level: "error" as const, event: "sync.failed" };

/** En lagring i minnet, som `localStorage` men utan webbläsare. */
function memoryStorage(initial: unknown = []): ErrorReportStorage & { data: unknown } {
  const store = { data: initial, read: () => store.data, write: (entries: ErrorReportEntry[]) => { store.data = entries; } };
  return store;
}

const entryNo = (n: number): ErrorReportEntry => ({ ...CTX, message: `fel ${n}`, at: NOW.toISOString() });

describe("errorCodeOf", () => {
  it("tRPC-felets data.code går före felets namn", () => {
    expect(errorCodeOf(Object.assign(new Error("x"), { name: "TRPCClientError", data: { code: "UNAUTHORIZED" } }))).toBe("UNAUTHORIZED");
    expect(errorCodeOf(new TypeError("x"))).toBe("TypeError");
  });

  it("en kod som inte passar mönstret utelämnas", () => {
    expect(errorCodeOf(Object.assign(new Error("x"), { name: "anna@byra.se" }))).toBeUndefined();
    expect(errorCodeOf("bara text")).toBeUndefined();
    expect(errorCodeOf(null)).toBeUndefined();
  });
});

describe("errorReportEntry", () => {
  it("koden, texten och tiden; ingen stack", () => {
    const err = new TypeError("x is not a function");
    const entry = errorReportEntry(err, { ...CTX, location: "/matters/abc?q=Andersson" }, NOW);
    expect(entry).toEqual({ ...CTX, code: "TypeError", location: "/matters/abc", at: NOW.toISOString(), message: "x is not a function" });
    expect(JSON.stringify(entry)).not.toContain("at ");
    expect(errorReportEntrySchema.safeParse(entry).success).toBe(true);
  });

  it("utan giltig kod eller plats utelämnas fälten; långa texter kortas", () => {
    const entry = errorReportEntry("x".repeat(MAX_ERROR_REPORT_MESSAGE + 10), { ...CTX, location: "/a%C3%A5" });
    expect(entry).not.toHaveProperty("code");
    expect(entry).not.toHaveProperty("location");
    expect(entry.message).toHaveLength(MAX_ERROR_REPORT_MESSAGE);
    expect(errorReportEntry(new Error("x"), CTX, NOW)).not.toHaveProperty("location");
  });
});

describe("parseErrorReportBuffer (#2343)", () => {
  it("en lista ges som den är; posterna prövas först när bufferten läses", () => {
    expect(parseErrorReportBuffer('[{"event":"x"},42]')).toEqual([{ event: "x" }, 42]);
  });

  it("trasig text eller något annat än en lista ger []", () => {
    expect(parseErrorReportBuffer("{inte json")).toEqual([]);
    expect(parseErrorReportBuffer('{"a":1}')).toEqual([]);
  });
});

describe("bufferErrorReport", () => {
  it("lägger till sist och tappar de äldsta vid 50", () => {
    const storage = memoryStorage();
    for (let n = 0; n < MAX_BUFFERED_ERROR_REPORTS + 3; n++) bufferErrorReport(storage, entryNo(n));
    const buffered = storage.data as ErrorReportEntry[];
    expect(buffered).toHaveLength(MAX_BUFFERED_ERROR_REPORTS);
    expect(buffered[0]?.message).toBe("fel 3");
  });

  it("en ogiltig post buffras inte, och skräp i lagringen tas bort", () => {
    const storage = memoryStorage([{ source: "server" }, entryNo(1)]);
    bufferErrorReport(storage, { ...CTX, event: "Ogiltig händelse" });
    expect(storage.data).toEqual([{ source: "server" }, entryNo(1)]);
    bufferErrorReport(storage, entryNo(2));
    expect(storage.data).toEqual([entryNo(1), entryNo(2)]);
    const broken = memoryStorage("inte en lista");
    bufferErrorReport(broken, entryNo(1));
    expect(broken.data).toEqual([entryNo(1)]);
  });
});

describe("flushErrorReports", () => {
  it("skickar i omgångar om högst 20 och tömmer bufferten", async () => {
    const storage = memoryStorage(Array.from({ length: 45 }, (_, n) => entryNo(n)));
    const sizes: number[] = [];
    await flushErrorReports(storage, (batch) => { sizes.push(batch.length); return Promise.resolve(); });
    expect(sizes).toEqual([MAX_ERROR_REPORT_ENTRIES, MAX_ERROR_REPORT_ENTRIES, 5]);
    expect(storage.data).toEqual([]);
  });

  it("en post som slutat passera tas bort och skickas aldrig", async () => {
    const storage = memoryStorage([{ ...entryNo(1), source: "server" }, entryNo(2)]);
    const sent: ErrorReportEntry[][] = [];
    await flushErrorReports(storage, (batch) => { sent.push(batch); return Promise.resolve(); });
    expect(sent).toEqual([[entryNo(2)]]);
    expect(storage.data).toEqual([]);
  });

  it("ett sändningsfel behåller posterna, kastar inte och skickar inget mer", async () => {
    const storage = memoryStorage(Array.from({ length: 25 }, (_, n) => entryNo(n)));
    let calls = 0;
    await expect(flushErrorReports(storage, () => { calls++; return Promise.reject(new Error("offline")); })).resolves.toBeUndefined();
    expect(calls).toBe(1);
    expect(storage.data).toHaveLength(25);
  });

  it("en post som buffras under sändningen ligger kvar till nästa gång", async () => {
    const storage = memoryStorage([entryNo(1)]);
    await flushErrorReports(storage, () => { bufferErrorReport(storage, entryNo(2)); return Promise.resolve(); });
    expect(storage.data).toEqual([entryNo(2)]);
  });

  it("tar slut också när lagringen inte går att skriva", async () => {
    const stuck: ErrorReportStorage = { read: () => [entryNo(1)], write: () => {} };
    let calls = 0;
    await flushErrorReports(stuck, () => { calls++; return Promise.resolve(); });
    expect(calls).toBe(1);
  });

  it("tom buffert: inget skickas", async () => {
    let calls = 0;
    await flushErrorReports(memoryStorage(), () => { calls++; return Promise.resolve(); });
    expect(calls).toBe(0);
  });
});

describe("stringStoreErrorBuffer", () => {
  const entry: ErrorReportEntry = { source: "web", level: "error", event: "sync.failed" };

  /** En lagring i minnet, som kan fås att kasta vid läsning eller skrivning. */
  function fakeStore(): StringStore & { data: Map<string, string>; failRead: boolean; failWrite: boolean } {
    const store = {
      data: new Map<string, string>(), failRead: false, failWrite: false,
      getItem: (key: string): string | null => {
        if (store.failRead) throw new Error("SecurityError");
        return store.data.get(key) ?? null;
      },
      setItem: (key: string, value: string): void => {
        if (store.failWrite) throw new Error("QuotaExceededError");
        store.data.set(key, value);
      },
    };
    return store;
  }

  it("läser och skriver under sin nyckel; tom eller trasig text ger []", () => {
    const store = fakeStore();
    const buffer = stringStoreErrorBuffer("k", () => store);
    expect(buffer.read()).toEqual([]);
    buffer.write([entry]);
    expect(store.data.get("k")).toBe(JSON.stringify([entry]));
    expect(buffer.read()).toEqual([entry]);
    store.data.set("k", "{trasig");
    expect(buffer.read()).toEqual([]);
  });

  it("håller posterna i minnet när skrivningen kastar, och lämnar minnet när den går igen", () => {
    const store = fakeStore();
    const buffer = stringStoreErrorBuffer("k", () => store);
    store.failWrite = true;
    buffer.write([entry]);
    expect(buffer.read()).toEqual([entry]);
    store.failWrite = false;
    buffer.write([]);
    store.data.set("k", JSON.stringify([entry, entry]));
    expect(buffer.read()).toEqual([entry, entry]);
  });

  it("en läsning som kastar ger minnet", () => {
    const store = fakeStore();
    const buffer = stringStoreErrorBuffer("k", () => store);
    buffer.write([entry]);
    store.failRead = true;
    expect(buffer.read()).toEqual([entry]);
  });
});
