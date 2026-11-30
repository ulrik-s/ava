/**
 * Nattens AI-text om gårdagens fel (#2341, ADR 0043) — konsumerar
 * `error-log-digest`-kön, som `JOB_SCHEDULES` köar varje natt 01:00. Bara
 * registrerad när byrån har AVA:s egen AI (`llm`) och felloggen finns.
 *
 * Prompten får bara grupperade rader (händelse, kod, nivå, källa och antal),
 * aldrig meddelandetexten: de fälten är slutna mönster, så ingen fri text
 * lämnar servern. Inga grupper: inget AI-anrop och ingen rad. AI:n svarar
 * inte: ingen rad, och jobbet kastar inte (texten är en bonus, inte ett krav).
 */

import { log as rootLog, type Logger } from "@/lib/shared/observability/logger";
import type { LlmChat } from "../../llm/llm-chat";
import { dayRange, yesterday } from "../../observability/error-log-service";
import type { ErrorLogGroup, ErrorLogStore } from "../../observability/error-log-store";
import type { JobHandler } from "../job-worker-runtime";

/** Beroenden för nattens text: porten, AI-anropet, byrån och klockan. */
export interface ErrorLogDigestDeps {
  store: Pick<ErrorLogStore, "groupByDay" | "saveDigest">;
  chat: LlmChat;
  organizationId: string;
  now?: () => Date;
}

const SYSTEM =
  "Du sammanfattar ett advokatkontors fellogg för systemets administratör. Skriv på svenska, högst fem meningar: " +
  "vad som hände mest, vad som verkar hänga ihop och vad som bör ses över först. Hitta inte på orsaker som inte syns i raderna.";

/** En rad per grupp: bara de slutna fälten och antalet. */
function groupLines(groups: readonly ErrorLogGroup[]): string {
  return groups.map((g) => `${g.event} | ${g.code ?? "-"} | ${g.level} | ${g.source} | ${g.count}`).join("\n");
}

/** Prompten för dygnet `day`. */
export function digestPrompt(day: string, groups: readonly ErrorLogGroup[]): string {
  return `Felloggen för ${day}, grupperad (händelse | kod | nivå | källa | antal):\n${groupLines(groups)}`;
}

/** Bygg en handler som skriver nattens text om gårdagens fel. */
export function createErrorLogDigestHandler(
  deps: ErrorLogDigestDeps, log: Pick<Logger, "info"> = rootLog,
): JobHandler {
  const now = deps.now ?? ((): Date => new Date());
  return async (): Promise<void> => {
    const day = yesterday(now());
    const groups = await deps.store.groupByDay(dayRange(deps.organizationId, day, day));
    if (groups.length === 0) return;
    const text = (await deps.chat(SYSTEM, digestPrompt(day, groups)))?.trim();
    if (!text) {
      log.info("error_log.digest_no_answer", { count: groups.length });
      return;
    }
    await deps.store.saveDigest({ organizationId: deps.organizationId, day, text });
    log.info("error_log.digest", { count: groups.length });
  };
}
