/**
 * Databas-sinken (#2340, ADR 0043), PG-fri mot en fejkad port.
 *
 * Det som skyddas: bara `warn`/`error` sparas; posterna skrivs i batch utanför
 * anropet; vid 500 tappas de äldsta och antalet går till reserven; ett skrivfel
 * kastar aldrig och går bara till reserven; poster utan byrå får serverns; och
 * `flush()` väntar högst sin tidsgräns.
 */
import { afterEach, describe, expect, it } from "vitest-compat";
import { z } from "zod";
import { attachErrorLogSink, createErrorLogSink, ERROR_LOG_BUFFER_MAX } from "@/lib/server/observability/error-log-sink";
import type { ErrorLogEntry } from "@/lib/server/observability/error-log-store";
import { arraySink, createLogger, nullSink, setLogSink, type LogRecord } from "@/lib/shared/observability/logger";
import { parseJsonWith } from "@/lib/shared/parse-json";
import { uuidv7 } from "@/lib/shared/uuid";

const ORG = uuidv7();
const record = (extra: Partial<LogRecord> = {}): LogRecord => ({ ts: "2026-11-29T08:00:00.000Z", level: "error", event: "trpc.call", ...extra });

/** Fejkad port + manuell schemaläggning, så att testet styr när skrivningen sker. */
function setup(write: (batch: readonly ErrorLogEntry[]) => Promise<void> = () => Promise.resolve(), maxBuffer?: number) {
  const batches: ErrorLogEntry[][] = [];
  const fallback: LogRecord[] = [];
  const pending: Array<() => void> = [];
  const errorLog = createErrorLogSink({
    store: { writeBatch: (b) => { batches.push([...b]); return write(b); } },
    organizationId: ORG,
    fallback: arraySink(fallback),
    defer: (run) => { pending.push(run); },
    ...(maxBuffer === undefined ? {} : { maxBuffer }),
  });
  const runPending = (): void => { for (const run of pending.splice(0)) run(); };
  return { errorLog, batches, fallback, pending, runPending };
}

describe("createErrorLogSink (#2340)", () => {
  it("sparar warn och error men inte info och debug", async () => {
    const { errorLog, batches } = setup();
    for (const level of ["debug", "info", "warn", "error"] as const) errorLog.sink(record({ level }));
    await errorLog.flush(100);
    expect(batches.flat().map((e) => e.level)).toEqual(["warn", "error"]);
  });

  it("skriver i batch utanför anropet: en schemalagd skrivning för flera poster", async () => {
    const { errorLog, batches, pending, runPending } = setup();
    errorLog.sink(record());
    errorLog.sink(record({ level: "warn" }));
    expect(batches).toHaveLength(0);
    expect(pending).toHaveLength(1);
    runPending();
    await errorLog.flush(100);
    expect(batches.map((b) => b.length)).toEqual([2]);
  });

  it("posten får de fasta fälten; location är path eller kö; message maskeras; durationMs avrundas", async () => {
    const { errorLog, batches } = setup();
    const user = uuidv7();
    const other = uuidv7();
    errorLog.sink(record({
      orgId: other, userId: user, path: "invoice.list", code: "INTERNAL", message: "Anna anna@byra.se", requestId: "R1",
      outcome: "error", durationMs: 12.6, count: 1, total: 2, ids: ["a"],
    }));
    errorLog.sink(record({ queue: "content-integrity", attempt: 3, userId: "inte-ett-uuid", orgId: "org-1" }));
    await errorLog.flush(100);
    expect(batches[0]?.[0]).toEqual({
      organizationId: other, ts: new Date("2026-11-29T08:00:00.000Z"), level: "error", event: "trpc.call", source: "server",
      location: "invoice.list", code: "INTERNAL", message: "Anna [e-post maskerat]", requestId: "R1", userId: user,
      outcome: "error", durationMs: 13, attempt: undefined, count: 1, total: 2, ids: ["a"],
    });
    expect(batches[0]?.[1]).toMatchObject({ organizationId: ORG, location: "content-integrity", attempt: 3, userId: undefined });
  });

  it("vid fullt tak tappas de äldsta, och antalet skrivs till reserven", async () => {
    const { errorLog, batches, fallback } = setup(undefined, 2);
    for (const code of ["1", "2", "3", "4"]) errorLog.sink(record({ code }));
    await errorLog.flush(100);
    expect(batches[0]?.map((e) => e.code)).toEqual(["3", "4"]);
    expect(fallback).toEqual([expect.objectContaining({ level: "warn", event: "error_log.dropped", count: 2 })]);
  });

  it("bufferttaket är 500 som standard", async () => {
    expect(ERROR_LOG_BUFFER_MAX).toBe(500);
    const { errorLog, batches, fallback } = setup();
    for (let i = 0; i < 501; i++) errorLog.sink(record());
    await errorLog.flush(100);
    expect(batches[0]).toHaveLength(500);
    expect(fallback[0]).toMatchObject({ event: "error_log.dropped", count: 1 });
  });

  it("ett skrivfel kastar inte och går bara till reserven, aldrig genom loggern", async () => {
    const viaLogger: LogRecord[] = [];
    const previous = setLogSink(arraySink(viaLogger));
    try {
      const { errorLog, fallback } = setup(() => Promise.reject(new Error("db nere")));
      expect(() => errorLog.sink(record())).not.toThrow();
      await errorLog.flush(100);
      expect(fallback).toEqual([expect.objectContaining({ level: "error", event: "error_log.write_failed", message: "db nere", count: 1 })]);
      expect(viaLogger).toEqual([]);
    } finally {
      setLogSink(previous);
    }
  });

  it("en port som kastar direkt fäller inte heller anroparen", async () => {
    const { errorLog, fallback } = setup(() => { throw new Error("synkront"); });
    errorLog.sink(record());
    await errorLog.flush(100);
    expect(fallback[0]).toMatchObject({ event: "error_log.write_failed", message: "synkront" });
  });

  it("flush() väntar högst sin tidsgräns på en skrivning som hänger", async () => {
    const { errorLog } = setup(() => new Promise<void>(() => {}));
    errorLog.sink(record());
    const started = Date.now();
    await errorLog.flush(30);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("flush() utan buffrade poster skriver inget", async () => {
    const { errorLog, batches, fallback } = setup();
    await errorLog.flush(10);
    expect([batches, fallback]).toEqual([[], []]);
  });

  it("standardvärdena: jsonSink som reserv och en timer som skriver efter en stund", async () => {
    const batches: ErrorLogEntry[][] = [];
    const errorLog = createErrorLogSink({ store: { writeBatch: (b) => { batches.push([...b]); return Promise.resolve(); } }, organizationId: ORG });
    errorLog.sink(record());
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(batches).toHaveLength(1);
  });
});

describe("attachErrorLogSink (#2340)", () => {
  afterEach(() => { setLogSink(nullSink); });

  it("loggern skriver till containerloggen och felloggen", async () => {
    const batches: ErrorLogEntry[][] = [];
    const lines: string[] = [];
    const original = console.error;
    console.error = (line: string) => { lines.push(line); };
    try {
      const errorLog = attachErrorLogSink({
        store: { writeBatch: (b) => { batches.push([...b]); return Promise.resolve(); } }, organizationId: ORG, defer: () => {},
      });
      createLogger().info("trpc.call");
      createLogger().error("job.failed");
      await errorLog.flush(100);
    } finally {
      console.error = original;
    }
    expect(lines.map((l) => parseJsonWith(z.object({ event: z.string() }), l).event)).toEqual(["trpc.call", "job.failed"]);
    expect(batches.flat().map((e) => e.event)).toEqual(["job.failed"]);
  });
});
