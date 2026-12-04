/**
 * Flödets GitHub-adapter: jämförelsen mellan två refs (#2377). Ett compare-schema
 * läser både commit-rubrikerna (`subjectsSince`) och filerna (`filesBetween`).
 */
import { describe, expect, it } from "vitest-compat";
import { gitHub, type GhRunner } from "../../tooling/scripts/flow/github";

/** Ett låtsas-`gh` som alltid svarar med `answer` och minns anropen. */
function compareGh(answer: unknown): { run: GhRunner; calls: string[] } {
  const calls: string[] = [];
  return { run: (args) => { calls.push(args.join(" ")); return JSON.stringify(answer); }, calls };
}

const commits = [{ commit: { message: "feat(x): y\n\nbody" } }, { commit: { message: "fix: z" } }];
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ filename: `f${String(i)}.ts` }));

describe("filesBetween: filerna som skiljer två refs", () => {
  it("vanliga ändrade filer ger listan och complete: true, mot compare/<from>...<to>", () => {
    const gh = compareGh({ commits, files: [{ filename: "a.ts" }, { filename: "b/c.xml" }] });
    expect(gitHub("ulrik-s/ava", gh.run).filesBetween("v1.0.0", "v1.0.1")).toEqual({ files: ["a.ts", "b/c.xml"], complete: true });
    expect(gh.calls).toEqual(["api repos/ulrik-s/ava/compare/v1.0.0...v1.0.1"]);
  });

  it("ett namnbyte ger både det nya och det gamla namnet", () => {
    const gh = compareGh({ commits: [], files: [{ filename: "ny.xml", previous_filename: "gammal.xml" }] });
    expect(gitHub("o/r", gh.run).filesBetween("a", "b")).toEqual({ files: ["ny.xml", "gammal.xml"], complete: true });
  });

  it("300 filer (GitHubs tak) ger complete: false, 299 ger true", () => {
    expect(gitHub("o/r", compareGh({ commits: [], files: many(300) }).run).filesBetween("a", "b").complete).toBe(false);
    expect(gitHub("o/r", compareGh({ commits: [], files: many(299) }).run).filesBetween("a", "b").complete).toBe(true);
  });

  it("ett svar utan files ger tom lista och complete: true", () => {
    expect(gitHub("o/r", compareGh({ commits }).run).filesBetween("a", "b")).toEqual({ files: [], complete: true });
  });
});

describe("subjectsSince: oförändrad med det utökade schemat", () => {
  it("ger första raden i varje commit-meddelande, mot compare/<from>...main", () => {
    const gh = compareGh({ commits, files: [{ filename: "a.ts" }] });
    expect(gitHub("ulrik-s/ava", gh.run).subjectsSince("v0.7.9")).toEqual(["feat(x): y", "fix: z"]);
    expect(gh.calls).toEqual(["api repos/ulrik-s/ava/compare/v0.7.9...main"]);
  });
});
