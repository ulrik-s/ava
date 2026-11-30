/**
 * Klienternas felrapport till felloggen (#2341, ADR 0043): det webbläsaren,
 * AVA Helper och Outlook-tillägget skickar och servern tar emot
 * (`errorLog.report`), ett schema för båda sidor (som `syncDeviceReportSchema`).
 *
 * Mönstren stänger fri text i allt utom `message`, som servern maskerar. Därför
 * kan nattens AI-text få grupperna (händelse, kod, nivå, källa, antal) utan att
 * få något en användare skrivit.
 */

import { z } from "zod";
import { SHAPE as REQUEST_ID_SHAPE } from "./request-id";

/** Klienterna som rapporterar. Servern själv skriver via loggens sink. */
export const ERROR_REPORT_SOURCES = ["web", "helper", "outlook"] as const;

/** Nivåerna felloggen sparar. */
export const ERROR_REPORT_LEVELS = ["warn", "error"] as const;

/** Högst så många poster i ett anrop. */
export const MAX_ERROR_REPORT_ENTRIES = 20;

/** Högst så lång får klientens meddelande vara innan servern maskerar det. */
export const MAX_ERROR_REPORT_MESSAGE = 2000;

/** Händelsens namn, t.ex. `sync.failed`: gemener först, inga mellanslag. */
const EVENT = /^[a-z][a-z0-9_.-]{0,63}$/;
/** Felkoden: tRPC-koder (`INTERNAL_SERVER_ERROR`) och felnamn (`TypeError`). */
const CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
/** Sidan eller proceduren, utan frågesträng och fragment. */
const LOCATION = /^[A-Za-z0-9/_.-]{1,200}$/;

/** Allt från första `?` eller `#` skärs bort: där bor sökord och id:n. */
export function withoutQuery(location: string): string {
  return location.replace(/[?#].*$/s, "");
}

/** En post i klientens rapport. */
export const errorReportEntrySchema = z.object({
  source: z.enum(ERROR_REPORT_SOURCES),
  level: z.enum(ERROR_REPORT_LEVELS),
  event: z.string().regex(EVENT),
  code: z.string().regex(CODE).optional(),
  location: z.string().max(2000).transform(withoutQuery).pipe(z.string().regex(LOCATION)).optional(),
  requestId: z.string().regex(REQUEST_ID_SHAPE).optional(),
  /** När felet inträffade hos klienten (ISO). Servern klämmer tiden. */
  at: z.iso.datetime({ offset: true }).optional(),
  message: z.string().max(MAX_ERROR_REPORT_MESSAGE).optional(),
});

/** En post i klientens rapport. */
export type ErrorReportEntry = z.infer<typeof errorReportEntrySchema>;

/** Anropets indata: 1–20 poster. */
export const errorReportSchema = z.object({
  entries: z.array(errorReportEntrySchema).min(1).max(MAX_ERROR_REPORT_ENTRIES),
});

/** Anropets indata. */
export type ErrorReport = z.infer<typeof errorReportSchema>;
