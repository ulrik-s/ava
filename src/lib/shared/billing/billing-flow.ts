/**
 * Faktureringsflöden per ärendetyp (#816/#817) — EN deklarativ sanningskälla för
 * vad som får faktureras NÄR, per `paymentMethod`. Driver både UI-panelen
 * (tillgängliga actions + vilken dialog en knapp öppnar) och server-guards (att
 * en action är laglig i ärendets nuvarande fas). Ren logik, inga I/O — delas av
 * server, klient och tester.
 *
 * Vad som händer EFTER att kostnadsräkningen skickats in — beslut, överklagande,
 * faktura — modelleras per KR-körning i {@link file://./kostnadsrakning-flow.ts}
 * och renderas av panelens KR-kort. Den här filen slutar vid fasen: flödet vet
 * att ärendet VÄNTAR på dom, inte hur väntan avvecklas (#996).
 *
 * Designval (2026-06): **härledd fas** (stateless, ur billing-runs + matter —
 * ingen kolumn, ingen osynk), **in-kod-descriptors** (ändlig enum av flöden,
 * ingen runtime/DB-konfiguration), **minimal MIX/PENDING** (båda faktureras
 * som PRIVAT; PENDING medan beslut om rättsskydd/rättshjälp väntar, #1730). Speglar mönstret i
 * {@link file://./invoice-state-machine.ts} (deklarativ map + assert).
 *
 * Statemaskinen: `actionsByPhase[fas]` = de actions som är lagliga i fasen, och
 * varje action:s `toPhase` är kanten till nästa fas. Faserna härleds av
 * {@link currentPhase}; terminala faser (NEKAD och rättsskyddets SLUTREGLERAD)
 * har tomma action-listor men finns som nycklar så flödet "äger" fasen. I
 * rättshjälp och offentligt uppdrag kan en slutreglerad fas få en ny
 * kostnadsräkning (#1892, ADR 0034), och likaså VANTAR_DOM: flera
 * kostnadsräkningar kan vänta på beslut samtidigt (#2299).
 */

import type { BillingRunRecipient, BillingRunStatus, BillingRunType, PaymentMethod } from "../schemas/enums";
import { isActiveKr, type KostnadsrakningStatus } from "./kostnadsrakning-flow";

/** Ärendets faktureringsfas (härledd, ej lagrad). */
export type BillingPhase = "ARBETE" | "VANTAR_DOM" | "SLUTREGLERAD" | "NEKAD";

/** UI-action i fakturapanelen (≠ BillingRunType — SETTLE är ingen run-typ). */
export type BillingActionType = "ACCONTO" | "FINAL" | "KOSTNADSRAKNING" | "SETTLE";

/** Vilken dialog en action/dom-knapp öppnar i panelen. */
export type BillingDialog = "billing" | "settlement" | "kostnadsrakning" | "verdict";

export interface BillingAction {
  type: BillingActionType;
  label: string;
  /** Fasen ärendet hamnar i när action:en utförs (statemaskinens kant). */
  toPhase: BillingPhase;
  /** Mottagare för den faktura/körning som skapas (utelämnad för ACCONTO=KLIENT). */
  recipient?: BillingRunRecipient;
  dialog: BillingDialog;
}

export interface BillingFlow {
  initialPhase: BillingPhase;
  /** Lagliga actions per fas. Nycklarna = de faser flödet äger. */
  actionsByPhase: Partial<Record<BillingPhase, readonly BillingAction[]>>;
}

const aconto = (): BillingAction => ({ type: "ACCONTO", label: "Aconto till klient", toPhase: "ARBETE", recipient: "KLIENT", dialog: "billing" });
/** Kostnadsräkning till domstol → väntar på dom. I rättshjälp och offentligt
 *  uppdrag också efter slutregleringen (#1892) och medan en annan väntar på
 *  beslut (VANTAR_DOM, #2299): ett ärende kan ha flera. */
const kostnadsrakning = (): BillingAction => ({ type: "KOSTNADSRAKNING", label: "Kostnadsräkning till domstol", toPhase: "VANTAR_DOM", recipient: "DOMSTOL", dialog: "kostnadsrakning" });

/** PRIVAT/MIX/PENDING: löpande räkning till klienten — à-conto under arbetets gång +
 *  slutfaktura. Ingen besluts-/domslivscykel (stannar i ARBETE). */
const PRIVAT_FLOW: BillingFlow = {
  initialPhase: "ARBETE",
  actionsByPhase: {
    ARBETE: [
      aconto(),
      { type: "FINAL", label: "Faktura till klient", toPhase: "ARBETE", recipient: "KLIENT", dialog: "billing" },
    ],
  },
};

export const BILLING_FLOWS: Record<PaymentMethod, BillingFlow> = {
  // Betalningssätt ej fastställt (väntar på beslut om rättsskydd/rättshjälp)
  // → faktureras klienten som PRIVAT/MIX under väntan (#1730).
  PENDING: PRIVAT_FLOW,
  PRIVAT: PRIVAT_FLOW,
  MIX: PRIVAT_FLOW,
  // Rättsskydd: aconto under väntan, sedan slutreglering på försäkringsbeskedet
  // (eller direktfaktura till bolaget). Nekat → NEKAD (banner föreslår rättshjälp).
  RATTSSKYDD: {
    initialPhase: "ARBETE",
    actionsByPhase: {
      ARBETE: [
        aconto(),
        { type: "FINAL", label: "Faktura till försäkring", toPhase: "SLUTREGLERAD", recipient: "FORSAKRING", dialog: "billing" },
        { type: "SETTLE", label: "Slutreglera (försäkringsbesked)", toPhase: "SLUTREGLERAD", recipient: "FORSAKRING", dialog: "settlement" },
      ],
      SLUTREGLERAD: [],
      NEKAD: [],
    },
  },
  // Rättshjälp: aconto + kostnadsräkning till domstol (väntar på dom) + slutreglering.
  RATTSHJALP: {
    initialPhase: "ARBETE",
    actionsByPhase: {
      ARBETE: [
        aconto(),
        kostnadsrakning(),
        { type: "SETTLE", label: "Slutreglera (dom)", toPhase: "SLUTREGLERAD", recipient: "DOMSTOL", dialog: "settlement" },
      ],
      VANTAR_DOM: [
        { type: "SETTLE", label: "Slutreglera (dom)", toPhase: "SLUTREGLERAD", recipient: "DOMSTOL", dialog: "settlement" },
        kostnadsrakning(),
      ],
      SLUTREGLERAD: [kostnadsrakning()],
    },
  },
  // Offentligt uppdrag: kostnadsräkning till domstol → dom (prutning) via verdict.
  // Klienten kan dessutom faktureras (återbetalningsskyldighet enligt domen).
  OFFENTLIGT_UPPDRAG: {
    initialPhase: "ARBETE",
    actionsByPhase: {
      ARBETE: [
        kostnadsrakning(),
        { type: "FINAL", label: "Faktura till klient (återbetalning)", toPhase: "ARBETE", recipient: "KLIENT", dialog: "billing" },
      ],
      VANTAR_DOM: [
        { type: "FINAL", label: "Faktura till klient (återbetalning)", toPhase: "VANTAR_DOM", recipient: "KLIENT", dialog: "billing" },
        kostnadsrakning(),
      ],
      SLUTREGLERAD: [kostnadsrakning()],
    },
  },
};

/** Minimal vy av en billing-run för fas-härledningen. */
/**
 * Betalningssätt där en försäkring eller staten står för arvodet och klienten
 * för en självrisk (rättshjälp, rättsskydd). Kategorin styr där vilken årsnorm
 * slutregleringen värderar tiden på, och självrisk-acontot gäller båda (ADR 0034).
 */
export const COVERAGE_METHODS: ReadonlySet<PaymentMethod> = new Set<PaymentMethod>(["RATTSHJALP", "RATTSSKYDD"]);

/** Är betalningssättet rättshjälp eller rättsskydd (`COVERAGE_METHODS`)? */
export function isCoverageMethod(method: PaymentMethod | null | undefined): boolean {
  return method != null && COVERAGE_METHODS.has(method);
}

export interface FlowRun {
  type: BillingRunType;
  status: BillingRunStatus;
  /** Kostnadsräkningens livscykel (#828) — läses av `isActiveKr` (#1859). */
  kostnadsrakningStatus?: KostnadsrakningStatus | null | undefined;
  invoiceId?: string | null | undefined;
}

/** Minimal vy av ärendet för fas-härledningen. */
export interface FlowMatter {
  paymentMethod: PaymentMethod;
  rattsskyddNekadAt?: Date | string | null | undefined;
}

function flowHasPhase(flow: BillingFlow, phase: BillingPhase): boolean {
  return phase in flow.actionsByPhase;
}

function hasPendingVerdict(runs: ReadonlyArray<FlowRun>): boolean {
  return runs.some(isActiveKr);
}

/** Slutreglerat = en utställd slutfaktura/kostnadsräkning finns (aconto räknas ej). */
function isSettled(runs: ReadonlyArray<FlowRun>): boolean {
  return runs.some((r) => (r.type === "FINAL" || r.type === "KOSTNADSRAKNING") && r.status === "SENT");
}

/**
 * Härleder ärendets faktureringsfas (stateless) ur flödet + matter + runs:
 * NEKAD (avslagsdatum) → VANTAR_DOM (kostnadsräkning väntar) → SLUTREGLERAD
 * (utställd slutfaktura, inget väntar) → annars flödets initialfas (ARBETE).
 * Faser som flödet inte äger hoppas över.
 */
export function currentPhase(matter: FlowMatter, runs: ReadonlyArray<FlowRun>): BillingPhase {
  const flow = BILLING_FLOWS[matter.paymentMethod];
  if (flowHasPhase(flow, "NEKAD") && matter.rattsskyddNekadAt) return "NEKAD";
  if (flowHasPhase(flow, "VANTAR_DOM") && hasPendingVerdict(runs)) return "VANTAR_DOM";
  if (flowHasPhase(flow, "SLUTREGLERAD") && isSettled(runs)) return "SLUTREGLERAD";
  return flow.initialPhase;
}

/** Tillgängliga actions i ärendets nuvarande fas (driver panelmenyn). */
export function availableActions(matter: FlowMatter, runs: ReadonlyArray<FlowRun>): readonly BillingAction[] {
  const flow = BILLING_FLOWS[matter.paymentMethod];
  return flow.actionsByPhase[currentPhase(matter, runs)] ?? [];
}

/**
 * Query-parametern som ber ärendesidan öppna faktureringen direkt (#1854):
 * `?id=…&fakturera=1`. Frister-raden Bör faktureras sätter den; ärendesidan
 * gör panelen Fakturering aktiv och låter {@link billingShortcut} avgöra vad
 * som öppnas.
 */
export const BILLING_SHORTCUT_PARAM = "fakturera";

/** Det genvägens parameter ber om: att fakturera, och ev. vilken faktura (#2260). */
export interface BillingShortcutRequest {
  requested: boolean;
  /** `?fakturera=FINAL|ACCONTO` — öppna den dialogen direkt (en omgjord faktura). */
  preferred?: BillingActionType | undefined;
}

/** Tolka genvägens värde: `1` = fakturera, `FINAL`/`ACCONTO` = just den fakturan. */
export function parseBillingShortcut(value: string | null): BillingShortcutRequest {
  if (value === "1") return { requested: true };
  if (value === "ACCONTO" || value === "FINAL") return { requested: true, preferred: value };
  return { requested: false };
}

/** Den önskade åtgärden, om fasen erbjuder den och den öppnar faktureringsdialogen. */
function preferredAction(actions: readonly BillingAction[], preferred: BillingActionType | undefined): BillingAction | undefined {
  return preferred === undefined ? undefined : actions.find((a) => a.type === preferred && a.dialog === "billing");
}

/**
 * Vad en "fakturera nu"-genväg öppnar i faktureringspanelen (#1853, ADR 0034):
 * en dialog direkt (`dialog`, samma väg som menyvalet), menyn + Skapa faktura
 * (`menu`) eller ingenting (`none`, fasen har inga åtgärder).
 */
export type BillingShortcut =
  | { kind: "dialog"; action: BillingAction }
  | { kind: "menu" }
  | { kind: "none" };

/**
 * Avgör vad genvägen öppnar ur flödet: den önskade fakturan när fasen erbjuder
 * den (en omgjord faktura, #2260), aconto till klient i rättshjälp och
 * rättsskydd när fasen tillåter det, annars menyn när fasen har åtgärder,
 * annars ingenting. Servern prövar fasen som förut, så genvägen kan aldrig
 * erbjuda något som menyn inte gör.
 */
export function billingShortcut(matter: FlowMatter, runs: ReadonlyArray<FlowRun>, preferred?: BillingActionType): BillingShortcut {
  const actions = availableActions(matter, runs);
  const acconto = isCoverageMethod(matter.paymentMethod) ? actions.find((a) => a.type === "ACCONTO") : undefined;
  const direct = preferredAction(actions, preferred) ?? acconto;
  if (direct) return { kind: "dialog", action: direct };
  return actions.length > 0 ? { kind: "menu" } : { kind: "none" };
}

/** Är `action` laglig i `phase` för flödet? (server-guard, fas 3.) */
export function canBillingTransition(method: PaymentMethod, phase: BillingPhase, action: BillingActionType): boolean {
  return (BILLING_FLOWS[method].actionsByPhase[phase] ?? []).some((a) => a.type === action);
}

/**
 * Säkerställer att `action` är laglig i ärendets nuvarande fas; kastar annars
 * (ren Error — serverlagret översätter till TRPCError i fas 3). Används av
 * mutationerna så ett flöde inte kan ta ett otillåtet steg (t.ex. slutreglera
 * ett PRIVAT-ärende eller fakturera ett nekat rättsskydd).
 */
export function assertBillingTransition(matter: FlowMatter, runs: ReadonlyArray<FlowRun>, action: BillingActionType): void {
  const phase = currentPhase(matter, runs);
  if (!canBillingTransition(matter.paymentMethod, phase, action)) {
    throw new Error(`Åtgärden "${action}" är inte tillåten i fasen "${phase}" för ${matter.paymentMethod}.`);
  }
}
