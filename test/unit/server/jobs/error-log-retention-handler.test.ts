/**
 * Felloggens rensning som schemalagt jobb (#2340): handlern raderar poster
 * äldre än 30 dagar, loggar antalet, och ett fel kastas vidare så att pg-boss
 * försöker igen.
 */
import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { createErrorLogRetentionHandler, ERROR_LOG_RETENTION_DAYS } from "@/lib/server/jobs/handlers/error-log-retention-handler";
import { arraySink, setLogSink, type LogRecord, type LogSink } from "@/lib/shared/observability/logger";

const job: Job = {
  id: "j1", name: "error-log-retention", data: {}, expireInSeconds: 60, heartbeatSeconds: null,
  retryCount: 0, signal: new AbortController().signal,
};

describe("createErrorLogRetentionHandler (#2340)", () => {
  let records: LogRecord[] = [];
  let previous: LogSink;
  beforeEach(() => { records = []; previous = setLogSink(arraySink(records)); });
  afterEach(() => { setLogSink(previous); });

  it("raderar poster äldre än 30 dagar och loggar antalet", async () => {
    const deleteOlderThan = vi.fn(() => Promise.resolve(7));
    await createErrorLogRetentionHandler({ store: { deleteOlderThan }, now: () => new Date("2026-11-30T01:30:00Z") })(job);
    expect(ERROR_LOG_RETENTION_DAYS).toBe(30);
    expect(deleteOlderThan).toHaveBeenCalledWith(new Date("2026-10-31T01:30:00Z"));
    expect(records).toEqual([expect.objectContaining({ level: "info", event: "error_log.retention", count: 7 })]);
  });

  it("standardklockan är nu", async () => {
    let cutoff = new Date(0);
    const before = Date.now();
    await createErrorLogRetentionHandler({ store: { deleteOlderThan: (c) => { cutoff = c; return Promise.resolve(0); } } })(job);
    expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(30 * 24 * 3600_000 - 1000);
    expect(before - cutoff.getTime()).toBeLessThanOrEqual(30 * 24 * 3600_000 + 1000);
  });

  it("ett fel i raderingen kastas vidare, så att kön försöker igen", async () => {
    const handler = createErrorLogRetentionHandler({ store: { deleteOlderThan: () => Promise.reject(new Error("db nere")) } });
    await expect(handler(job)).rejects.toThrow("db nere");
  });
});
