/**
 * Frister (#1162): när är en uppgift "inne"? En frist är ett DATUM, så vi
 * jämför kalenderdagar i svensk tid (#1677) — inte klockslag. En frist kl.
 * 00:00 i dag är lika mycket "i dag" som en kl. 23:59.
 */

import { stockholmDaysBetween } from "./stockholm-time";

/** `overdue` = passerad, `today` = i dag, `upcoming` = framtida, `none` = ingen frist. */
export type DeadlineState = "overdue" | "today" | "upcoming" | "none";

export interface Deadline {
  state: DeadlineState;
  /** Hela dagar sedan fristen (>0 försenad, 0 i dag, <0 kvar). 0 utan frist. */
  daysLate: number;
}

export function deadlineOf(dueAt: Date | string | null | undefined, now: Date = new Date()): Deadline {
  if (dueAt == null || Number.isNaN(new Date(dueAt).getTime())) return { state: "none", daysLate: 0 };
  // Demo-datalagret ger ibland ISO-strängar, därav `new Date(dueAt)`.
  const daysLate = stockholmDaysBetween(new Date(dueAt), now);
  if (daysLate > 0) return { state: "overdue", daysLate };
  return { state: daysLate === 0 ? "today" : "upcoming", daysLate };
}

/** Fristen är inne (i dag eller passerad) och uppgiften inte klar → ska lysa rött. */
export function isDeadlineDue(task: { dueAt?: Date | string | null; status?: string | null }, now: Date = new Date()): boolean {
  if (task.status === "DONE") return false;
  const { state } = deadlineOf(task.dueAt, now);
  return state === "overdue" || state === "today";
}
