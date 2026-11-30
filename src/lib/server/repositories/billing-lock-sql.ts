/**
 * Låsregeln i SQL (#1862) — delas av Drizzle-repona för tidsposter och utlägg
 * (samma tre kolumner). Byggs ur `BILLING_LOCK_FIELDS`, så att urvalet är
 * detsamma som `isLockedEntry` och minnesrepots `unlockedMatch` (ADR 0020).
 */

import { and, eq, gt, inArray, isNotNull, isNull, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { BILLING_LOCK_FIELDS, type BillingLockField, type InvoiceRelease } from "@/lib/shared/time-entry-lock";
import { billingRuns } from "../db/schema";

/** En tabell med låsfälten och `deletedAt` (`timeEntries`, `expenses`). */
export type BillingLockTable = Record<BillingLockField | "deletedAt", AnyColumn>;

/** Villkoren förenade med `and` (alltid satta, så aldrig `undefined`). */
function allOf(conditions: readonly SQL[]): SQL {
  return sql`(${sql.join([...conditions], sql` and `)})`;
}

/** Villkoret "ej låst och ej raderad": alla låsfält och `deletedAt` är NULL. */
export function unlockedWhere(table: BillingLockTable): SQL {
  return allOf([...BILLING_LOCK_FIELDS, "deletedAt" as const].map((field) => isNull(table[field])));
}

/**
 * Posterna vars frysning ett släpp av fakturan nollar (#2260): frysta av en
 * släppt körning och inte kopplade till en annan faktura. Samma regel som
 * `releasePatch`; `undefined` när inga körningar släpps.
 */
export function releasedFreezeWhere(table: BillingLockTable, r: InvoiceRelease): SQL | undefined {
  if (r.billingRunIds.length === 0) return undefined;
  return and(
    inArray(table.frozenByBillingRunId, [...r.billingRunIds]),
    or(isNull(table.invoiceId), eq(table.invoiceId, r.invoiceId)),
  );
}

/**
 * Släpp fakturans poster i en Drizzle-tabell (#2260): först frysningen som de
 * släppta körningarna satte, sedan kopplingen till fakturan. `update` är
 * repots `updateWhere`, så att varje ändrad rad loggas i change_log.
 */
export async function releaseInvoiceWhere(
  table: BillingLockTable,
  r: InvoiceRelease,
  update: (where: SQL, patch: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const frozen = releasedFreezeWhere(table, r);
  if (frozen) await update(frozen, { frozenAt: null, frozenByBillingRunId: null });
  await update(eq(table.invoiceId, r.invoiceId), { invoiceId: null });
}

/**
 * Posterna som en kostnadsräkning låste felaktigt när fakturan skapades
 * (#2356), samma regel som `isMislockedByKostnadsrakning`: frysta av en
 * KOSTNADSRAKNING-körning med faktura, utan egen faktura, och frysta efter
 * inskicket (`periodTo`). En kostnadsräkning utan `periodTo` tas med, så att
 * anroparen kan rapportera dess poster; de går inte att avgöra. Kräver en join
 * mot `billing_runs` på `frozenByBillingRunId`.
 */
export function mislockedByKostnadsrakningWhere(table: BillingLockTable): SQL {
  return allOf([
    eq(billingRuns.type, "KOSTNADSRAKNING"),
    isNotNull(billingRuns.invoiceId),
    isNull(billingRuns.deletedAt),
    isNull(table.invoiceId),
    isNull(table.deletedAt),
    sql`(${isNull(billingRuns.periodTo)} or ${gt(table.frozenAt, billingRuns.periodTo)})`,
  ]);
}
