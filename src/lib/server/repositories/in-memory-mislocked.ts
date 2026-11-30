/**
 * Poster som en kostnadsräkning låste felaktigt (#2356) i minnesrepona — delas
 * av tidsposternas och utläggens repo. Regeln är `isMislockedByKostnadsrakning`,
 * samma som Drizzle-urvalet `mislockedByKostnadsrakningWhere`; kontraktstesterna
 * prövar att båda backends ger samma rader.
 */

import type { OrganizationId } from "@/lib/shared/schemas/ids";
import { isMislockedByKostnadsrakning } from "@/lib/shared/time-entry-lock";
import type { Delegate, IDataStore } from "../data-store/IDataStore";
import { lockFieldsOf, str } from "./in-memory-invoice-release";
import type { MislockedEntry } from "./time-entry-repository";

/** Kostnadsräkningarnas delegat (körningarna). */
type BillingRunSource = IDataStore["billingRuns"];

/** Datumet, eller `null` när fältet saknas. */
function dateOrNull(value: Date | string | null | undefined): Date | null {
  return value == null ? null : new Date(value);
}

/**
 * Byråns felaktigt låsta poster, och posterna i kostnadsräkningar med faktura
 * men utan `periodTo` (`periodTo: null`, kan inte avgöras).
 */
export async function listMislockedInMemory(
  entries: Delegate, runs: BillingRunSource, organizationId: OrganizationId,
): Promise<Array<MislockedEntry<string>>> {
  const krs = await runs.findMany({
    where: { type: "KOSTNADSRAKNING", invoiceId: { not: null }, deletedAt: null, matter: { organizationId } },
  });
  const out: Array<MislockedEntry<string>> = [];
  for (const run of krs) {
    const periodTo = dateOrNull(run.periodTo);
    const rows = await entries.findMany({ where: { frozenByBillingRunId: run.id, invoiceId: null, deletedAt: null } });
    for (const row of rows) {
      if (periodTo !== null && !isMislockedByKostnadsrakning(lockFieldsOf(row), periodTo)) continue;
      out.push({ id: str(row.id) ?? "", billingRunId: run.id, reference: run.reference ?? null, periodTo });
    }
  }
  return out;
}

/** Töm frysningen på de angivna posterna som saknar `invoiceId`. */
export async function unfreezeByIdsInMemory(entries: Delegate, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await entries.updateMany({ where: { id: { in: [...ids] }, invoiceId: null }, data: { frozenAt: null, frozenByBillingRunId: null } });
}
