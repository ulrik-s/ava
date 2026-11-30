"use client";

/**
 * Webbläsarens fel till felloggen (#2342, ADR 0043): posterna buffras i
 * `localStorage` (också offline) och skickas med `errorLog.report`.
 *
 * Bäst-möjligt, som `reportSyncDevice`: en rapport som inte kommer fram fäller
 * aldrig synken eller sidan, och ett sändningsfel rapporteras inte. Rapportören
 * startas bara mot en server (`ServerFirstSync`); innan dess, och i demon, gör
 * `reportClientError` ingenting.
 */

import { z } from "zod";
import {
  bufferErrorReport, errorReportEntry, flushErrorReports,
  type ErrorReportLevel, type ErrorReportStorage, type SendErrorReport,
} from "@/lib/shared/observability/error-report";
import { parseJsonWith } from "@/lib/shared/parse-json";
import { serverTrpcClient } from "./server-trpc-client";

/** Nyckeln i `localStorage`. */
export const ERROR_REPORT_STORAGE_KEY = "ava.errorReports";

/** Bufferten i `localStorage`. En lagring som kastar (full, spärrad) fäller inget. */
export const localStorageErrorBuffer: ErrorReportStorage = {
  read: () => {
    try {
      // Varje post prövas mot schemat när bufferten läses.
      return parseJsonWith(z.array(z.unknown()), localStorage.getItem(ERROR_REPORT_STORAGE_KEY) ?? "[]");
    } catch {
      return [];
    }
  },
  write: (entries) => {
    try {
      localStorage.setItem(ERROR_REPORT_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Bäst-möjligt: utan lagring tappas posterna.
    }
  },
};

const sendToServer: SendErrorReport = (entries) => serverTrpcClient().errorLog.report.mutate({ entries });

/** Var posterna buffras och hur de skickas. Injicerbart för tester. */
export interface ErrorReporter {
  storage: ErrorReportStorage;
  send: SendErrorReport;
}

/** Webbläsarens rapportör: `localStorage` och servern. */
export const browserErrorReporter: ErrorReporter = { storage: localStorageErrorBuffer, send: sendToServer };

let active: ErrorReporter | null = null;
let flushing: Promise<void> | null = null;

/** Sidans sökväg; frågesträngen tas aldrig med. */
function pagePath(): string {
  return window.location.pathname;
}

/** Buffra ett fel. Gör ingenting innan rapportören har startats. */
export function reportClientError(err: unknown, event: string, level: ErrorReportLevel = "error"): void {
  if (!active) return;
  bufferErrorReport(active.storage, errorReportEntry(err, { source: "web", level, event, location: pagePath() }));
}

/** Skicka bufferten, en sändning i taget. */
export function flushClientErrors(): Promise<void> {
  const reporter = active;
  if (!reporter) return Promise.resolve();
  flushing ??= flushErrorReports(reporter.storage, reporter.send).finally(() => { flushing = null; });
  return flushing;
}

/**
 * Starta rapportören: ohanterade fel och avvisade löften buffras, och bufferten
 * skickas nu och när webbläsaren kommer online. Ger en funktion som stoppar den.
 */
export function startErrorReporter(reporter: ErrorReporter = browserErrorReporter): () => void {
  active = reporter;
  const onError = (e: ErrorEvent): void => { reportClientError(e.error ?? e.message, "window.error"); };
  const onRejection = (e: PromiseRejectionEvent): void => { reportClientError(e.reason, "window.unhandled_rejection"); };
  const onOnline = (): void => { void flushClientErrors(); };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("online", onOnline);
  void flushClientErrors();
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("online", onOnline);
    if (active === reporter) active = null;
  };
}
