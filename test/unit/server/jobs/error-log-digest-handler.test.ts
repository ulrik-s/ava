/**
 * Nattens AI-text om gårdagens fel (#2341): bara grupperade fält i prompten,
 * inget AI-anrop utan grupper, ingen rad när AI:n inte svarar, och jobbet
 * kastar aldrig för ett uteblivet svar.
 */
import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { createErrorLogDigestHandler, digestPrompt } from "@/lib/server/jobs/handlers/error-log-digest-handler";
import type { ErrorLogGroup } from "@/lib/server/observability/error-log-store";
import { arraySink, setLogSink, type LogRecord, type LogSink } from "@/lib/shared/observability/logger";

const job: Job = {
  id: "j1", name: "error-log-digest", data: {}, expireInSeconds: 60, heartbeatSeconds: null,
  retryCount: 0, signal: new AbortController().signal,
};

const GROUPS: ErrorLogGroup[] = [
  { event: "sync.failed", code: "INTERNAL_SERVER_ERROR", level: "error", source: "web", count: 4 },
  { event: "render.error", code: null, level: "warn", source: "helper", count: 1 },
];

function store(groups: ErrorLogGroup[]) {
  return {
    groupByDay: vi.fn(() => Promise.resolve(groups)),
    saveDigest: vi.fn((_d: { organizationId: string; day: string; text: string }) => Promise.resolve()),
  };
}

const now = (): Date => new Date("2026-11-30T00:00:00Z"); // 01:00 svensk tid

describe("createErrorLogDigestHandler (#2341)", () => {
  let records: LogRecord[] = [];
  let previous: LogSink;
  beforeEach(() => { records = []; previous = setLogSink(arraySink(records)); });
  afterEach(() => { setLogSink(previous); });

  it("frågar AI:n om gårdagens grupper och sparar svaret", async () => {
    const s = store(GROUPS);
    const chat = vi.fn(() => Promise.resolve("  Synken föll fyra gånger.  "));
    await createErrorLogDigestHandler({ store: s, chat, organizationId: "org-1", now })(job);
    expect(s.groupByDay).toHaveBeenCalledWith({
      organizationId: "org-1", from: new Date("2026-11-28T23:00:00Z"), to: new Date("2026-11-29T23:00:00Z"),
    });
    expect(s.saveDigest).toHaveBeenCalledWith({ organizationId: "org-1", day: "2026-11-29", text: "Synken föll fyra gånger." });
    expect(records).toEqual([expect.objectContaining({ level: "info", event: "error_log.digest", count: 2 })]);
  });

  it("prompten har bara de grupperade fälten, aldrig meddelandetext", async () => {
    const chat = vi.fn((_system: string, _user: string) => Promise.resolve("ok"));
    await createErrorLogDigestHandler({ store: store(GROUPS), chat, organizationId: "org-1", now })(job);
    const user = chat.mock.calls[0]?.[1];
    expect(user).toBe(digestPrompt("2026-11-29", GROUPS));
    expect(user).toBe(
      "Felloggen för 2026-11-29, grupperad (händelse | kod | nivå | källa | antal):\n" +
      "sync.failed | INTERNAL_SERVER_ERROR | error | web | 4\nrender.error | - | warn | helper | 1",
    );
  });

  it("inga grupper: inget AI-anrop och ingen rad", async () => {
    const s = store([]);
    const chat = vi.fn(() => Promise.resolve("x"));
    await createErrorLogDigestHandler({ store: s, chat, organizationId: "org-1", now })(job);
    expect(chat).not.toHaveBeenCalled();
    expect(s.saveDigest).not.toHaveBeenCalled();
  });

  it("AI:n svarar inte (null eller tomt): ingen rad, och jobbet kastar inte", async () => {
    for (const answer of [null, "   "]) {
      const s = store(GROUPS);
      await createErrorLogDigestHandler({ store: s, chat: () => Promise.resolve(answer), organizationId: "org-1", now })(job);
      expect(s.saveDigest).not.toHaveBeenCalled();
    }
    expect(records.map((r) => r.event)).toEqual(["error_log.digest_no_answer", "error_log.digest_no_answer"]);
  });

  it("standardklockan är nu", async () => {
    const s = store([]);
    await createErrorLogDigestHandler({ store: s, chat: () => Promise.resolve(null), organizationId: "org-1" })(job);
    expect(s.groupByDay).toHaveBeenCalledTimes(1);
  });
});
