/**
 * Ett tak per nyckel och timme (#2341), utbrutet ur feedbacken så att
 * förfrågningarna och felrapporterna delar en enda variant.
 *
 * ponytail: taket ligger i processens minne — en omstart nollställer det, och
 * server-first är en enda process. Flytta till Postgres om servern skalas ut.
 */

const HOUR_MS = 3_600_000;

/** Ett tak per nyckel och rullande timme. */
export interface HourlyLimit {
  /** Räkna ett tillfälle för `key` om det ryms under `max` den senaste timmen; `false` annars. */
  take(key: string, max: number, now: number): boolean;
  /** Nollställ alla nycklar (tester). */
  reset(): void;
}

/** Ett nytt, tomt tak. */
export function createHourlyLimit(): HourlyLimit {
  const recent = new Map<string, number[]>();
  return {
    take(key, max, now) {
      const times = (recent.get(key) ?? []).filter((t) => now - t < HOUR_MS);
      const allowed = times.length < max;
      recent.set(key, allowed ? [...times, now] : times);
      return allowed;
    },
    reset() {
      recent.clear();
    },
  };
}
