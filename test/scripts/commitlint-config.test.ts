/**
 * Commitlint släpper igenom Dependabots egna commits ("Bump" med versal), men
 * bara dem: allt annat följer Conventional Commits som förut (#2401).
 */
import { describe, expect, it } from "vitest-compat";
import config, { isDependabotBump } from "../../tooling/config/commitlint.config.mjs";

describe("commitlint och Dependabot", () => {
  it("Dependabots commits för actions och npm ignoreras", () => {
    expect(isDependabotBump("ci: Bump the actions-all group across 1 directory with 3 updates")).toBe(true);
    expect(isDependabotBump("chore(deps): Bump hono from 4.1.0 to 4.2.0")).toBe(true);
    expect(isDependabotBump("chore(deps-dev): Bump vitest from 3.0.0 to 3.1.0")).toBe(true);
    expect(config.ignores).toContain(isDependabotBump);
  });

  it("annat med versal eller annan typ ignoreras inte", () => {
    expect(isDependabotBump("feat: Bump något")).toBe(false);
    expect(isDependabotBump("ci: Lägg till ett jobb")).toBe(false);
    expect(isDependabotBump("chore(build): Bump x")).toBe(false);
    expect(isDependabotBump("ci: Bump")).toBe(false);
  });
});
