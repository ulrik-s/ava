/**
 * ava-helper — liten localhost-bryggar-app som låter AVA-webbapparna
 * öppna dokument i native-editorer (PDF Gear, Word, Preview …) och synka
 * tillbaka ändringarna, samt öppna mail-appen med en bilaga.
 *
 * Designprinciper (oförändrade från Go-versionen):
 *   - Tier-agnostisk: helpern vet inget om AVA:s backend (git/Postgres).
 *   - Localhost-only: lyssnar på 127.0.0.1:48761.
 *   - CORS-whitelist mot AVA:s origins.
 *   - Self-update mot GitHub releases; exit 0 efter uppdatering →
 *     service-runnern startar om med nya bytsen.
 *
 * Byggs till en fristående binär med `bun build --compile` (se build.ts),
 * delar protokoll-typer med webbappen via @/lib/shared/helper/protocol (#78).
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, copyFileSync, chmodSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { HELPER_HTTPS_PORT, HELPER_PORT, type HelperDocumentRef } from "@/lib/shared/helper/protocol";
import { serveFetchHandler } from "@/lib/shared/http/node-http-adapter";

import { OriginGate, tokenOnlyToApprovedServers, type ConfirmOrigin, type ServerAuth } from "./allowed-origins.ts";
import { buildAuthHeaderProvider } from "./auth/auth-provider.ts";
import { defaultLoginDeps, loginConfigFromEnv, runLogin, type LoginConfig } from "./auth/login.ts";
import { selectTokenStore, type TokenStore } from "./auth/token-store.ts";
import { handleConfig } from "./config-endpoint.ts";
import { ContentStore, resolveCacheTtlMs } from "./content-store.ts";
import { fetchAndCacheContent, handleContent } from "./content.ts";
import {
  acquireLeaseViaTrpc,
  fetchSourceBytes,
  releaseLeaseViaTrpc,
  renewLeaseViaTrpc,
  serverUrlOf,
  sourceCacheKey,
  type FetchSourceDeps,
} from "./document-source.ts";
import { createHelperErrorReporter, fileErrorBuffer, recordProcessErrors, type HelperErrorReporter } from "./error-reports.ts";
import { envWithConfig, loadHelperConfig, saveHelperConfig } from "./helper-config.ts";
import { installService, uninstallService, type InstallDeps } from "./install.ts";
import { defaultLeaseTimers, startLeaseHeartbeat } from "./lease-session.ts";
import { initLog, log } from "./log.ts";
import {
  defaultOpenDeps,
  defaultWatchDeps,
  enqueueSavedFile,
  handleOpen,
  persistDownloaded,
  restoreCached,
  watchAndUpload,
  type OpenDeps,
} from "./open.ts";
import { dataDir } from "./paths.ts";
import { currentPlatform } from "./platform/runtime.ts";
import { defaultQueueDeps, UploadQueue } from "./queue.ts";
import { createHandler } from "./server.ts";
import { loadOrCreateTls } from "./tls/certs.ts";
import { installCaTrust, isCaTrusted, removeCaTrust, type TrustResult } from "./tls/trust.ts";
import { checkForUpdate, createUpdateTracker, runUpdateLoop, type LoopConfig, type UpdateCheckConfig, type UpdateStatus } from "./update.ts";
import { VERSION } from "./version.ts";

function extraOrigins(): string[] {
  return (process.env.AVA_HELPER_ORIGINS ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");
}

/** Lyssningsport: AVA_HELPER_PORT om satt (e2e-test/ops), annars default. */
function listenPort(): number {
  const p = Number(process.env.AVA_HELPER_PORT);
  return Number.isInteger(p) && p > 0 ? p : HELPER_PORT;
}

function httpsPort(): number {
  const p = Number(process.env.AVA_HELPER_HTTPS_PORT);
  return Number.isInteger(p) && p > 0 ? p : HELPER_HTTPS_PORT;
}

/** Sökväg till helperns lokala CA (skapas om den saknas); null utan data-dir. */
function localCaPath(dir: string | null = dataDir()): string | null {
  if (dir === null) return null;
  const tlsDir = join(dir, "tls");
  loadOrCreateTls(tlsDir); // säkerställ att CA finns
  return join(tlsDir, "ca.pem");
}

/**
 * Safari (#1149) blockerar http-anrop till helpern från en https-sida, så
 * webbappen måste nå den över https://localhost — med ett certifikat macOS
 * litar på. `unsupported` = inte macOS eller ingen data-dir (behövs inte / går inte).
 */
export function caTrustStatus(): "trusted" | "untrusted" | "unsupported" {
  const caPath = localCaPath();
  const trusted = caPath === null ? null : isCaTrusted(caPath);
  if (trusted === null) return "unsupported";
  return trusted ? "trusted" : "untrusted";
}

/** Lägg helperns CA i användarens nyckelring (macOS frågar efter lösenordet). */
export function trustLocalCa(): TrustResult {
  const caPath = localCaPath();
  return caPath === null ? { ok: false, skipped: true, reason: "ingen data-dir" } : installCaTrust(caPath);
}

/** `--install-trust` / `--uninstall-trust`: lägg/ta bort CA i macOS-keychain. */
function handleTrust(action: "install" | "uninstall"): void {
  const caPath = localCaPath();
  if (caPath === null) {
    process.stderr.write("ingen data-dir tillgänglig\n");
    process.exitCode = 1;
    return;
  }
  const res = action === "install" ? installCaTrust(caPath) : removeCaTrust(caPath);
  const label = `CA-trust ${action}`;
  process.stdout.write(
    res.skipped ? `${label}: hoppad (${res.reason ?? ""})\n` : `${label}: ${res.ok ? "ok" : "misslyckades"}\n`,
  );
  if (!res.ok && !res.skipped) process.exitCode = 1;
}

/** Riktiga OS-/fs-deps för self-install (#86). */
function installDeps(): InstallDeps {
  return {
    mkdirp: (dir) => mkdirSync(dir, { recursive: true }),
    copyFile: (from, to) => copyFileSync(from, to),
    chmodExec: (path) => chmodSync(path, 0o755),
    writeFile: (path, content) => writeFileSync(path, content, "utf8"),
    run: (cmd, args) => { spawnSync(cmd, args, { stdio: "inherit" }); },
    installTrust: () => handleTrust("install"),
    log: (msg) => process.stdout.write(`${msg}\n`),
  };
}

/** `--install` / `--uninstall`: registrera/avregistrera helpern som user-service. */
function handleInstall(action: "install" | "uninstall"): void {
  const ok =
    action === "install"
      ? installService(currentPlatform(), homedir(), process.execPath, installDeps())
      : uninstallService(currentPlatform(), homedir(), installDeps());
  if (!ok) process.exitCode = 1;
}

type Handler = (req: Request) => Promise<Response>;

/**
 * Starta HTTPS parallellt med HTTP (ADR 0006). Genererar/laddar lokalt TLS-
 * material i data-dir. Returnerar undefined om data-dir saknas eller TLS
 * inte kan startas — HTTP fortsätter ändå (Chromium/Firefox behöver inte HTTPS).
 */
function startHttpsServer(
  handler: Handler, dir: string | null, port: number, onStartError: (err: unknown) => void,
): ReturnType<typeof serveFetchHandler> | undefined {
  if (dir === null) {
    log("ingen data-dir → hoppar över HTTPS (endast HTTP)");
    return undefined;
  }
  try {
    const tls = loadOrCreateTls(join(dir, "tls"));
    const server = serveFetchHandler(handler, {
      port,
      hostname: "127.0.0.1",
      tls: { cert: tls.leaf.cert, key: tls.leaf.key },
      onError: (err) => { log(`HTTPS-server-fel (fortsätter med HTTP): ${err.message}`); onStartError(err); },
    });
    log(`ava-helper HTTPS på localhost:${port}`);
    return server;
  } catch (err) {
    log(`HTTPS-start misslyckades (fortsätter med HTTP): ${String(err)}`);
    onStartError(err);
    return undefined;
  }
}

/** Repo + tagg-filter för update-kontrollen (helpern byggs till varje `v*`-release). */
function updateCheckConfig(): UpdateCheckConfig {
  return { currentVersion: VERSION, repo: "ulrik-s/ava", tagFilter: "v" };
}

/** Bakgrundskollen: daglig, 5 min efter start. */
const UPDATE_LOOP: LoopConfig = { checkIntervalMs: 24 * 60 * 60_000, initialDelayMs: 5 * 60_000 };

/**
 * `/open`-hanterare som gör dokument-livscykeln offline-first (ADR 0028 §3):
 * watch-loopen ENQUEUE:ar varje save i den durabla kön (i st.f. direkt-PUT),
 * nedladdade bytes cachas content-adresserat (persist) och en cachad kopia
 * återställs (restore) om nedladdning misslyckas offline.
 */
/** Färsk `Authorization`-header från helperns OIDC-token, eller undefined. */
type AuthHeaderProvider = () => Promise<string | undefined>;

/** Ett dokumentfel till felloggen (#2343). */
type DocumentErrorSink = NonNullable<OpenDeps["onDocumentError"]>;

export function queueBackedOnOpen(
  queue: UploadQueue, content: ContentStore, authHeader?: ServerAuth, onDocumentError?: DocumentErrorSink,
): (req: Request) => Promise<Response> {
  // Browserns authHeader först; annars helperns egen OIDC-token (autonom, ADR 0028 §2),
  // och den bara till en godkänd AVA-server (#1838).
  const fallback = async (browserAuth: string | undefined, target: string): Promise<string | undefined> =>
    browserAuth ?? (authHeader ? await authHeader(target) : undefined);
  // Lease-anrop måste bära samma färska token som download/upload (autonom).
  const leaseDeps = async (browserAuth: string | undefined, document: HelperDocumentRef): Promise<FetchSourceDeps> => {
    const auth = await fallback(browserAuth, document.trpcUrl);
    return auth !== undefined ? { authHeader: auth } : {};
  };
  const deps: OpenDeps = {
    ...defaultOpenDeps,
    ...(onDocumentError ? { onDocumentError } : {}),
    // Local-first (ADR 0032): osynkad lokal ändring i kön slår serverns version.
    pendingBytes: (ref) => queue.peekByKey(sourceCacheKey(ref) ?? ""),
    download: async (ref, browserAuth) => {
      const auth = await fallback(browserAuth, serverUrlOf(ref));
      return fetchSourceBytes(ref, auth !== undefined ? { authHeader: auth } : {});
    },
    startWatch: (path, target, authHeaderArg, timeoutMs) =>
      watchAndUpload(path, target, authHeaderArg, timeoutMs, {
        ...defaultWatchDeps,
        upload: (p, t, auth) => enqueueSavedFile(queue, p, t, auth),
      }),
    persist: (cacheKey, bytes, fileName) => persistDownloaded(content, cacheKey, bytes, fileName),
    restore: (cacheKey, path) => restoreCached(content, cacheKey, path),
    // Lease (ADR 0033 §2/§4): ta vid öppning, förnya/släpp med färsk token.
    acquireLease: async (document, browserAuth) => acquireLeaseViaTrpc(document, await leaseDeps(browserAuth, document)),
    startLeaseHeartbeat: (document, browserAuth, timeoutMs) =>
      startLeaseHeartbeat(
        {
          renew: async () => renewLeaseViaTrpc(document, await leaseDeps(browserAuth, document)),
          release: async () => releaseLeaseViaTrpc(document, await leaseDeps(browserAuth, document)),
          ...defaultLeaseTimers,
        },
        timeoutMs,
      ),
  };
  return (req) => handleOpen(req, deps);
}

/** De durabla lagren (kö + content) när data-dir finns. */
interface Stores {
  queue: UploadQueue;
  content: ContentStore;
}

/** Skapa + återställ kön + content-lagret (om data-dir finns) och starta dränerings-loopen. */
/**
 * Auth-header-provider som alltid finns men byggs om vid `reload()` — så en
 * config som webbappen pushar efter start (ADR 0029) tar effekt direkt.
 * Utan config ger den `undefined` (samma som förr: ingen Bearer).
 */
export function reloadableAuth(
  resolve: () => LoginConfig | null,
  tokenStore: TokenStore,
  build: (cfg: LoginConfig, store: TokenStore) => AuthHeaderProvider = buildAuthHeaderProvider,
): { provider: AuthHeaderProvider; reload: () => void } {
  let current: AuthHeaderProvider | undefined;
  const reload = (): void => {
    const cfg = resolve();
    current = cfg ? build(cfg, tokenStore) : undefined;
  };
  reload();
  return { provider: async () => (current ? current() : undefined), reload };
}

function startStores(dir: string | null, signal: AbortSignal, authHeader: ServerAuth, onDocumentError: DocumentErrorSink): Stores | undefined {
  if (dir === null) {
    log("ingen data-dir → durabla lager inaktiverade (direkt-upload, ingen offline-cache)");
    return undefined;
  }
  // Kön får token-providern → drar färsk Bearer vid varje upload-försök (ADR 0028 §2).
  const queue = new UploadQueue(join(dir, "queue"), { ...defaultQueueDeps, onDocumentError }, authHeader);
  void queue.recover().then(() => queue.startDrainLoop(signal));
  const content = new ContentStore(join(dir, "content"));
  content.startEvictionLoop(signal, resolveCacheTtlMs(process.env.AVA_HELPER_CACHE_TTL_DAYS));
  return { queue, content };
}

export interface EngineOpts {
  /** Fråga användaren om en okänd webbplats får använda helpern (skalets dialog, #1149).
   *  Utelämnad (headless) → ingen fråga; bara localhost/demon/AVA_HELPER_ORIGINS. */
  confirmOrigin?: ConfirmOrigin;
  /** Lyssningsport (default `AVA_HELPER_PORT`/48761). */
  port?: number;
  /** HTTPS-port (default `AVA_HELPER_HTTPS_PORT`/48762). */
  httpsPort?: number;
  /** Data-dir-override (default OS-dir). Sätts i test för hermetik. */
  dataDir?: string | null;
  /** Loggkatalog (default OS-dir; null = ingen fil). Sätts i test för hermetik. */
  logDir?: string | null;
}

export interface EngineHandle {
  port: number;
  stop: () => void;
  /** Uppdateringskollens status (pågår, senaste utfall, ev. notis). Läses av skalet. */
  updateStatus: () => UpdateStatus;
  /** Kör en omedelbar uppdaterings-kontroll (menyval "Sök efter uppdatering"). */
  checkForUpdate: () => Promise<UpdateStatus>;
  /** Finns sparade inloggningsuppgifter? (statusfönstret) */
  isLoggedIn: () => Promise<boolean>;
  /** Felloggens rapportör (#2343); entryn kopplar processfelen hit. */
  errors: HelperErrorReporter;
}

/**
 * Starta motorn: HTTP(S)-servrar + durabla lager + handlers + OIDC-auth.
 * Återanvänds av CLI-/headless-entryn OCH Electron-skalet (ADR 0030) — all
 * logik bor här, inte i Electron, så motorn kan köras + debuggas headless.
 */
export function startEngine(opts: EngineOpts = {}): EngineHandle {
  const port = opts.port ?? listenPort();
  const hsPort = opts.httpsPort ?? httpsPort();
  const dir = opts.dataDir !== undefined ? opts.dataDir : dataDir();
  // Motorn initierar loggfilen själv (#1161): Electron-skalet anropar bara
  // startEngine, och utan detta skrev appen aldrig någon logg hos användaren.
  if (opts.logDir !== undefined) initLog(opts.logDir);
  else initLog();
  log(`ava-helper ${VERSION} startar på 127.0.0.1:${port}`);

  const abort = new AbortController();
  // Helperns egen OIDC-auth (om parad/konfigurerad) → autonom Bearer mot servern.
  // Byggs om när webbappen pushar ny config (#1149) — förr krävdes omstart.
  const tokenStore = selectTokenStore(currentPlatform(), dir, { tokenFile: process.env.AVA_HELPER_TOKEN_FILE });
  const auth = reloadableAuth(() => loginConfigFromEnv(helperEnvFor(dir)), tokenStore);
  const origins = new OriginGate(dir, opts.confirmOrigin);
  // EN lista för både anropsgrinden och vart helperns token får skickas (#1838).
  const extra = extraOrigins();
  const allowedOrigins = (): string[] => [...extra, ...origins.list()];
  const authHeader = tokenOnlyToApprovedServers(auth.provider, allowedOrigins);
  // Felloggen (#2343): dokumentfel till dokumentets server, övriga via filbufferten.
  const errors = createHelperErrorReporter({ storage: fileErrorBuffer(dir), approved: allowedOrigins, serverAuth: authHeader });
  const reportDocument: DocumentErrorSink = (document, err, auth) => { void errors.reportDocument(document, err, auth); };
  const reportStart = (err: unknown): void => { errors.report(err, "helper.start"); };

  // Uppdaterings-notis (ADR 0030 §2): daglig koll i bakgrunden + on-demand via
  // `/check-update` (web-appen) och skalets "Sök efter uppdatering". Ingen
  // self-replace — bara senaste status som skalet visar i menyraden.
  const updates = createUpdateTracker(() => checkForUpdate(updateCheckConfig()), undefined, (err) => errors.report(err, "helper.update"));
  void runUpdateLoop(UPDATE_LOOP, updates.check, abort.signal);

  const stores = startStores(dir, abort.signal, authHeader, reportDocument);
  const handler = createHandler({
    version: VERSION,
    approvedOrigins: allowedOrigins,
    onUnknownOrigin: (origin) => origins.onUnknown(origin),
    onApprovedCall: (origin) => { void errors.flushTo(origin); },
    onCheckUpdate: () => { void updates.check(); },
    updateAvailable: () => updates.status().notice !== null,
    // Auto-konfigurering från web-appen (ADR 0029) — alltid på (skriver helper-config.json).
    onConfig: (req: Request) => handleConfig(req, {
      save: (input) => {
        const saved = saveHelperConfig(dir, input);
        if (saved) auth.reload();
        return saved;
      },
    }),
    ...(stores
      ? {
          onOpen: queueBackedOnOpen(stores.queue, stores.content, authHeader, reportDocument),
          onStatus: () => stores.queue.snapshot(),
          onContent: (req: Request) =>
            handleContent(req, {
              pending: (cacheKey) => stores.queue.peekByKey(cacheKey),
              load: (cacheKey) => stores.content.load(cacheKey),
              fetchAndCache: async (ref, cacheKey, auth, fileName) =>
                fetchAndCacheContent(stores.content, ref, cacheKey, auth ?? (await authHeader(serverUrlOf(ref))), fileName),
            }),
        }
      : {}),
  });

  const httpServer = serveFetchHandler(handler, {
    port,
    hostname: "127.0.0.1",
    onError: (err) => { log(`HTTP-server-fel: ${err.message}`); reportStart(err); },
  });
  const httpsServer = startHttpsServer(handler, dir, hsPort, reportStart);
  return {
    port,
    stop: () => { abort.abort(); httpServer.close(); httpsServer?.close(); },
    updateStatus: updates.status,
    checkForUpdate: updates.check,
    isLoggedIn: () => tokenStore.load().then((t) => t !== null, () => false),
    errors,
  };
}

/** Env överlagrad med config-filen — så config funkar för en GUI-app som inte
 *  ärver shell-env (ADR 0029). */
function helperEnvFor(dir: string | null): Record<string, string | undefined> {
  return envWithConfig(process.env, loadHelperConfig(dir));
}
function helperEnv(): Record<string, string | undefined> {
  return helperEnvFor(dataDir());
}

/**
 * Lös ut helperns OIDC-login-config ur env + helper-config.json (ADR 0029/0030).
 * Återanvänds av Electron-skalets "Logga in…"-meny som kör `runLogin` IN-PROCESS
 * (ingen child-process längre) och visar ett ev. fel i en dialog. `null` =
 * ingen server konfigurerad ännu.
 */
export function resolveLoginConfig(): LoginConfig | null {
  return loginConfigFromEnv(helperEnv());
}

async function handleLogin(): Promise<void> {
  const cfg = loginConfigFromEnv(helperEnv());
  if (!cfg) {
    process.stderr.write(
      "Ingen server konfigurerad. Sätt AVA_OIDC_ISSUER, eller skapa helper-config.json " +
        "(t.ex. {\"oidcIssuer\":\"http://localhost:8089/realms/ava\"}) i AVA:s data-katalog.\n",
    );
    process.exitCode = 1;
    return;
  }
  try {
    // Samma store-val som motorn (main vs login måste vara överens om var
    // tokens bor — keychain på macOS, annars fil/headless).
    const store = selectTokenStore(currentPlatform(), dataDir(), { tokenFile: process.env.AVA_HELPER_TOKEN_FILE });
    await runLogin(cfg, { ...defaultLoginDeps(), store });
    process.stdout.write("Inloggning klar — helpern är parad.\n");
  } catch (err) {
    process.stderr.write(`Inloggning misslyckades: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}

/** Hantera engångs-CLI-flaggor; returnerar true om en flagga togs (main avslutar). */
function runCliFlag(argv: readonly string[]): boolean {
  if (argv.includes("--version")) { process.stdout.write(`${VERSION}\n`); return true; }
  if (argv.includes("--login")) { void handleLogin(); return true; }
  if (argv.includes("--install-trust")) { handleTrust("install"); return true; }
  if (argv.includes("--uninstall-trust")) { handleTrust("uninstall"); return true; }
  if (argv.includes("--install")) { handleInstall("install"); return true; }
  if (argv.includes("--uninstall")) { handleInstall("uninstall"); return true; }
  return false;
}

function main(): void {
  if (runCliFlag(process.argv)) return;

  const engine = startEngine();
  recordProcessErrors(process, engine.errors);
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      log(`${sig} — avslutar`);
      engine.stop();
      process.exit(0);
    });
  }
}

// Bara när filen körs som entry (inte vid import från test/Electron-skal).
if (import.meta.main) main();
