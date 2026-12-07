#!/usr/bin/env bun
/**
 * Hälsokontrollen: körs av flödesvaktens klocka i ulrik-s/ava-feedback.
 * Samlar läget i båda repona, skriver statussidan "Agentkedjans status"
 * (issue med etiketten `agentstatus`) och nämner Ulrik i en kommentar — en
 * push i GitHubs app — när ett NYTT larm dyker upp.
 *
 *   bun tooling/scripts/flow-health.ts
 */
import { type AddinMemory, type AddinState, addinLines, addinMarker, nextAddin, readAddinMemory } from "./flow/addin";
import { type ChangedFiles, type GitHub, gitHub, intakeRefOf, type OpenItem } from "./flow/github";
import { healthReport, type HealthItem, type HealthReport, newAlarms, renderStatus, type StatusExtra } from "./flow/health";
import { loadFlow, stateLabels } from "./flow/load";
import type { AddinSettings, Flow } from "./flow/schema";
import type { Log } from "./flow-guard";

const STATUS_LABEL = "agentstatus";
const CLOCK_WORKFLOW = "agent-flow.yml";

function lastAdded(gh: GitHub, n: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of gh.labelEvents(n)) if (e.added) out[e.label] = e.at;
  return out;
}

/** Intagsnumren som en ÖPPEN implementations-issue pekar på (`Intag: ava-feedback#N`, loop 2). */
export function openIntakeRefs(items: readonly OpenItem[], intakeRepo: string): Set<number> {
  return new Set(items.flatMap((i) => {
    const n = i.isPr ? null : intakeRefOf(i.body, intakeRepo);
    return n === null ? [] : [n];
  }));
}

/** De öppna saker i flödet som har ett tillstånd eller är blockerade. */
export function collectItems(flow: Flow, ghFor: (repo: string) => GitHub): HealthItem[] {
  const open = new Map<string, OpenItem[]>();
  const openIn = (repo: string): OpenItem[] => open.get(repo) ?? open.set(repo, ghFor(repo).openItems()).get(repo) ?? [];
  const intake = flow.machines.intake?.repo;
  const codeRepo = Object.values(flow.machines).find((m) => m.repo !== intake)?.repo;
  const pending = intake && codeRepo ? openIntakeRefs(openIn(codeRepo), intake) : new Set<number>();
  return Object.values(flow.machines).flatMap((m) => {
    const gh = ghFor(m.repo);
    const relevant = new Set([...stateLabels(m), "blockerad"]);
    // PR:er via PR-ändpunkten: i intagets Action kom de inte med i issuelistan.
    const list = m.items === "pulls" ? gh.openPulls() : openIn(m.repo).filter((i) => !i.isPr);
    return list
      .filter((i) => i.labels.some((l) => relevant.has(l)))
      .map((i) => ({
        repo: m.repo, number: i.number, title: i.title, labels: i.labels, isPr: i.isPr,
        labeledAt: lastAdded(gh, i.number),
        ...(i.isPr && i.labels.includes("granskad") ? { mergeState: gh.prMergeState(i.number) } : {}),
        ...(m.repo === intake && i.labels.includes("nedbruten") ? (pending.has(i.number) ? { awaitingWork: true } : { awaitingRelease: true }) : {}),
        ...(i.deps ? { blockedBy: i.deps.blockedBy, blocking: i.deps.blocking } : {}),
      }));
  });
}

/** När klockan senast gick: startad av en agent (dispatch) eller av GitHubs schema — inte etiketthändelser. */
export function lastClockRun(gh: GitHub): string | null {
  const times = ["event=workflow_dispatch", "event=schedule"].flatMap((f) => gh.lastRun(CLOCK_WORKFLOW, f)?.at ?? []);
  return times.sort().at(-1) ?? null;
}

const pushText = (lines: readonly string[], ulrik: string): string =>
  [`@${ulrik} Nytt i agentkedjan:`, "", ...lines.map((l) => `- ${l}`)].join("\n");

/** Påminnelsen om Outlook-tillägget: kodrepots adapter och inställningen `flow.addin`. */
export interface AddinSource { code: GitHub; settings: AddinSettings }

const addinError = (from: string | null, latest: string, e: unknown): string =>
  `FEL tillägget: kunde inte jämföra ${from ?? "(ingen markör)"}...${latest}: ${String(e)}`;

/**
 * Påminnelsens nästa läge mot kodrepots senaste release. Felar GitHub står
 * förra markören och raden kvar, och felet loggas med taggarna det gäller.
 */
export function addinState(src: AddinSource, memory: AddinMemory, log: Log): AddinState {
  const tags = { from: memory.row?.tag ?? memory.acked, latest: "senaste releasen" };
  try {
    const latest = src.code.latestRelease().tag;
    tags.latest = latest;
    const changedSince = (from: string): ChangedFiles => {
      tags.from = from;
      return src.code.filesBetween(from, latest);
    };
    return nextAddin(memory, latest, changedSince, src.settings.paths);
  } catch (e) {
    log(addinError(tags.from, tags.latest, e));
    return { acked: memory.acked, pending: memory.row?.tag ?? null, isNew: false };
  }
}

/** Raderna och markören för statussidan, och pushraden när påminnelsen är ny. */
export function addinExtra(state: AddinState, settings: AddinSettings): { extra: StatusExtra; push: string[] } {
  const waitingFirst = state.pending === null ? [] : addinLines(state.pending, settings);
  const push = state.isNew && state.pending !== null
    ? [`Uppdatera Outlook-tillägget i admin center (${state.pending}). Stegen står på statussidan.`]
    : [];
  return { extra: { markers: state.acked === null ? [] : [addinMarker(state.acked)], waitingFirst }, push };
}

const NO_ADDIN = { extra: undefined, push: [] };

/** Mottagaren av pushen, loggen och (valfritt) påminnelsen om Outlook-tillägget. */
export interface PublishOptions { ulrik: string; log: Log; addin?: AddinSource }

/** Skriver statussidan och nämner Ulrik vid nya larm och en ny tilläggspåminnelse. Ger antalet nya larm. */
export function publishStatus(gh: GitHub, report: HealthReport, now: number, { ulrik, log, addin }: PublishOptions): number {
  const existing = gh.openItems().find((i) => !i.isPr && i.labels.includes(STATUS_LABEL));
  const previous = existing?.body ?? "";
  const { extra, push } = addin ? addinExtra(addinState(addin, readAddinMemory(previous), log), addin.settings) : NO_ADDIN;
  const body = renderStatus(report, now, extra);
  if (!existing) {
    gh.createIssue("Agentkedjans status", body, STATUS_LABEL);
    log("skapade statussidan");
  } else {
    gh.setBody(existing.number, body);
  }
  const fresh = newAlarms(report, previous);
  const lines = [...fresh.map((a) => a.text), ...push];
  if (existing && lines.length > 0) gh.comment(existing.number, pushText(lines, ulrik));
  log(`larm: ${report.alarms.length} (nya: ${fresh.length}), väntar på Ulrik: ${report.waitingForUlrik.length}`);
  return fresh.length;
}

if (import.meta.main) {
  const flow = loadFlow();
  const ghFor = (repo: string): GitHub => gitHub(repo);
  const ava = Object.values(flow.machines).find((m) => m.items === "pulls")?.repo ?? "ulrik-s/ava";
  const intake = flow.machines.intake?.repo ?? "ulrik-s/ava-feedback";
  const now = Date.now();
  const items = collectItems(flow, ghFor);
  console.log(`saker: ${items.length} (varav PR: ${items.filter((i) => i.isPr).length})`);
  const report = healthReport(flow, { now, items, lastClockRun: lastClockRun(ghFor(ava)) });
  publishStatus(ghFor(intake), report, now, { ulrik: flow.ulrik, log: console.log, addin: { code: ghFor(ava), settings: flow.addin } });
}
