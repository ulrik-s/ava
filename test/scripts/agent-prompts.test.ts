/**
 * Grinden för agentkedjans texter (#1998): prompterna (`tooling/agents/*.md`),
 * `AGENTS.md` och `docs/feedback-pipeline.md` skriver tider, etikettnamn och
 * skyddade sökvägar för hand. Testet prövar dem mot källorna, `flow.yaml`
 * (tider, tillstånd och flaggor) och `PROTECTED_PATHS` i Agentvakten, så att
 * texterna inte glider isär från flödet utan att något fäller.
 *
 * Undantagslistorna är avsiktlig friktion: ett nytt ord i backticks som inte
 * är en etikett, eller en tid som inte är flödets, läggs på listan här.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest-compat";
import { PROTECTED_PATHS } from "../../tooling/scripts/agent-guard";
import { AUTO_APPROVE_MS } from "../../tooling/scripts/flow/board";
import { loadFlow, stateLabels } from "../../tooling/scripts/flow/load";
import type { Flow, Machine } from "../../tooling/scripts/flow/schema";
import { parseDuration } from "../../tooling/scripts/flow/watchdog";

interface TextFile {
  path: string;
  text: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const UNIT_MS: Readonly<Record<string, number>> = { dagar: DAY, dygn: DAY, timmar: HOUR, timme: HOUR, minuter: MINUTE };
const DURATION = /(\d+) (dagar|dygn|timmar|timme|minuter)/g;

/** Tider i texterna som inte är flödets: fil och den fras som bär tiden. */
const NOT_FLOW_TIMES: readonly { file: string; phrase: string }[] = [
  { file: "tooling/agents/5-arkitektur.md", phrase: "de senaste 7 dagarna" },
  { file: "tooling/agents/5-arkitektur.md", phrase: "nu minus 7 dagar" },
  { file: "tooling/agents/4-implementation.md", phrase: "de senaste 24 timmarna" },
  { file: "tooling/agents/6-pr-vakt.md", phrase: "mer än 30 minuter" },
  { file: "docs/feedback-pipeline.md", phrase: "de senaste 7 dygnen" },
  { file: "docs/feedback-pipeline.md", phrase: "de senaste 90 dygnen" },
  { file: "docs/feedback-pipeline.md", phrase: "i 5 minuter" },
  { file: "docs/feedback-pipeline.md", phrase: "inom 10 minuter" },
];

/** Ord i backticks som ser ut som etiketter men inte är det (hämtade ur filerna). */
const NOT_LABELS: ReadonlySet<string> = new Set([
  // git, GitHub och deras API-värden
  "main", "gh", "sha", "ulrik-s", "ava", "ava-feedback", "ava-agent", "claude", "app", "repo", "project", "release",
  "labeled", "unlabeled", "closed", "completed", "null", "true", "false", "id", "status", "conclusion", "mergeable",
  "check-runs", "queued", "cancelled", "failure", "success", "skipped", "neutral", "behind", "dirty",
  // verktyg, skript och tjänster
  "commitlint", "duplicates", "knip", "file-size", "web", "demo", "self-hosted", "readyz", "avarun",
  // TypeScript och dependency-cruiser
  "any", "as", "unknown", "never", "from", "to", "forbidden",
  // filnamn i pengalogiken (regel 4)
  "vat", "invoice-vat", "expense-vat", "acconto-vat", "coverage-billing", "invoice-calc", "brottmalstaxa", "forordnandetaxa",
  // värden på raderna `Prioritet:` och `Risk:` i arbetsordrarna
  "hög", "medel", "pengar", "inloggning", "migration", "klientdata", "skyddad", "sökväg",
]);

const LABEL_TOKEN = /^[a-zåäö][a-zåäö0-9-]*$/;
const BACKTICKED = /`([^`\n]+)`/g;
const LABEL_ARG = /labels\[\]=([^'"\s&]+)/g;
const PLACEHOLDER = /^[A-Z]+$/;

/**
 * Varje mönster i `PROTECTED_PATHS` (`regex.source`) → fraserna som regel 4
 * använder för det. Ett mönster med flera skript har en fras per skript.
 */
const PROTECTED_PHRASES: ReadonlyMap<string, readonly string[]> = new Map([
  [String.raw`^\.github\/`, [".github/"]],
  [String.raw`^\.claude\/`, [".claude/"]],
  [String.raw`^tooling\/config\/`, ["tooling/config/"]],
  [String.raw`^tooling\/docker\/`, ["tooling/docker/"]],
  [String.raw`^tooling\/systemd\/`, ["tooling/systemd/"]],
  [String.raw`^tooling\/agents\/`, ["tooling/agents/"]],
  [String.raw`^tooling\/scripts\/(deploy|backup|restore|release|agent-guard|arch-metrics|file-size-ratchet)`,
    ["tooling/scripts/deploy*", "backup*", "restore*", "release*", "agent-guard*", "arch-metrics*", "file-size-ratchet*"]],
  [String.raw`^tooling\/scripts\/lib\/`, ["tooling/scripts/lib/"]],
  [String.raw`^tooling\/scripts\/flow`, ["tooling/scripts/flow*"]],
  [String.raw`^src\/lib\/server\/auth\/`, ["src/lib/server/auth/"]],
  [String.raw`^src\/lib\/server\/http\/(forwarded|server-context|node-http|server-first-api)`,
    ["src/lib/server/http/", "forwarded*", "server-context*", "node-http*", "server-first-api*"]],
  [String.raw`^src\/lib\/server\/feedback\/`, ["src/lib/server/feedback/"]],
  [String.raw`^src\/lib\/server\/routers\/feedback\.ts$`, ["src/lib/server/routers/feedback.ts"]],
  [String.raw`^package\.json$`, ["package.json"]],
  [String.raw`^bun\.lock$`, ["bun.lock"]],
  [String.raw`^AGENTS\.md$`, ["AGENTS.md"]],
  [String.raw`^CLAUDE\.md$`, ["CLAUDE.md"]],
  [String.raw`^src\/lib\/shared\/schemas\/`, ["src/lib/shared/schemas/"]],
  [String.raw`^tooling\/db\/migrations\/`, ["tooling/db/migrations/"]],
  [String.raw`^src\/lib\/server\/billing\/`, ["src/lib/server/billing/"]],
  [String.raw`^src\/lib\/shared\/billing\/(billing-[^/]*|kostnadsrakning[^/]*|coverage-billing|invoice-calc)\.ts$`,
    ["src/lib/shared/billing/", "billing-*", "kostnadsrakning*", "coverage-billing", "invoice-calc"]],
  [String.raw`^src\/lib\/server\/routers\/(invoice|billingRun)\.ts$`, ["src/lib/server/routers/", "invoice.ts", "billingRun.ts"]],
  [String.raw`^src\/lib\/server\/routers\/billingRun\/`, ["src/lib/server/routers/", "billingRun/"]],
  [String.raw`^src\/lib\/shared\/billing\/(vat|invoice-vat|expense-vat|acconto-vat)\.ts$`,
    ["src/lib/shared/billing/", "vat", "invoice-vat", "expense-vat", "acconto-vat"]],
  [String.raw`^src\/lib\/shared\/billing\/(brottmalstaxa|forordnandetaxa)\.ts$`,
    ["src/lib/shared/billing/", "brottmalstaxa", "forordnandetaxa"]],
  [String.raw`^src\/lib\/shared\/accounting\/`, ["src/lib/shared/accounting/"]],
]);

const RULES_PATH = "tooling/agents/0-gemensamma-regler.md";

function readText(path: string): TextFile {
  return { path, text: readFileSync(path, "utf8") };
}

/** Texterna grinden läser. */
function promptFiles(): TextFile[] {
  const prompts = readdirSync("tooling/agents").filter((f) => f.endsWith(".md")).sort();
  return [...prompts.map((f) => `tooling/agents/${f}`), "AGENTS.md", "docs/feedback-pipeline.md"].map(readText);
}

/** Varje rad med sitt nummer (från 1). */
function numberedLines(file: TextFile): { line: string; at: string }[] {
  return file.text.split("\n").map((line, i) => ({ line, at: `${file.path}:${i + 1}` }));
}

function machineTimeouts(m: Machine): string[] {
  const holders = [...Object.values(m.states), ...Object.values(m.flags)];
  return holders.flatMap((h) => (h.timeout === undefined ? [] : [h.timeout.after]));
}

/** Flödets tider i millisekunder, och tavlans vetofönster. */
function flowTimes(flow: Flow): Set<number> {
  const durations = [
    ...Object.values(flow.machines).flatMap(machineTimeouts),
    flow.nudge.after, flow.health.stuck_after, flow.release.every, flow.inbox.grace,
  ];
  return new Set([...durations.map(parseDuration), flow.ci.hang_minutes * MINUTE, AUTO_APPROVE_MS]);
}

/** Alla etiketter i flödets maskiner: tillstånd och flaggor. */
function flowLabels(flow: Flow): Set<string> {
  return new Set(Object.values(flow.machines).flatMap((m) => [...stateLabels(m), ...Object.keys(m.flags)]));
}

function textMs(amount: string, unit: string): number {
  return Number(amount) * (UNIT_MS[unit] ?? Number.NaN);
}

function excepted(file: string, line: string, match: string): boolean {
  return NOT_FLOW_TIMES.some((e) => e.file === file && line.includes(e.phrase) && e.phrase.includes(match));
}

/** Tider i texten som varken är flödets eller står på undantagslistan. */
function timeErrors(file: TextFile, times: ReadonlySet<number>): string[] {
  return numberedLines(file).flatMap(({ line, at }) =>
    [...line.matchAll(DURATION)]
      .filter((m) => !times.has(textMs(m[1] ?? "", m[2] ?? "")) && !excepted(file.path, line, m[0]))
      .map((m) => `${at}: tiden "${m[0]}" finns inte i flow.yaml (lägg den i NOT_FLOW_TIMES om den inte är flödets)`));
}

function isKnownLabel(token: string, labels: ReadonlySet<string>): boolean {
  return labels.has(token) || NOT_LABELS.has(token);
}

function isLabelArg(arg: string, labels: ReadonlySet<string>): boolean {
  return labels.has(arg) || arg.startsWith("release:v") || PLACEHOLDER.test(arg);
}

/** Ord i backticks som ser ut som etiketter och `labels[]=X` som inte finns i flödet. */
function labelErrors(file: TextFile, labels: ReadonlySet<string>): string[] {
  return numberedLines(file).flatMap(({ line, at }) => [
    ...[...line.matchAll(BACKTICKED)]
      .map((m) => m[1] ?? "")
      .filter((t) => LABEL_TOKEN.test(t) && !isKnownLabel(t, labels))
      .map((t) => `${at}: \`${t}\` är ingen etikett i flow.yaml (lägg ordet i NOT_LABELS om det inte är en etikett)`),
    ...[...line.matchAll(LABEL_ARG)]
      .map((m) => m[1] ?? "")
      .filter((a) => !isLabelArg(a, labels))
      .map((a) => `${at}: labels[]=${a} är ingen etikett i flow.yaml`),
  ]);
}

/** Avsnitt 4 i reglerna: från rubriken `## 4. ` till nästa `## `-rubrik. */
function ruleFour(rules: string): string {
  const start = rules.indexOf("\n## 4. ");
  if (start < 0) return "";
  const end = rules.indexOf("\n## ", start + 1);
  return rules.slice(start, end < 0 ? undefined : end);
}

/** Mönster utan rad i tabellen, och fraser som regel 4 inte nämner. */
function protectedErrors(patterns: readonly RegExp[], table: ReadonlyMap<string, readonly string[]>, section: string): string[] {
  const missing = patterns.filter((p) => !table.has(p.source))
    .map((p) => `PROTECTED_PATHS: mönstret ${p.source} saknar rad i PROTECTED_PHRASES`);
  const unspoken = patterns.flatMap((p) => (table.get(p.source) ?? [])
    .filter((phrase) => !section.includes(`\`${phrase}\``))
    .map((phrase) => `${RULES_PATH}: regel 4 nämner inte \`${phrase}\` (för ${p.source})`));
  return [...missing, ...unspoken];
}

const flow = loadFlow();
const times = flowTimes(flow);
const labels = flowLabels(flow);
const fake = (text: string): TextFile => ({ path: "tooling/agents/x.md", text });

describe("agentkedjans texter mot flow.yaml och Agentvakten (#1998)", () => {
  const files = promptFiles();

  it("läser prompterna, AGENTS.md och docs/feedback-pipeline.md", () => {
    expect(files.map((f) => f.path)).toEqual(expect.arrayContaining([RULES_PATH, "AGENTS.md", "docs/feedback-pipeline.md"]));
  });

  it("varje tid är flödets eller står på undantagslistan", () => {
    expect(files.flatMap((f) => timeErrors(f, times))).toEqual([]);
  });

  it("varje undantag för en tid står kvar i sin fil", () => {
    const text = new Map(files.map((f) => [f.path, f.text]));
    expect(NOT_FLOW_TIMES.filter((e) => !(text.get(e.file) ?? "").includes(e.phrase))).toEqual([]);
  });

  it("varje etikettlikt ord i backticks och varje labels[]= finns i flödet eller på listan", () => {
    expect(files.flatMap((f) => labelErrors(f, labels))).toEqual([]);
  });

  it("varje skyddat mönster har en rad, och regel 4 nämner alla dess fraser", () => {
    const rules = files.find((f) => f.path === RULES_PATH)?.text ?? "";
    expect(protectedErrors(PROTECTED_PATHS, PROTECTED_PHRASES, ruleFour(rules))).toEqual([]);
  });

  it("tabellen har inga rader för mönster som inte längre finns", () => {
    const sources = new Set(PROTECTED_PATHS.map((p) => p.source));
    expect([...PROTECTED_PHRASES.keys()].filter((s) => !sources.has(s))).toEqual([]);
  });
});

describe("grinden fäller med fil och rad på en konstruerad text", () => {
  it("en tid som inte är flödets", () => {
    expect(timeErrors(fake("rad ett\nvänta 5 timmar\nsedan 2 timmar"), times)).toEqual([
      'tooling/agents/x.md:2: tiden "5 timmar" finns inte i flow.yaml (lägg den i NOT_FLOW_TIMES om den inte är flödets)',
    ]);
  });

  it("flödets tider godtas i alla enheter", () => {
    expect(timeErrors(fake("7 dagar, 7 dygn, 4 timmar, 60 minuter, 10 minuter, 6 timmar"), times)).toEqual([]);
  });

  it("ett undantag gäller bara i sin fil och med sin fras", () => {
    const line = "mer än 30 minuter gammal";
    expect(timeErrors({ path: "tooling/agents/6-pr-vakt.md", text: line }, times)).toEqual([]);
    expect(timeErrors(fake(line), times)).toHaveLength(1);
    expect(timeErrors({ path: "tooling/agents/6-pr-vakt.md", text: "efter 30 minuter" }, times)).toHaveLength(1);
  });

  it("en etikett som inte finns i flödet", () => {
    expect(labelErrors(fake("sätt `granskad`\nsätt `klar-att-merga` och `main`"), labels)).toEqual([
      "tooling/agents/x.md:2: `klar-att-merga` är ingen etikett i flow.yaml (lägg ordet i NOT_LABELS om det inte är en etikett)",
    ]);
  });

  it("ord som inte ser ut som etiketter prövas inte", () => {
    expect(labelErrors(fake("`bun run test` `Closes #N` `prio-*` `release:vX` `AGENTS.md`"), labels)).toEqual([]);
  });

  it("ett labels[]= med en okänd etikett", () => {
    const text = "gh api x -f 'labels[]=granskad'\ngh api x -f 'labels[]=okänd'\n-f 'labels[]=X' 'labels[]=release:v1.2'";
    expect(labelErrors(fake(text), labels)).toEqual(["tooling/agents/x.md:2: labels[]=okänd är ingen etikett i flow.yaml"]);
  });

  it("ett mönster i PROTECTED_PATHS utan rad i tabellen", () => {
    const unknown = /^ny\/plats\//;
    expect(protectedErrors([/^\.github\//, unknown], PROTECTED_PHRASES, "`.github/`")).toEqual([
      `PROTECTED_PATHS: mönstret ${unknown.source} saknar rad i PROTECTED_PHRASES`,
    ]);
  });

  it("en fras som regel 4 inte nämner", () => {
    const github = /^\.github\//;
    expect(protectedErrors([github], PROTECTED_PHRASES, "inget här")).toEqual([
      `${RULES_PATH}: regel 4 nämner inte \`.github/\` (för ${github.source})`,
    ]);
  });

  it("avsnitt 4 slutar vid nästa rubrik, och saknas det blir texten tom", () => {
    expect(ruleFour("# R\n## 3. a\n`x`\n## 4. b\n`y`\n## 4b. c\n`z`")).toBe("\n## 4. b\n`y`");
    expect(ruleFour("# R\n## 4. sist\n`y`")).toBe("\n## 4. sist\n`y`");
    expect(ruleFour("# R\n## 3. a")).toBe("");
  });

  it("en okänd enhet ger ingen tid", () => {
    expect(textMs("3", "veckor")).toBeNaN();
  });
});
