/**
 * Klientens felrapport (#2341): mönstren stänger fri text i allt utom
 * `message`, `location` kortas före kontrollen, och anropet har 1–20 poster.
 */

import { describe, expect, it } from "vitest-compat";
import {
  errorReportEntrySchema, errorReportSchema, MAX_ERROR_REPORT_ENTRIES, MAX_ERROR_REPORT_MESSAGE, withoutQuery,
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
