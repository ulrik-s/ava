/**
 * Outlook-tilläggets fel till felloggen (#2343, ADR 0043): samma post och
 * buffert som webbläsaren (`@/lib/shared/observability/error-report`), med
 * källan `outlook`. Bufferten ligger i `localStorage`, med minnet som reserv
 * när lagringen inte går att nå (Outlooks webbvy kan spärra den), och skickas
 * med tilläggets tRPC-klient (`createAddinClient`) när det finns en inloggad.
 *
 * Bäst-möjligt: en rapport fäller aldrig panelen, och ett sändningsfel
 * rapporteras inte (ingen rekursion). Posterna ligger då kvar till nästa gång.
 */

import {
  bufferErrorReport, errorReportEntry, flushErrorReports, parseErrorReportBuffer,
  type ErrorReportEntry, type ErrorReportStorage,
} from "@/lib/shared/observability/error-report";

/** Nyckeln i `localStorage` (skild från webbappens `ava.errorReports`). */
export const ADDIN_ERROR_STORAGE_KEY = "ava.addin.errorReports";

/** Ställena i tillägget där ett fel rapporteras. */
export type AddinErrorLocation = "addin.save" | "addin.login" | "addin.search" | "addin.connect" | "addin.start";

/** Den del av tilläggets klient som skickar rapporten (`errorLog.report`). */
export interface ErrorLogClient {
  errorLog: { report: { mutate: (input: { entries: ErrorReportEntry[] }) => Promise<unknown> } };
}

/** Den del av `Storage` bufferten använder. */
export type StringStore = Pick<Storage, "getItem" | "setItem">;

/** Webbvyns `localStorage`; att bara läsa den kan kasta när den är spärrad. */
function windowLocalStorage(): StringStore {
  return window.localStorage;
}

/**
 * Bufferten i `localStorage`, med minnet som reserv: går lagringen inte att
 * läsa eller skriva hålls posterna i minnet så länge panelen är öppen.
 */
export function addinErrorBuffer(store: () => StringStore = windowLocalStorage): ErrorReportStorage {
  let memory: ErrorReportEntry[] = [];
  let inMemory = false;
  return {
    read: () => {
      if (inMemory) return memory;
      try {
        return parseErrorReportBuffer(store().getItem(ADDIN_ERROR_STORAGE_KEY) ?? "[]");
      } catch {
        return memory;
      }
    },
    write: (entries) => {
      memory = entries;
      try {
        store().setItem(ADDIN_ERROR_STORAGE_KEY, JSON.stringify(entries));
        inMemory = false;
      } catch {
        inMemory = true;
      }
    },
  };
}

/** Rapportören: buffra ett fel och skicka bufferten med en inloggad klient. */
export interface AddinErrorReporter {
  report: (err: unknown, location: AddinErrorLocation) => void;
  flush: (client: ErrorLogClient) => Promise<void>;
}

/** En rapportör över en buffert. Inga indata, ingen stack, ingen version följer med. */
export function createAddinErrorReporter(storage: ErrorReportStorage = addinErrorBuffer()): AddinErrorReporter {
  return {
    report: (err, location) => {
      bufferErrorReport(storage, errorReportEntry(err, { source: "outlook", level: "error", event: `${location}_failed`, location }));
    },
    flush: (client) => flushErrorReports(storage, (entries) => client.errorLog.report.mutate({ entries })),
  };
}

/** Tilläggets rapportör (`localStorage` och minnet). */
export const addinErrors: AddinErrorReporter = createAddinErrorReporter();
