/**
 * `createServerContext` — server-first-runtimens tRPC-`Context` (#410, ADR 0016).
 *
 * Bygger en `Context` per HTTP-request mot Postgres-backenden:
 *   1. Verifierar principalen SERVER-SIDE ur oauth2-proxy:s forwarded headers
 *      ({@link forwardedClaims}) mot byråns allowlist (`OidcAuthProvider`,
 *      ADR 0009). Ingen självdeklarerad principal — till skillnad från
 *      git/demo-vägen (ADR 0001/0016 §gränskontrakt punkt 4).
 *   2. Exponerar de typade Drizzle-repositoryn (ADR 0020) via `ctx.repos`.
 *
 * `orgProcedure`/`protectedProcedure` (trpc-core) enforce:as därmed server-side:
 * saknad/okänd identitet → `principal=null` → `UNAUTHORIZED`.
 *
 * `ctx.dataStore`: efter ADR 0020 läser routrarna ALL data via `ctx.repos`.
 * Det enda som rör `ctx.dataStore` är emit-helpern (`events/emit.ts`). Postgres-
 * backad event-logg hör till change-log-arbetet (ADR 0017/#408, ej byggt) →
 * en sink vars `emit` kastar ett `ReadOnlyError`-namngivet fel som `safeEmit`
 * sväljer tyst (precis som demo/git-vägen). Byts mot en Drizzle-logg vid #408.
 */

import type { AllowlistedUser } from "@/lib/server/auth/oidc-auth-provider";
import { OidcAuthProvider } from "@/lib/server/auth/oidc-auth-provider";
import { backupDirsFromEnv } from "@/lib/server/backup/fs-backup-store";
import { buildContext } from "@/lib/server/build-context";
import type { IEventLog } from "@/lib/server/data-store/IDataStore";
import type { AvaEvent, EmitInput, EventFilter } from "@/lib/server/events/schema";
import type { ErrorLogStore } from "@/lib/server/observability/error-log-store";
import type { IPorts } from "@/lib/server/ports";
import type { Repositories } from "@/lib/server/repositories/repositories";
import type { ProcedureReplayer } from "@/lib/server/sync/procedure-replayer";
import type { SyncDeviceStore } from "@/lib/server/sync/sync-device-store";
import type { SyncStore } from "@/lib/server/sync/sync-store";
import type { Context } from "@/lib/server/trpc-core";
import type { AuthFailure } from "@/lib/shared/auth-failure";
import type { Capabilities } from "@/lib/shared/capabilities";
import { requestIdFrom } from "@/lib/shared/observability/request-id";
import { asId } from "@/lib/shared/schemas/ids";
import type { User } from "@/lib/shared/schemas/user";
import { feedbackConfigFromEnv } from "../feedback/github-feedback-sink";
import { verifyBearerToken, type BearerVerification, type BearerVerifyConfig } from "./bearer-claims";
import { forwardedClaims, type ForwardedHeaderNames } from "./forwarded-claims";
import { IDENTITY_TOKEN_HEADER, type IdentityConfig } from "./verified-identity";

/**
 * Serverns annonserade kapabiliteter (ADR 0027) — vad DENNA deploy faktiskt kan.
 * sync/jobs/oidc är alltid på server-side; `llm` gate:as på att en LLM-endpoint
 * är konfigurerad och `backup` på att backupkatalogerna är monterade (annars döljer klienten AI-affordanser, lika konsekvent som
 * demon); ledger/mailSync annonseras tillgängliga (per-byrå-koppling sker sen).
 */
export function serverCapabilities(): Capabilities {
  const llm = Boolean(process.env.AVA_LLM_ENDPOINT ?? process.env.AVA_LLM_MODEL);
  // Backup på begäran (#1431): bara när backupkatalogerna är monterade.
  const backup = backupDirsFromEnv() !== null;
  // Förfrågningar till intag-repot: bara med token + repo.
  const feedback = feedbackConfigFromEnv() !== null;
  // "Nytt i AVA" (#2010): kodrepots releaser är publika, så servern kan alltid läsa dem.
  return { sync: true, jobs: true, oidc: true, ledger: true, mailSync: true, llm, backup, feedback, releaseNotes: true };
}

/**
 * Event-sink för server-first innan change-loggen byggts (ADR 0017/#408).
 * `name = "ReadOnlyError"` är kontraktet `safeEmit` (events/emit.ts) matchar på
 * för att svälja felet tyst — håll det i synk om felnamnet ändras där.
 */
class EventLogNotBuiltError extends Error {
  constructor() {
    super("Server-first event-logg är inte byggd än (ADR 0017/#408).");
    this.name = "ReadOnlyError";
  }
}

/**
 * Read-only event-logg (full `IEventLog`): `emit` no-op:ar via ReadOnlyError,
 * `query` ger [], `iterate` ger en tom ström, `onNewEvent` en no-op-avregistrering.
 * Routrarna rör bara `.events` på `ctx.dataStore` (allt annat via ctx.repos, ADR 0020),
 * så `ctx.dataStore` är typad `Pick<IDataStore, "events">` och behöver ingen full store.
 */
export const serverFirstEventLog: IEventLog = {
  emit(_input: EmitInput): Promise<AvaEvent> {
    return Promise.reject(new EventLogNotBuiltError());
  },
  query(_filter?: EventFilter): Promise<AvaEvent[]> {
    return Promise.resolve([]);
  },
  async *iterate(_filter?: EventFilter): AsyncIterable<AvaEvent> {
    // Tom ström — inga events innan change-loggen byggts (#408).
  },
  onNewEvent(): () => void {
    return () => {};
  },
};

export interface ServerContextDeps {
  /** Typade Drizzle-repositoryn (ADR 0020) för den auktoritativa Postgres-db:n. */
  repos: Repositories;
  /** Server-side ports (mail/sök/etc). */
  ports: IPorts;
  /**
   * Byråns org (single-org server-MVP, ADR 0016). Avgränsar allowlisten
   * principal-resolvern matchar claims mot.
   */
  organizationId: string;
  /** Override av forwarded-header-namn (default oauth2-proxy `X-Auth-Request-*`). */
  headerNames?: ForwardedHeaderNames;
  /** Server-sidans delta-sync-port (ADR 0017) — driver `sync`-routern. */
  sync?: SyncStore;
  /** Kör om köade procedur-anrop (#1265, ADR 0037) — driver `sync.replay`. */
  replayer?: ProcedureReplayer;
  /** Synkläget per enhet (#1267) — driver `sync.reportDevice` och `sync.devices`. */
  syncDevices?: SyncDeviceStore;
  /** Felloggen (#2340, ADR 0043). Bara server-first-runtimen. */
  errorLog?: ErrorLogStore;
  /**
   * Bearer-JWT-verifiering (ADR 0028/0013) för klienter utan OIDC-cookie
   * (helper, Office-add-in). Utelämnad → bara cookie-vägen (oförändrat).
   */
  bearer?: BearerVerifyConfig;
  /**
   * Identitetsläget (#1256). `verified` → proxyns headers ignoreras; bara en
   * signerad token (proxyns ID-token eller klientens Bearer) godtas.
   * Utelämnad → `forwarded` (oförändrat).
   */
  identity?: IdentityConfig;
}

/** Mappa en allowlist-rad ur full `User` → den delmängd `OidcAuthProvider` behöver. */
function toAllowlist(users: readonly User[]): AllowlistedUser[] {
  return users.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    organizationId: u.organizationId,
    oidcSubject: u.oidcSubject ?? null,
    oidcIssuer: u.oidcIssuer ?? null,
    active: u.active ?? true,
  }));
}

/** Klientens egen Bearer (helper/add-in), om den vägen är konfigurerad. */
function clientBearer(headers: Headers, config: BearerVerifyConfig | undefined): Promise<BearerVerification> {
  return config ? verifyBearerToken(headers.get("authorization"), config) : Promise.resolve({ kind: "missing" });
}

/** Proxyns token gick ut och klienten hade ingen egen som gällde → säg att den gick ut (#1351). */
function preferExpired(proxied: BearerVerification, own: BearerVerification): BearerVerification {
  return proxied.kind === "expired" && own.kind !== "verified" ? proxied : own;
}

/**
 * Vem är det? `forwarded`: proxyns headers, annars Bearer. `verified` (#1256):
 * bara signerade tokens — proxyns ID-token, annars klientens egen Bearer.
 */
async function identityFor(headers: Headers, deps: ServerContextDeps): Promise<BearerVerification> {
  if (deps.identity?.mode !== "verified") {
    const forwarded = forwardedClaims(headers, deps.headerNames);
    return forwarded ? { kind: "verified", claims: forwarded } : clientBearer(headers, deps.bearer);
  }
  const proxied = await verifyBearerToken(headers.get(IDENTITY_TOKEN_HEADER), deps.identity.verify);
  return proxied.kind === "verified" ? proxied : preferExpired(proxied, await clientBearer(headers, deps.bearer));
}

/** Varför ingen principal (#1351): utgången token, ingen identitet, eller ett konto som inte är aktivt. */
function authFailureFor(identity: BearerVerification): AuthFailure {
  if (identity.kind === "verified") return "account-inactive";
  return identity.kind === "expired" ? "token-expired" : "no-identity";
}

/** Serverns egna portar på kontexten, de som är satta (#1267, #2340). */
function serverPorts(deps: ServerContextDeps): Pick<Context, "syncDevices" | "errorLog"> {
  return {
    ...(deps.syncDevices ? { syncDevices: deps.syncDevices } : {}),
    ...(deps.errorLog ? { errorLog: deps.errorLog } : {}),
  };
}

/** Bygg en server-first-`Context` för en inkommande HTTP-request. */
export async function createServerContext(req: Request, deps: ServerContextDeps): Promise<Context> {
  // Cookie-vägen (oauth2-proxy forwarded headers) först; annars Bearer-JWT
  // (helper/add-in) om konfigurerad. Båda → samma OidcClaims → samma allowlist.
  const identity = await identityFor(req.headers, deps);
  const claims = identity.kind === "verified" ? identity.claims : null;
  const users = await deps.repos.users.listByOrg(asId<"OrganizationId">(deps.organizationId));
  const principal = new OidcAuthProvider(claims, toAllowlist(users)).getPrincipal();
  const built = buildContext({
    eventLog: serverFirstEventLog,
    ports: deps.ports,
    principal,
    repos: deps.repos,
    ...(deps.sync ? { sync: deps.sync } : {}),
    // Klienten får skicka sitt eget id (bara om det har VÅR form — annars kan
    // vem som helst krocka med en annan användares, eller smuggla in tecken
    // som bryter loggraden som JSON). Annars genereras ett här.
    requestId: requestIdFrom(req.headers),
    capabilities: serverCapabilities(),
  });
  const ctx: Context = principal ? built : { ...built, authFailure: authFailureFor(identity) };
  // Omkörningen sker som DEN HÄR requestens principal (#1265) — aldrig som
  // någon annan än den som skickade anropet.
  const withDevices: Context = { ...ctx, ...serverPorts(deps) };
  const replayer = deps.replayer;
  return replayer ? { ...withDevices, replayProcedure: (call) => replayer.replay(call, withDevices) } : withDevices;
}
