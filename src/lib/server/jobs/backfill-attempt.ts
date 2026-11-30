/**
 * Ett steg i en uppstartsfyllning (#2177) som inte får stoppa resten: ett fel
 * räknas i resultatet och loggas i stället för att kastas. Delas av
 * fyllningarna i `startup-backfills.ts`.
 */

/** Resultatet ett steg räknar sina fel i. */
export interface BackfillFailures {
  failed: number;
}

/** Kör `run`; ett fel räknas och loggas i stället för att kastas. */
export async function attempt<T>(
  result: BackfillFailures, label: string, run: () => Promise<T>, fallback: T, onError: (m: string) => void,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    result.failed++;
    onError(`${label}: ${String(err)}`);
    return fallback;
  }
}
