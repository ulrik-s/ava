/**
 * Knuffen och tillstånd som väntar på en annan sak (`waits`, #2288): en
 * dubblett väntar på sitt original, och klockan ska inte starta loop 2 för
 * den varannan timme. Andra tillstånd knuffas som förut.
 */
import { describe, expect, it } from "vitest-compat";
import { gitHub, type GhRunner } from "../../tooling/scripts/flow/github";
import { loadFlow } from "../../tooling/scripts/flow/load";
import type { Machine } from "../../tooling/scripts/flow/schema";
import { dueNudges, nudgeLabels, type WatchItem } from "../../tooling/scripts/flow/watchdog";
import { watchItems } from "../../tooling/scripts/flow-watchdog";

const flow = loadFlow();
const intake = flow.machines.intake;
if (!intake) throw new Error("saknar intake");
const intakeMachine: Machine = intake;

const HOUR = 3_600_000;
const now = new Date("2026-11-20T12:00:00Z").getTime();
const item = (label: string, hoursAgo: number): WatchItem =>
  ({ number: 7, labels: [label], hasOpenPr: false, labeledAt: { [label]: new Date(now - hoursAgo * HOUR - 60_000).toISOString() } });

/** Intagsmaskinen med `waits` satt till `waits` på tillståndet `state`. */
function withWaits(state: string, waits: boolean): Machine {
  const m = structuredClone(intakeMachine);
  const s = m.states[state];
  if (!s) throw new Error(`saknar tillståndet ${state}`);
  s.waits = waits;
  return m;
}

describe("knuffen hoppar över tillstånd som väntar (waits)", () => {
  it("intagets knufflista har inte dubblett, men de andra agenttillstånden", () => {
    const labels = nudgeLabels(intakeMachine);
    expect(labels).not.toContain("dubblett");
    expect(labels).toEqual(expect.arrayContaining(["verifierad", "designas"]));
  });

  it("en dubblett knuffas aldrig, hur länge den än står", () => {
    for (const h of [2, 4, 60]) expect(dueNudges(intakeMachine, flow.nudge, [item("dubblett", h)], now)).toEqual([]);
  });

  it("ett vanligt agenttillstånd knuffas som förut efter nudge.after", () => {
    expect(dueNudges(intakeMachine, flow.nudge, [item("verifierad", 2)], now)).toEqual([{ number: 7, label: "verifierad", hours: 2 }]);
  });

  it("samma tillstånd knuffas utan waits och inte med (filtret fäller testet om det tas bort)", () => {
    expect(nudgeLabels(withWaits("verifierad", false))).toContain("verifierad");
    expect(nudgeLabels(withWaits("verifierad", true))).not.toContain("verifierad");
    expect(dueNudges(withWaits("verifierad", false), flow.nudge, [item("verifierad", 2)], now)).toHaveLength(1);
    expect(dueNudges(withWaits("verifierad", true), flow.nudge, [item("verifierad", 2)], now)).toEqual([]);
    expect(dueNudges(withWaits("dubblett", false), flow.nudge, [item("dubblett", 2)], now)).toHaveLength(1);
  });
});

describe("klockans lista", () => {
  /** Ett låtsas-`gh`: öppna intagsissues och tomma händelser. */
  const run: GhRunner = (args) => {
    const line = args.join(" ");
    if (line.includes("issues?state=open")) {
      return JSON.stringify([[
        { id: 1, number: 1, title: "t", body: "", labels: [{ name: "dubblett" }] },
        { id: 2, number: 2, title: "t", body: "", labels: [{ name: "verifierad" }] },
      ]]);
    }
    return JSON.stringify([[]]);
  };

  it("tar inte med en dubblett (ingen timeout, ingen knuff), men övriga som förut", () => {
    expect(watchItems(intakeMachine, gitHub("ulrik-s/ava-feedback", run)).map((i) => i.number)).toEqual([2]);
  });
});
