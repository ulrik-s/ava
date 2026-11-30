/**
 * `POST /open`-hanteraren: ladda ner en fil, öppna den i OS:ets default-
 * app och (om uploadUrl satt) synka tillbaka ändringar vid varje save.
 * Port av Go:s server/open.go.
 *
 * IO är injicerbar (`OpenDeps`) → handlern testas utan riktiga
 * nedladdningar/spawns.
 */

import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { isExecutableFileName, isSafeFileName, type HelperDocumentRef, type HelperOpenRequest } from "@/lib/shared/helper/protocol";
import type { ContentStore } from "./content-store.ts";
import {
  acquireLeaseViaTrpc,
  fetchSourceBytes,
  releaseLeaseViaTrpc,
  renewLeaseViaTrpc,
  sourceCacheKey,
  toSourceRef,
  uploadViaTrpc,
  type LeaseInfo,
  type SourceBytes,
  type SourceRef,
  type UploadTarget,
} from "./document-source.ts";
import { json, parseJsonBody, textError } from "./http.ts";
import { defaultLeaseTimers, startLeaseHeartbeat } from "./lease-session.ts";
import { log } from "./log.ts";
import { openWithDefaultApp } from "./platform/open-app.ts";
import type { UploadQueue } from "./queue.ts";

const DEFAULT_WATCH_MINUTES = 60;
const POLL_INTERVAL_MS = 2_000;

export interface OpenDeps {
  /** Väntande lokal (osynkad) kopia, eller null (ADR 0032 local-first). Provas FÖRE download. */
  pendingBytes?: (ref: SourceRef) => Promise<Uint8Array | null>;
  /** Hämta dokument-bytes + (server-tier) basversion för en källa (ADR 0031/0033). */
  download: (ref: SourceRef, authHeader?: string) => Promise<SourceBytes>;
  openApp: (path: string) => Promise<void>;
  makeSessionDir: () => Promise<string>;
  startWatch: (path: string, target: UploadTarget, authHeader: string | undefined, timeoutMs: number) => void;
  /** Cacha nedladdade bytes durabelt under `cacheKey` (offline-reopen, ADR 0028 §3). Valfri. */
  persist?: (cacheKey: string, bytes: Uint8Array, fileName: string) => Promise<void>;
  /** Återställ cachade bytes (under `cacheKey`) till `path` när nedladdning misslyckas (offline). Valfri. */
  restore?: (cacheKey: string, path: string) => Promise<boolean>;
  /** Ta leasen för ett server-dokument (ADR 0033 §2). Saknas → redigera utan lease. Valfri. */
  acquireLease?: (document: HelperDocumentRef, authHeader?: string) => Promise<LeaseInfo>;
  /** Starta lease-heartbeat (förnya + släpp vid timeout) när vi äger leasen. Valfri. */
  startLeaseHeartbeat?: (document: HelperDocumentRef, authHeader: string | undefined, timeoutMs: number) => void;
  /** Felloggen (#2343): ett dokument som inte gick att hämta. Valfri. */
  onDocumentError?: (document: HelperDocumentRef, err: unknown, authHeader?: string) => void;
}

export const defaultOpenDeps: OpenDeps = {
  download: (ref, authHeader) => fetchSourceBytes(ref, authHeader !== undefined ? { authHeader } : {}),
  openApp: openWithDefaultApp,
  makeSessionDir: () => mkdtemp(join(tmpdir(), "ava-helper-")),
  startWatch: watchAndUpload,
  acquireLease: (document, authHeader) => acquireLeaseViaTrpc(document, authHeader !== undefined ? { authHeader } : {}),
  startLeaseHeartbeat: (document, authHeader, timeoutMs) =>
    startLeaseHeartbeat(
      {
        renew: () => renewLeaseViaTrpc(document, authHeader !== undefined ? { authHeader } : {}),
        release: () => releaseLeaseViaTrpc(document, authHeader !== undefined ? { authHeader } : {}),
        ...defaultLeaseTimers,
      },
      timeoutMs,
    ),
};

export async function handleOpen(req: Request, deps: OpenDeps = defaultOpenDeps): Promise<Response> {
  const parsed = await parseOpenRequest(req);
  if (parsed instanceof Response) return parsed;
  return runOpen(parsed, deps);
}

/** Validera request → returnera body, eller en fel-Response. */
async function parseOpenRequest(req: Request): Promise<HelperOpenRequest | Response> {
  if (req.method !== "POST") return textError(405, "method not allowed");
  const body = await parseJsonBody<HelperOpenRequest>(req);
  if (body === null) return textError(400, "invalid JSON");
  if ((!body.downloadUrl && !body.document) || !body.fileName) {
    return textError(400, "source (document|downloadUrl) and fileName required");
  }
  if (!isSafeFileName(body.fileName)) return textError(400, "invalid fileName");
  if (isExecutableFileName(body.fileName)) return textError(400, "file type not allowed");
  return body;
}

async function runOpen(body: HelperOpenRequest, deps: OpenDeps): Promise<Response> {
  // Isolerad katalog per session → samtidiga öppningar krockar inte.
  const sessionDir = await deps.makeSessionDir();
  const tmpFile = join(sessionDir, body.fileName);

  // Lease-beslut FÖRE nedladdning (ADR 0033 §2): redigerbart, skrivskyddat
  // (leasat av annan), eller lånat (forceEdit). Skrivskyddat → ingen write-back.
  const lease = await resolveLease(body, deps);

  const obtained = await obtainFile(body, tmpFile, deps);
  if (obtained instanceof Response) return obtained;
  const openErr = await tryStep(() => deps.openApp(tmpFile), 500, "open failed");
  if (openErr) return openErr;

  if (!lease.editable) {
    // Skrivskyddat: ingen watch, ingen lease → även oavsiktlig redigering laddas aldrig upp.
    log(`öppnar skrivskyddat${lease.holderName ? ` (${lease.holderName} redigerar)` : ""}: ${body.fileName}`);
    return json({ path: tmpFile, status: "read-only", readOnly: true, ...(lease.holderName ? { leaseHolder: lease.holderName } : {}) });
  }

  armEditing(body, tmpFile, deps, obtained.version, lease.ownLease);
  return json({ path: tmpFile, status: "opened" });
}

/** Arma write-back (watch) + lease-heartbeat (bara när VI äger leasen). */
function armEditing(body: HelperOpenRequest, tmpFile: string, deps: OpenDeps, baseVersion: number | undefined, ownLease: boolean): void {
  const timeoutMs = watchTimeoutMs(body);
  startWatchIfNeeded(body, tmpFile, deps, baseVersion, timeoutMs);
  // Heartbeat bara när VI äger leasen (ej lån/demo) så ett stale lås läker av sig självt.
  if (ownLease && body.document && deps.startLeaseHeartbeat) {
    deps.startLeaseHeartbeat(body.document, body.authHeader, timeoutMs);
  }
}

/** Hur länge watch + lease-heartbeat lever (default 60 min). */
function watchTimeoutMs(body: HelperOpenRequest): number {
  const m = body.maxWatchMinutes;
  return (m !== undefined && m > 0 ? m : DEFAULT_WATCH_MINUTES) * 60_000;
}

/** Vad lease-beslutet blev (ADR 0033 §2). */
interface LeaseDecision {
  /** Redigerbart (watch armas)? false = skrivskyddat. */
  editable: boolean;
  /** Äger VI leasen (→ heartbeat)? false vid lån/demo/ingen lease. */
  ownLease: boolean;
  /** Vem håller leasen, när skrivskyddat/lånat pga annans lease. */
  holderName?: string;
}

/**
 * Avgör läs/skriv (ADR 0033 §2). Lease gäller bara server-dokument; demo/statisk
 * behåller gammalt beteende (redigerbart, watch styrs av write-back-mål).
 */
async function resolveLease(body: HelperOpenRequest, deps: OpenDeps): Promise<LeaseDecision> {
  if (body.readOnly) return { editable: false, ownLease: false }; // medvetet "öppna skrivskyddat"
  if (!body.document || !deps.acquireLease) return { editable: true, ownLease: false };
  const lease = await deps.acquireLease(body.document, body.authHeader);
  if (lease.acquired) return { editable: true, ownLease: true }; // fri/egen (själv-återtagande)
  // Leasat av annan: "öppna ändå" lånar (redigera utan lease), annars skrivskyddat.
  if (body.forceEdit) return { editable: true, ownLease: false, holderName: lease.holderName };
  return { editable: false, ownLease: false, holderName: lease.holderName };
}

/** Filen är skaffad; `version` = serverns basversion (ADR 0033), om känd. */
interface Obtained {
  version?: number;
}

/**
 * Skaffa filen till `tmpFile`: ladda ner och cacha (för offline-reopen), eller
 * — om nedladdning misslyckas (offline) — återställ en tidigare cachad kopia.
 * Returnerar en fel-Response om filen inte kan skaffas, annars basversionen.
 */
async function obtainFile(body: HelperOpenRequest, tmpFile: string, deps: OpenDeps): Promise<Response | Obtained> {
  const ref: SourceRef = toSourceRef(body);
  const key = sourceCacheKey(ref) ?? "";
  // Local-first (ADR 0032): en osynkad lokal ändring är auktoritativ tills den
  // synkats → öppna den i st.f. att hämta serverns (ännu) gamla version. Basen
  // hålls redan av kön (den väntande posten) → ingen download-version här.
  const local = deps.pendingBytes ? await deps.pendingBytes(ref) : null;
  if (local) {
    await writeFile(tmpFile, local);
    log(`local-first: öppnar osynkad lokal version av ${body.fileName}`);
    return {};
  }
  let dl: SourceBytes;
  try {
    dl = await deps.download(ref, body.authHeader);
  } catch (err) {
    const fallback = await downloadFailureFallback(body, tmpFile, key, deps, err);
    return fallback ?? {}; // null = återställd offline (ingen känd version)
  }
  await writeFile(tmpFile, dl.bytes);
  await cacheBytes(deps, key, dl.bytes, body.fileName);
  return dl.version !== undefined ? { version: dl.version } : {};
}

/** Nedladdning misslyckades → öppna cachad kopia om möjligt (offline), annars 502. */
async function downloadFailureFallback(
  body: HelperOpenRequest, tmpFile: string, key: string, deps: OpenDeps, err: unknown,
): Promise<Response | null> {
  log(`/open hämtning misslyckades (${body.fileName}, key=${key}): ${errMsg(err)}`);
  if (body.document) deps.onDocumentError?.(body.document, err, body.authHeader);
  if (deps.restore && key && (await deps.restore(key, tmpFile))) {
    log(`offline: öppnar cachad kopia av ${body.fileName}`);
    return null;
  }
  return textError(502, `download failed: ${errMsg(err)}`);
}

/** Cacha bytsen durabelt (best-effort; ett cache-fel får aldrig fälla öppningen). */
async function cacheBytes(deps: OpenDeps, key: string, bytes: Uint8Array, fileName: string): Promise<void> {
  if (!deps.persist || !key) return;
  try {
    await deps.persist(key, bytes, fileName);
  } catch (err) {
    log(`content-cache misslyckades (${fileName}): ${errMsg(err)}`);
  }
}

/** Kör ett IO-steg; null vid framgång, annars en fel-Response. */
async function tryStep(fn: () => Promise<void>, status: number, label: string): Promise<Response | null> {
  try {
    await fn();
    return null;
  } catch (err) {
    return textError(status, `${label}: ${errMsg(err)}`);
  }
}

function startWatchIfNeeded(body: HelperOpenRequest, tmpFile: string, deps: OpenDeps, baseVersion: number | undefined, timeoutMs: number): void {
  // Write-back-mål: tRPC-dokument (server, ADR 0031) ELLER PUT-URL (demo). Server-
  // målet bär basversionen (ADR 0033 §1) som kön versionskollar uploaden mot.
  const target: UploadTarget | null = body.document
    ? { document: body.document, ...(baseVersion !== undefined ? { baseVersion } : {}) }
    : body.uploadUrl
      ? { uploadUrl: body.uploadUrl }
      : null;
  if (!target) return;
  deps.startWatch(tmpFile, target, body.authHeader, timeoutMs);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function uploadFile(path: string, uploadUrl: string, authHeader: string | undefined): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
  if (authHeader) headers.Authorization = authHeader;
  const resp = await fetch(uploadUrl, { method: "PUT", headers, body: new Blob([new Uint8Array(await readFile(path))]) });
  if (resp.status >= 400) throw new Error(`upload HTTP ${resp.status}`);
}

/**
 * Ladda upp en sparad fil till sitt mål (ADR 0031): server-tier via tRPC
 * `document.uploadContent`, demo via PUT. Default-upload när ingen durabel kö
 * är wirad (annars köas via `enqueueSavedFile`).
 */
export async function uploadSavedFile(path: string, target: UploadTarget, authHeader: string | undefined): Promise<void> {
  if (target.document) {
    const bytes = new Uint8Array(await readFile(path));
    // Direkt-uppladdning (ingen durabel kö wirad) — versionskolla ändå (ADR 0033).
    const result = await uploadViaTrpc(target.document, bytes, target.baseVersion, authHeader !== undefined ? { authHeader } : {});
    if (result.status === "conflict") throw new Error("versions-konflikt (server gått förbi)");
    return;
  }
  if (!target.uploadUrl) throw new Error("inget upload-mål");
  await uploadFile(path, target.uploadUrl, authHeader);
}

/**
 * Cacha nedladdade bytes durabelt (ADR 0028 §3, läs-sidan): efter en lyckad
 * nedladdning sparas bytsen content-adresserat så samma dokument kan öppnas
 * igen OFFLINE. Wiras in som `OpenDeps.persist` i `main`.
 */
export async function persistDownloaded(
  store: ContentStore,
  cacheKey: string,
  bytes: Uint8Array,
  fileName: string,
): Promise<void> {
  await store.store(cacheKey, bytes, fileName);
}

/**
 * Återställ cachade bytes till `path` (ADR 0028 §3): när nedladdning misslyckas
 * (offline) och en tidigare cachad kopia finns skrivs den ut så dokumentet kan
 * öppnas ändå. Returnerar false om inget cachat finns. Wiras in som
 * `OpenDeps.restore` i `main`.
 */
export async function restoreCached(store: ContentStore, downloadUrl: string, path: string): Promise<boolean> {
  const bytes = await store.load(downloadUrl);
  if (bytes === null) return false;
  await writeFile(path, bytes);
  return true;
}

/**
 * Offline-first save (ADR 0028 §3): läs de sparade bytsen och KÖA dem
 * durabelt i stället för att PUT:a direkt. Bytsen ligger då säkert på disk
 * och kön dränerar autonomt — en save kan aldrig tappas offline/vid krasch.
 * Wiras in som watch-loopens `upload`-dep i `main` (queueBackedOnOpen).
 */
export async function enqueueSavedFile(
  queue: UploadQueue,
  path: string,
  target: UploadTarget,
  authHeader: string | undefined,
): Promise<void> {
  const bytes = new Uint8Array(await readFile(path));
  await queue.enqueue({
    ...(target.document ? { document: target.document } : {}),
    ...(target.uploadUrl !== undefined ? { uploadUrl: target.uploadUrl } : {}),
    fileName: basename(path),
    bytes,
    ...(authHeader !== undefined ? { authHeader } : {}),
    ...(target.baseVersion !== undefined ? { baseVersion: target.baseVersion } : {}),
  });
}

/**
 * Injicerbara beroenden för watch-loopen (SOLID): klocka + sleep + IO så
 * loopen kan testas deterministiskt utan riktig tid/fs/nät.
 */
export interface WatchDeps {
  statMtime: (path: string) => Promise<number | null>;
  upload: (path: string, target: UploadTarget, authHeader: string | undefined) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export const defaultWatchDeps: WatchDeps = {
  statMtime,
  upload: uploadSavedFile,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

/**
 * Pollar filens mtime och laddar upp nya bytes (tRPC/PUT) vid varje save.
 * Stänger efter timeout utan aktivitet; varje save förlänger deadline.
 */
export function watchAndUpload(
  path: string,
  target: UploadTarget,
  authHeader: string | undefined,
  timeoutMs: number,
  deps: WatchDeps = defaultWatchDeps,
): void {
  void runWatch(path, target, authHeader, timeoutMs, deps);
}

export async function runWatch(
  path: string,
  target: UploadTarget,
  authHeader: string | undefined,
  timeoutMs: number,
  deps: WatchDeps,
): Promise<void> {
  let lastMtime = (await deps.statMtime(path)) ?? 0;
  if (lastMtime === 0) return; // filen försvann innan watch hann starta
  let deadline = deps.now() + timeoutMs;

  for (;;) {
    await deps.sleep(POLL_INTERVAL_MS);
    if (deps.now() > deadline) {
      log(`watch timeout: ${path}`);
      return;
    }
    const mtime = await deps.statMtime(path);
    if (mtime === null || mtime <= lastMtime) continue;
    try {
      await deps.upload(path, target, authHeader);
      log(`uploaded changes: ${path}`);
      lastMtime = mtime;
      deadline = deps.now() + timeoutMs; // aktivitet → förläng
    } catch (err) {
      log(`upload failed (${path}): ${errMsg(err)}`);
    }
  }
}

async function statMtime(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}
