/**
 * Upplåsning av poster som en kostnadsräkning låste felaktigt (#2356) — körs
 * när servern startat.
 *
 * I v0.7.83 frös `setVerdict` allt ofryst arbete i ärendet till
 * kostnadsräkningen när fakturan skapades. Frysningen framåt är rättad
 * (#2257), men de poster som redan låstes står varken på fakturan eller i
 * yrkandet. Regeln för vilka poster det gäller är
 * `isMislockedByKostnadsrakning`; här töms deras frysning.
 *
 * Skrivningarna går via repona (`unfreezeByIds` → `updateWhere`), som loggar i
 * `change_log` → klienterna hämtar raderna vid nästa pull (ADR 0017).
 * Idempotent: en upplåst post uppfyller inte längre villkoren. Ingen
 * ärendeanteckning skrivs. Loggen får bara referenser och antal.
 */

import type { OrganizationId } from "@/lib/shared/schemas/ids";
import type { MislockedEntry, MislockedRepository } from "../repositories/time-entry-repository";
import { attempt } from "./backfill-attempt";

/** Repona fyllningen läser och skriver. */
export interface KrUnlockDeps {
  timeEntries: MislockedRepository<string>;
  expenses: MislockedRepository<string>;
}

/** Sammanställningen som summeringsraden bygger på. */
export interface KrUnlockResult {
  timeEntries: number;
  expenses: number;
  /** Kostnadsräkningar vars poster låstes upp. */
  runs: number;
  /** Kostnadsräkningar utan `periodTo`, vars poster fick vara. */
  skipped: number;
  failed: number;
}

/** En kostnadsräknings felaktigt låsta poster. */
interface RunGroup {
  label: string;
  periodTo: Date | null;
  timeEntryIds: string[];
  expenseIds: string[];
}

/** Gruppera posterna per kostnadsräkning. */
function groupByRun(timeEntries: ReadonlyArray<MislockedEntry<string>>, expenses: ReadonlyArray<MislockedEntry<string>>): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  const add = (e: MislockedEntry<string>, key: "timeEntryIds" | "expenseIds"): void => {
    const g = groups.get(e.billingRunId) ?? { label: e.reference ?? e.billingRunId, periodTo: e.periodTo, timeEntryIds: [], expenseIds: [] };
    g[key].push(e.id);
    groups.set(e.billingRunId, g);
  };
  for (const e of timeEntries) add(e, "timeEntryIds");
  for (const e of expenses) add(e, "expenseIds");
  return [...groups.values()];
}

/** Lås upp en kostnadsräknings poster, eller låt dem vara när `periodTo` saknas. */
async function unlockRun(deps: KrUnlockDeps, g: RunGroup, result: KrUnlockResult, log: (m: string) => void): Promise<void> {
  const count = g.timeEntryIds.length + g.expenseIds.length;
  if (g.periodTo === null) {
    result.skipped++;
    log(`${g.label}: hoppade över (utan periodTo), ${count} poster fick vara`);
    return;
  }
  await deps.timeEntries.unfreezeByIds(g.timeEntryIds);
  await deps.expenses.unfreezeByIds(g.expenseIds);
  result.timeEntries += g.timeEntryIds.length;
  result.expenses += g.expenseIds.length;
  result.runs++;
  log(`${g.label}: ${g.timeEntryIds.length} tidsposter och ${g.expenseIds.length} utlägg upplåsta`);
}

/** En byrå: lista och lås upp per kostnadsräkning. */
async function unlockOrganization(
  deps: KrUnlockDeps, id: OrganizationId, result: KrUnlockResult, log: (m: string) => void, onError: (m: string) => void,
): Promise<void> {
  const groups = await attempt(result, `byrå ${id}`, async () => groupByRun(
    await deps.timeEntries.listMislockedByKostnadsrakning(id),
    await deps.expenses.listMislockedByKostnadsrakning(id),
  ), [], onError);
  for (const g of groups) {
    await attempt(result, g.label, () => unlockRun(deps, g, result, log), undefined, onError);
  }
}

/** Lås upp allt som kostnadsräkningarna låste felaktigt. Kastar aldrig. */
export async function unlockMislockedByKostnadsrakning(
  deps: KrUnlockDeps, organizationIds: readonly OrganizationId[], log: (m: string) => void, onError: (m: string) => void,
): Promise<KrUnlockResult> {
  const result: KrUnlockResult = { timeEntries: 0, expenses: 0, runs: 0, skipped: 0, failed: 0 };
  for (const id of organizationIds) await unlockOrganization(deps, id, result, log, onError);
  return result;
}

/** Summeringsraden i startloggen. */
export function krUnlockSummary(r: KrUnlockResult): string {
  return `${r.timeEntries} tidsposter och ${r.expenses} utlägg upplåsta i ${r.runs} kostnadsräkningar, `
    + `${r.skipped} hoppade över (utan periodTo), ${r.failed} fel`;
}
