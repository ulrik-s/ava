// Commitlint-konfiguration — enforcar Conventional Commits.
// Körs lokalt av .husky/commit-msg och i CI (PR-titel) via `bun run commitlint`.

/**
 * Dependabots egna commits ("ci: Bump …", "chore(deps): Bump …"). Dependabot
 * skriver alltid "Bump" med versal och går inte att ställa om, så de föll på
 * subject-case och fastnade hos Ulrik (#2401, #2339, #1491, #1446, #1271).
 */
export const isDependabotBump = (message) => /^(ci|chore\(deps(-dev)?\)): Bump \S/.test(message);

const config = {
  extends: ['@commitlint/config-conventional'],
  ignores: [isDependabotBump],
};

export default config;
