/**
 * Hur ett slag och ett filter i felloggen visas och länkas (#2344): rutan i
 * Att åtgärda, detaljsidan `/error-log` och dess filter delar dem.
 */

import type { ErrorLogFilter } from "@/lib/client/backend/error-log";
import { ERROR_LOG_SOURCES, ERROR_REPORT_LEVELS } from "@/lib/shared/observability/error-report";

/** Ett slag som det står i en grupp, en rad eller adressen; koden kan saknas. */
type KindLike = { event: string; code?: string | null | undefined };

/** Nivåerna på svenska. */
export const ERROR_LEVEL_LABELS: Readonly<Record<"warn" | "error", string>> = {
  warn: "Varning",
  error: "Fel",
};

/** Slaget som text: händelsen, och koden inom parentes när den finns. */
export function errorKindLabel({ event, code }: KindLike): string {
  return code ? `${event} (${code})` : event;
}

/** Felloggen med filtret i adressen; tomma fält utelämnas. */
export function errorLogHref(filter: ErrorLogFilter): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filter)) if (value) params.set(name, String(value));
  const query = params.toString();
  return query ? `/error-log?${query}` : "/error-log";
}

/** Detaljsidan för slaget, med slaget som filter i adressen. */
export function errorKindHref({ event, code }: KindLike): string {
  return errorLogHref({ event, code: code ?? undefined });
}

/** Ett värde ur adressen om det är ett av de tillåtna, annars inget. */
function oneOf<T extends string>(allowed: readonly T[], value: string | null): T | undefined {
  return allowed.find((a) => a === value);
}

/** Filtret ur adressen; okända nivåer och källor räknas som inget filter. */
export function errorFilterFromParams(params: { get: (name: string) => string | null }): ErrorLogFilter {
  return {
    event: params.get("event") ?? undefined,
    code: params.get("code") ?? undefined,
    level: oneOf(ERROR_REPORT_LEVELS, params.get("level")),
    source: oneOf(ERROR_LOG_SOURCES, params.get("source")),
  };
}
