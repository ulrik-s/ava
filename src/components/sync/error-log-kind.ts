/**
 * Hur ett slag i felloggen visas och länkas (#2344): rutan i Att åtgärda och
 * detaljsidan `/error-log` delar dem.
 */

import type { ErrorKind } from "@/lib/client/backend/error-log";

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

/** Detaljsidan för slaget, med slaget som filter i adressen. */
export function errorKindHref({ event, code }: KindLike): string {
  const params = new URLSearchParams({ event });
  if (code) params.set("code", code);
  return `/error-log?${params.toString()}`;
}

/** Slaget ur adressen; `null` när händelsen saknas. */
export function errorKindFromParams(params: { get: (name: string) => string | null }): ErrorKind | null {
  const event = params.get("event");
  if (!event) return null;
  return { event, code: params.get("code") ?? undefined };
}
