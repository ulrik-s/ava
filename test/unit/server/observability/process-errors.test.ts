/**
 * Processfelen (#2340, ADR 0043): lyssnaren loggar felet, väntar på felloggens
 * `flush()` och avslutar sedan processen med 1.
 */
import { describe, expect, it, vi } from "vitest-compat";
import { installProcessErrorHandlers, PROCESS_FLUSH_TIMEOUT_MS } from "@/lib/server/observability/process-errors";

function setup(flush: (ms: number) => Promise<void> = () => Promise.resolve()) {
  const listeners = new Map<string, (err: unknown) => void>();
  const order: string[] = [];
  const deps = {
    on: (event: "uncaughtException" | "unhandledRejection", listener: (err: unknown) => void) => { listeners.set(event, listener); },
    log: { error: vi.fn((event: string) => { order.push(`log:${event}`); }) },
    flush: vi.fn(async (ms: number) => { order.push(`flush:${ms}`); await flush(ms); }),
    exit: vi.fn((code: number) => { order.push(`exit:${code}`); }),
  };
  installProcessErrorHandlers(deps);
  return { listeners, order, deps };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("installProcessErrorHandlers (#2340)", () => {
  it("ett ohanterat undantag loggas, felloggen skrivs (högst 2 s) och processen avslutas med 1", async () => {
    const { listeners, order, deps } = setup();
    listeners.get("uncaughtException")?.(new Error("kraschade för anna@byra.se"));
    await settle();
    expect(order).toEqual(["log:process.uncaught", `flush:${PROCESS_FLUSH_TIMEOUT_MS}`, "exit:1"]);
    expect(PROCESS_FLUSH_TIMEOUT_MS).toBe(2000);
    expect(deps.log.error).toHaveBeenCalledWith("process.uncaught", { message: "kraschade för [e-post maskerat]" });
  });

  it("ett ohanterat avvisat löfte loggas som process.unhandled_rejection", async () => {
    const { listeners, order } = setup();
    listeners.get("unhandledRejection")?.("avvisat");
    await settle();
    expect(order).toEqual(["log:process.unhandled_rejection", `flush:${PROCESS_FLUSH_TIMEOUT_MS}`, "exit:1"]);
  });

  it("processen avslutas också om flush() fallerar", async () => {
    const { listeners, deps } = setup(() => Promise.reject(new Error("db")));
    listeners.get("uncaughtException")?.(new Error("x"));
    await settle();
    expect(deps.exit).toHaveBeenCalledWith(1);
  });
});
