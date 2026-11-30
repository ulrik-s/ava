/**
 * Stegen när en ny arbetspost sparas med resförslaget (#2295): arbetsposten,
 * tidsspillan och utläggen, alla i arbetspostens ärende och med stabila nycklar.
 * Själva sparandet (ordning, fel, inga dubbletter) testas i formulären:
 * `time-section-travel.test.tsx` och `page-travel.test.tsx`.
 */
import { describe, expect, it } from "vitest-compat";
import { createSteps } from "@/components/time/use-create-time-entry";
import { asId } from "@/lib/shared/schemas/ids";

const ENTRY = { matterId: asId<"MatterId">("m1"), date: "2026-11-30", minutes: 30, description: "Förhandling", billable: true };

describe("createSteps", () => {
  it("utan resförslag: bara arbetsposten", () => {
    expect(createSteps({ entry: ENTRY, travel: { spill: null, expenses: [] } })).toEqual([
      { key: "entry", path: "timeEntry.create", input: ENTRY },
    ]);
  });

  it("arbetsposten, tidsspillan och utläggen i ordning, i arbetspostens ärende", () => {
    const spill = { date: "2026-11-30", minutes: 60, description: "Spilltid", kind: "TIDSSPILLAN" as const, billable: true as const };
    const cost = {
      date: "2026-11-30", amount: 4000, description: "Parkeringsavgift", billable: true as const,
      vatRate: 2500 as const, vatIncluded: false as const, passThrough: false as const,
    };
    const steps = createSteps({ entry: ENTRY, travel: { spill, expenses: [{ key: "cost", input: cost }] } });
    expect(steps.map((s) => [s.key, s.path])).toEqual([
      ["entry", "timeEntry.create"], ["spill", "timeEntry.create"], ["cost", "expense.create"],
    ]);
    expect(steps[1]?.input).toEqual({ ...spill, matterId: "m1" });
    expect(steps[2]?.input).toEqual({ ...cost, matterId: "m1" });
  });
});
