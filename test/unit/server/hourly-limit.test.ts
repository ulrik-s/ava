/**
 * Taket per nyckel och timme (#2341), delat av feedbacken och felrapporterna.
 */

import { describe, expect, it } from "vitest-compat";
import { createHourlyLimit } from "@/lib/server/hourly-limit";

const HOUR = 3_600_000;

describe("createHourlyLimit", () => {
  it("släpper igenom max per nyckel och timme, sedan nej", () => {
    const limit = createHourlyLimit();
    expect([1, 2, 3].map((t) => limit.take("a", 2, t))).toEqual([true, true, false]);
    expect(limit.take("b", 2, 4)).toBe(true);
  });

  it("räknar en rullande timme: ett tillfälle äldre än en timme räknas inte", () => {
    const limit = createHourlyLimit();
    limit.take("a", 1, 0);
    expect(limit.take("a", 1, HOUR - 1)).toBe(false);
    expect(limit.take("a", 1, HOUR)).toBe(true);
  });

  it("ett nej räknas inte som ett tillfälle", () => {
    const limit = createHourlyLimit();
    limit.take("a", 1, 0);
    for (let t = 1; t < 10; t++) limit.take("a", 1, t);
    expect(limit.take("a", 1, HOUR)).toBe(true);
  });

  it("reset nollställer alla nycklar; två tak delar inget", () => {
    const one = createHourlyLimit();
    const two = createHourlyLimit();
    one.take("a", 1, 0);
    expect(two.take("a", 1, 0)).toBe(true);
    one.reset();
    expect(one.take("a", 1, 0)).toBe(true);
  });
});
