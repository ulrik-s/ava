/**
 * AVA Helpers fel till felloggen (#2343, ADR 0043): samma post och buffert som
 * webbläsaren och Outlook-tillägget (`@/lib/shared/observability/error-report`),
 * med källan `helper`.
 *
 * Helpern har ingen egen serveradress, så felen går två vägar:
 * - Ett fel i arbetet för ett dokument (`helper.document`) skickas direkt till
 *   dokumentets server, med dokumentets tRPC-klient.
 * - Fel utan server (`helper.start`, `helper.update`, `helper.process`) sparas
 *   i `error-reports.json` i datakatalogen (som `allowed-origins.json`) och
 *   skickas till den första godkända https-server som anropar Helpern efteråt.
 *   Token går bara genom `tokenOnlyToApprovedServers` (#1838).
 *
 * Bäst-möjligt: ett sändningsfel rapporteras inte (ingen rekursion), och
 * posterna ligger kvar till nästa tillfälle. Helperns `helper.log` är orörd.
 */

import { join } from "node:path";
import type { HelperDocumentRef } from "@/lib/shared/helper/protocol";
import {
  bufferErrorReport, errorReportEntry, flushErrorReports, parseErrorReportBuffer,
  type ErrorReportEntry, type ErrorReportStorage,
} from "@/lib/shared/observability/error-report";
import { defaultFileDeps, isApprovableOrigin, isApprovedServerUrl, type OriginFileDeps, type ServerAuth } from "./allowed-origins.ts";
import { clientForUrl } from "./document-source.ts";
import { documentTrpcEndpoint } from "./trpc-client.ts";

const FILE = "error-reports.json";

/** Ställena utan server, där felet buffras i filen. */
export type HelperErrorLocation = "helper.start" | "helper.update" | "helper.process";

/**
 * Bufferten i `error-reports.json`. En saknad eller trasig fil ger en tom
 * buffert; utan datakatalog hålls posterna i minnet. Skrivningen är synkron,
 * så att ett processfel hinner sparas innan processen avslutas.
 */
export function fileErrorBuffer(dir: string | null, deps: OriginFileDeps = defaultFileDeps): ErrorReportStorage {
  let memory: ErrorReportEntry[] = [];
  return {
    read: () => {
      if (dir === null) return memory;
      try {
        return parseErrorReportBuffer(deps.readText(join(dir, FILE)));
      } catch {
        return [];
      }
    },
    write: (entries) => {
      memory = entries;
      if (dir === null) return;
      try {
        deps.mkdirp(dir);
        deps.writeText(join(dir, FILE), JSON.stringify(entries));
      } catch {
        // Bäst-möjligt: en full eller skrivskyddad disk fäller inget.
      }
    },
  };
}

/** Skickar poster till en tRPC-endpoint med en `Authorization`-header. */
export type SendToServer = (trpcUrl: string, authHeader: string | undefined, entries: ErrorReportEntry[]) => Promise<unknown>;

const sendViaTrpc: SendToServer = (trpcUrl, authHeader, entries) =>
  clientForUrl(trpcUrl, authHeader === undefined ? {} : { authHeader }).errorLog.report.mutate({ entries });

export interface HelperErrorReporterDeps {
  storage: ErrorReportStorage;
  /** Godkända origins just nu (samma lista som anropsgrinden). */
  approved: () => readonly string[];
  /** Helperns token, bara till en godkänd server (`tokenOnlyToApprovedServers`). */
  serverAuth: ServerAuth;
  send?: SendToServer;
}

export interface HelperErrorReporter {
  /** Buffra ett fel utan server i filen. */
  report: (err: unknown, location: HelperErrorLocation, event?: string) => void;
  /** Skicka ett dokumentfel till dokumentets server; går det inte buffras det. */
  reportDocument: (document: HelperDocumentRef, err: unknown, authHeader?: string) => Promise<void>;
  /** Skicka filbufferten till en origin som anropat Helpern, om den är en godkänd https-server. */
  flushTo: (origin: string) => Promise<void>;
}

/** Posten för Helpern. Inga indata, ingen stack, ingen version följer med. */
function helperEntry(err: unknown, location: string, event: string): ErrorReportEntry {
  return errorReportEntry(err, { source: "helper", level: "error", event, location });
}

/** Rapportören över en buffert och Helperns godkända servrar. */
export function createHelperErrorReporter(deps: HelperErrorReporterDeps): HelperErrorReporter {
  const { storage, approved, serverAuth, send = sendViaTrpc } = deps;
  let flushing: Promise<void> | null = null;

  const flushTo = async (origin: string): Promise<void> => {
    if (!isApprovableOrigin(origin) || !isApprovedServerUrl(origin, approved())) return;
    const pending = storage.read();
    if (!Array.isArray(pending) || pending.length === 0) return;
    const trpcUrl = documentTrpcEndpoint(origin);
    const auth = await serverAuth(trpcUrl);
    if (auth === undefined) return;
    await flushErrorReports(storage, (entries) => send(trpcUrl, auth, entries));
  };

  return {
    report: (err, location, event = `${location}_failed`) => {
      bufferErrorReport(storage, helperEntry(err, location, event));
    },
    reportDocument: async (document, err, authHeader) => {
      const entry = helperEntry(err, "helper.document", "helper.document_failed");
      try {
        await send(document.trpcUrl, authHeader ?? (await serverAuth(document.trpcUrl)), [entry]);
      } catch {
        bufferErrorReport(storage, entry);
      }
    },
    // En sändning i taget: Helpern anropas ofta (statusfrågor).
    flushTo: (origin) => (flushing ??= flushTo(origin).finally(() => { flushing = null; })),
  };
}

/** Den del av `process` som processfelen kräver. */
export interface ProcessLike {
  on: (event: string, listener: (err: unknown) => void) => unknown;
}

/**
 * Vad som händer med en ohanterad avvisning när den är buffrad: samma som
 * processens standardläge utan lyssnaren. Node och Bun har `throw` (processen
 * avslutas). Electrons huvudprocess har `warn`: Electron 44 skriver
 * `UnhandledPromiseRejectionWarning` och fortsätter (provat med ett minimalt
 * huvudprocess-skript, och Nodes `--unhandled-rejections`,
 * https://nodejs.org/api/cli.html#--unhandled-rejectionsmode).
 */
export type UnhandledRejectionMode = "throw" | "warn";

/**
 * Processfelen till filbufferten (`helper.process`) innan processen beter sig
 * som i dag. `uncaughtExceptionMonitor` ändrar inget beteende. En lyssnare på
 * `unhandledRejection` stänger av standardbeteendet, så `mode` återställer det:
 * `throw` kastar avvisningen vidare som ett ohanterat fel (det fångas inte två
 * gånger), `warn` skriver en varning och processen fortsätter.
 */
export function recordProcessErrors(
  proc: ProcessLike,
  reporter: Pick<HelperErrorReporter, "report">,
  mode: UnhandledRejectionMode = "throw",
): void {
  const rethrown = new Set<unknown>();
  proc.on("uncaughtExceptionMonitor", (err) => {
    if (rethrown.has(err)) return;
    reporter.report(err, "helper.process", "helper.uncaught_exception");
  });
  proc.on("unhandledRejection", (reason) => {
    reporter.report(reason, "helper.process", "helper.unhandled_rejection");
    if (mode === "warn") {
      console.warn("UnhandledPromiseRejectionWarning:", reason);
      return;
    }
    rethrown.add(reason);
    throw reason;
  });
}
