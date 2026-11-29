/**
 * Worker-registreringen (#1900), PG-fritt: `registerWorkers` mot en fejkad
 * pg-boss. Varje kö i `JOB_QUEUES` med handler får en worker, och bara de
 * (de gamla köerna utan `-v2` är borttagna, #2191).
 */

import type { Job } from "pg-boss";
import { describe, expect, it } from "vitest-compat";
import { JOB_QUEUES } from "@/lib/server/jobs/job-queue";
import { type JobHandlers, type WorkBoss, registerWorkers } from "@/lib/server/jobs/job-worker-runtime";

/** Fejkad pg-boss som sparar workern per könamn. */
function fakeBoss() {
  const workers = new Map<string, (jobs: Job[]) => Promise<void>>();
  const boss: WorkBoss = {
    work: (name, handler) => {
      workers.set(name, handler);
      return Promise.resolve(`w-${name}`);
    },
  };
  return { boss, workers };
}

const job = (name: string, data: object): Job => ({
  id: `j-${name}`, name, data, expireInSeconds: 900, heartbeatSeconds: null, retryCount: 0, signal: new AbortController().signal,
});

describe("registerWorkers", () => {
  it("e-posthandlern ger bara en worker, för e-postkön; varje jobb i batchen körs", async () => {
    const ran: Array<[string, unknown]> = [];
    const handlers: JobHandlers = {
      [JOB_QUEUES.emailDispatch]: (j) => { ran.push(["email", j.data]); return Promise.resolve(); },
    };
    const { boss, workers } = fakeBoss();
    await registerWorkers(boss, handlers);
    expect([...workers.keys()]).toEqual([JOB_QUEUES.emailDispatch]);
    const q = JOB_QUEUES.emailDispatch;
    await workers.get(q)?.([job(q, { to: "a" }), job(q, { to: "b" })]);
    await workers.get(q)?.([job(q, { to: "c" })]);
    expect(ran).toEqual([["email", { to: "a" }], ["email", { to: "b" }], ["email", { to: "c" }]]);
  });

  it("en kö utan handler får ingen worker", async () => {
    const { boss, workers } = fakeBoss();
    await registerWorkers(boss, { [JOB_QUEUES.indexDocument]: () => Promise.resolve() });
    expect([...workers.keys()]).toEqual([JOB_QUEUES.indexDocument]);
  });

  it("alla handlers → exakt en worker per kö i JOB_QUEUES, ingen för de gamla namnen", async () => {
    const noop = (): Promise<void> => Promise.resolve();
    const all: JobHandlers = Object.fromEntries(Object.values(JOB_QUEUES).map((n) => [n, noop]));
    const { boss, workers } = fakeBoss();
    await registerWorkers(boss, all);
    expect([...workers.keys()].sort()).toEqual([...Object.values(JOB_QUEUES)].sort());
    for (const old of ["email-dispatch", "classify-document"]) expect(workers.has(old)).toBe(false);
  });
});
