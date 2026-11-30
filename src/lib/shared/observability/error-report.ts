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
import { safeParseJsonWith } from "@/lib/shared/parse-json";
import { SHAPE as REQUEST_ID_SHAPE } from "./request-id";

/** Klienterna som rapporterar. Servern själv skriver via loggens sink. */
export const ERROR_REPORT_SOURCES = ["web", "helper", "outlook"] as const;

/** Var en post i felloggen kan komma ifrån: servern själv eller en av klienterna (#2341). */
export const ERROR_LOG_SOURCES = ["server", ...ERROR_REPORT_SOURCES] as const;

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

/* ── Klientens buffert (#2342) ─────────────────────────────────────────────
 * Det webbläsaren, AVA Helper och Outlook-tillägget delar: posten ur ett fel
 * och bufferten som håller posterna tills de når servern, också offline.
 * Rent: lagringen och sändningen är parametrar, inget webbläsar- eller
 * Node-beroende.
 */

/** Högst så många poster väntar i bufferten; de äldsta tappas. */
export const MAX_BUFFERED_ERROR_REPORTS = 50;

/** Nivån på en post. */
export type ErrorReportLevel = (typeof ERROR_REPORT_LEVELS)[number];

/** Var och hur felet uppstod: allt i posten utom koden, texten och tiden. */
export interface ErrorReportContext {
  source: (typeof ERROR_REPORT_SOURCES)[number];
  level: ErrorReportLevel;
  event: string;
  /** Sidan eller proceduren. Frågesträngen skärs bort; passar den inte mönstret utelämnas den. */
  location?: string;
}

const trpcErrorShape = z.object({ data: z.object({ code: z.string() }) });
const namedErrorShape = z.object({ name: z.string() });

/** tRPC-felets `data.code`, annars felets `name`, och bara om det passar mönstret. */
export function errorCodeOf(err: unknown): string | undefined {
  const trpc = trpcErrorShape.safeParse(err);
  const named = namedErrorShape.safeParse(err);
  const code = trpc.success ? trpc.data.data.code : named.success ? named.data.name : undefined;
  return code !== undefined && CODE.test(code) ? code : undefined;
}

/** Felets text, högst så lång som servern tar emot. Inget stackspår. */
function messageOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.slice(0, MAX_ERROR_REPORT_MESSAGE);
}

/** Sökvägen utan frågesträng, eller ingen alls när den inte passar mönstret. */
function locationOf(location: string | undefined): string | undefined {
  const path = location === undefined ? "" : withoutQuery(location);
  return LOCATION.test(path) ? path : undefined;
}

/** Posten ur ett fel: koden, texten och tiden nu. Inga indata, ingen stack, ingen version. */
export function errorReportEntry(err: unknown, context: ErrorReportContext, now: Date = new Date()): ErrorReportEntry {
  const code = errorCodeOf(err);
  const location = locationOf(context.location);
  return {
    source: context.source, level: context.level, event: context.event,
    ...(code === undefined ? {} : { code }),
    ...(location === undefined ? {} : { location }),
    at: now.toISOString(),
    message: messageOf(err),
  };
}

/** Där bufferten ligger, t.ex. `localStorage`. Läsningen kan ge vad som helst. */
export interface ErrorReportStorage {
  read(): unknown;
  write(entries: ErrorReportEntry[]): void;
}

/** Skickar en omgång poster till servern (`errorLog.report`). */
export type SendErrorReport = (entries: ErrorReportEntry[]) => Promise<unknown>;

const rawBufferSchema = z.array(z.unknown());

/**
 * Buffertens JSON-text (en fil, `localStorage`) som lagringen ger den: en lista,
 * där varje post prövas mot schemat när bufferten läses. Trasig text ger [].
 */
export function parseErrorReportBuffer(text: string): unknown[] {
  const parsed = safeParseJsonWith(rawBufferSchema, text);
  return parsed.success ? parsed.data : [];
}

/** Den del av en strängnyckel-lagring (`localStorage`) bufferten använder. */
export interface StringStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Bufferten under en nyckel i en strängnyckel-lagring (`localStorage` i
 * webbläsaren och i Outlook-tillägget), med minnet som reserv: går lagringen
 * inte att läsa eller skriva (full, spärrad) hålls posterna i minnet så länge
 * sidan är öppen. Lagringen injiceras, så modulen rör inget `window`.
 */
export function stringStoreErrorBuffer(key: string, store: () => StringStore): ErrorReportStorage {
  let memory: ErrorReportEntry[] = [];
  let inMemory = false;
  return {
    read: () => {
      if (inMemory) return memory;
      try {
        return parseErrorReportBuffer(store().getItem(key) ?? "[]");
      } catch {
        return memory;
      }
    },
    write: (entries) => {
      memory = entries;
      try {
        store().setItem(key, JSON.stringify(entries));
        inMemory = false;
      } catch {
        inMemory = true;
      }
    },
  };
}

/** Posterna i lagringen som passerar schemat; resten tas bort. */
function bufferedEntries(storage: ErrorReportStorage): ErrorReportEntry[] {
  const raw = storage.read();
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((e: unknown) => {
    const parsed = errorReportEntrySchema.safeParse(e);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Lägg en post i bufferten. En post som inte passerar schemat buffras inte. */
export function bufferErrorReport(storage: ErrorReportStorage, entry: unknown): void {
  const parsed = errorReportEntrySchema.safeParse(entry);
  if (!parsed.success) return;
  storage.write([...bufferedEntries(storage), parsed.data].slice(-MAX_BUFFERED_ERROR_REPORTS));
}

/**
 * Skicka bufferten i omgångar om högst 20. En lyckad omgång tas bort ur
 * bufferten. Ett sändningsfel rapporteras inte (ingen rekursion): posterna
 * ligger kvar till nästa tillfälle.
 */
export async function flushErrorReports(storage: ErrorReportStorage, send: SendErrorReport): Promise<void> {
  // Ett fast urval: loopen tar slut också om lagringen inte går att skriva.
  // Poster som buffras medan det skickas tas vid nästa tillfälle.
  const pending = bufferedEntries(storage);
  storage.write(pending);
  for (let i = 0; i < pending.length; i += MAX_ERROR_REPORT_ENTRIES) {
    const batch = pending.slice(i, i + MAX_ERROR_REPORT_ENTRIES);
    try {
      await send(batch);
    } catch {
      return;
    }
    const sent = new Set(batch.map((e) => JSON.stringify(e)));
    storage.write(bufferedEntries(storage).filter((e) => !sent.has(JSON.stringify(e))));
  }
}
