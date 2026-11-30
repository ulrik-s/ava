/**
 * Felloggens rensning som schemalagt jobb (#2340, ADR 0043) — konsumerar
 * `error-log-retention`-kön, som `JOB_SCHEDULES` köar varje natt 02:30.
 *
 * Poster äldre än 30 dagar raderas, och dygnstexter för dagar före dem. Ett fel
 * i raderingen kastas vidare, så att pg-boss försöker igen (ADR 0024).
 */

import { log as rootLog, type Logger } from "@/lib/shared/observability/logger";
import type { ErrorLogStore } from "../../observability/error-log-store";
import type { JobHandler } from "../job-worker-runtime";

/** Hur länge felloggen sparar en post. */
export const ERROR_LOG_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Beroenden för rensningen: porten och klockan. */
export interface ErrorLogRetentionDeps {
  store: Pick<ErrorLogStore, "deleteOlderThan">;
  now?: () => Date;
}

/** Bygg en handler som raderar felloggens poster äldre än 30 dagar. */
export function createErrorLogRetentionHandler(
  deps: ErrorLogRetentionDeps, log: Pick<Logger, "info"> = rootLog,
): JobHandler {
  const now = deps.now ?? ((): Date => new Date());
  return async (): Promise<void> => {
    const cutoff = new Date(now().getTime() - ERROR_LOG_RETENTION_DAYS * DAY_MS);
    const count = await deps.store.deleteOlderThan(cutoff);
    log.info("error_log.retention", { count });
  };
}
