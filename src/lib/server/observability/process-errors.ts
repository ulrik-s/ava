/**
 * Processfelen (#2340, ADR 0043): ett ohanterat undantag eller ett ohanterat
 * avvisat löfte i serverprocessen gick tidigare förbi loggern. Lyssnarna här
 * loggar dem (`process.uncaught`, `process.unhandled_rejection`), väntar högst
 * 2 s på att databas-sinken skrivit, och avslutar sedan processen med 1, som
 * Node/Bun gör utan lyssnare.
 */

import type { Logger } from "@/lib/shared/observability/logger";
import { errorMessage } from "@/lib/shared/observability/redact";

/** Hur länge processen väntar på felloggen innan den avslutas. */
export const PROCESS_FLUSH_TIMEOUT_MS = 2000;

type ProcessErrorEvent = "uncaughtException" | "unhandledRejection";

export interface ProcessErrorDeps {
  /** Registrera en lyssnare (i drift `process.on`). */
  on: (event: ProcessErrorEvent, listener: (err: unknown) => void) => void;
  log: Pick<Logger, "error">;
  /** Skriv det som buffrats, högst `timeoutMs`. Löftet avvisas aldrig. */
  flush: (timeoutMs: number) => Promise<void>;
  /** Avsluta processen (i drift `process.exit`). */
  exit: (code: number) => void;
}

/** Koppla in lyssnarna på processfelen. */
export function installProcessErrorHandlers(deps: ProcessErrorDeps): void {
  const handle = (event: string) => (err: unknown): void => {
    deps.log.error(event, { message: errorMessage(err) });
    const exit = (): void => deps.exit(1);
    void deps.flush(PROCESS_FLUSH_TIMEOUT_MS).then(exit, exit);
  };
  deps.on("uncaughtException", handle("process.uncaught"));
  deps.on("unhandledRejection", handle("process.unhandled_rejection"));
}
