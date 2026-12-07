/**
 * "Fel på fakturan?" (#2260) — EN regel för hur en felaktig faktura görs om.
 * Delas av servern (makulera / kreditera och gör om) och fakturasidans dialog,
 * så att dialogen aldrig erbjuder något som servern sedan avvisar.
 *
 * Svensk praxis (mervärdesskattelagen 2023:200, 17 kap. 22–23 §§, och
 * bokföringslagen):
 *   - Ett utkast som inte har skickats eller bokförts **makuleras**: fakturan
 *     finns kvar som annullerad med sitt nummer, som aldrig återanvänds.
 *   - En utställd faktura ändras bara genom en **kreditnota** som hänvisar till
 *     originalets nummer; därefter skapas en ny, rätt faktura. En skickad
 *     faktura annulleras aldrig utan kreditnota.
 *
 * Ren logik, inga I/O.
 */

import type { BillingRunType, InvoicePurpose, InvoiceStatus, InvoiceType } from "../schemas/enums";
import type { InvoiceId } from "../schemas/ids";

/**
 * Varifrån fakturan kom (#2357): från ett flöde som regeln måste känna till,
 * eller inget särskilt. En diskriminerad union, så att nästa ursprung kan
 * läggas till med sitt eget fall.
 *   - `none`: fakturan skapades direkt (aconto, slutfaktura, rådgivning …),
 *   - `kostnadsrakning`: en KOSTNADSRAKNING-körning pekar på fakturan
 *     (domstolens beslut om en kostnadsräkning). Den görs om som andra
 *     fakturor (#2359), men kostnadsräkningen går tillbaka till Beslutad
 *     och dialogen säger det.
 *   - `settlement`: slutregleringens körning pekar på en kostnadsräkning
 *     (`krBillingRunId`, #2358). Betalarens och klientens faktura görs om
 *     tillsammans (#2360, `settlementRedoOption`).
 */
export type InvoiceOrigin = { kind: "none" } | { kind: "kostnadsrakning" } | { kind: "settlement" };

/** Fakturans läge, så som regeln behöver det. */
export interface RedoFacts {
  /** Fakturans ursprung, ur körningarna som pekar på den. */
  origin: InvoiceOrigin;
  status: InvoiceStatus;
  invoiceType: InvoiceType;
  purpose?: InvoicePurpose | null | undefined;
  /** Slutregleringens fakturor bär sin persisterade vy (`settlementBreakdown`). */
  hasSettlementBreakdown: boolean;
  /** Verifikatets referens (`ledgerRefOf`); `null` = obokförd. */
  ledgerRef: string | null;
  /** Har fakturan redan en kreditnota? */
  hasCreditNote: boolean;
  /** Registrerade inbetalningar (öre). */
  paidOre: number;
  /** Avskrivet som kundförlust (öre). */
  writtenOffOre: number;
  /** Nummer på levande (ej annullerade) slutfakturor som drar av fakturan — ett aconto. */
  liveDeductingFinals: readonly string[];
}

/** En faktura i slutregleringens par och dess egen väg (#2360). */
export interface SettlementRedoPart {
  invoiceId: InvoiceId;
  invoiceNumber: string;
  way: "void" | "credit";
}

/**
 * Vägen för en felaktig faktura: makulera, kreditera och gör om, gör om
 * slutregleringens båda fakturor tillsammans (#2360), eller ingen (med skäl).
 */
export type RedoOption =
  | { kind: "void" }
  | { kind: "credit" }
  | { kind: "settlement"; parts: SettlementRedoPart[] }
  | { kind: "blocked"; reason: string };

/** Varför en utställd faktura inte kan annulleras rakt av (`invoice.setStatus`). */
export const ISSUED_CANCEL_REASON =
  "En skickad faktura annulleras inte utan kreditnota (mervärdesskattelagen 17 kap. 22–23 §§). " +
  "Kreditera och gör om den i stället.";

/** Skälet när en betald eller delbetald faktura inte kan göras om här. */
export const PAID_REDO_REASON =
  "Fakturan har inbetalningar. En full kreditering skulle ge klienten ett tillgodohavande, " +
  "och det kan reskontran ännu inte visa (betalt + krediterat får inte överstiga fakturabeloppet, ADR 0007). " +
  "Kontakta byråns ekonomiansvariga för återbetalning eller kvittning.";

/** Skälet när fakturan har skrivits av som kundförlust. */
export const WRITTEN_OFF_REDO_REASON =
  "Fakturan är helt eller delvis avskriven som kundförlust och kan inte göras om här.";

/** Fakturor som redan är avslutade som felaktiga, eller som själva rättar en annan. */
function closedBlocker(f: RedoFacts): string | null {
  if (f.invoiceType === "CREDIT") return "En kreditfaktura kan inte göras om. Den rättar redan en annan faktura.";
  if (f.status === "CANCELLED" || f.hasCreditNote) return "Fakturan är redan annullerad eller krediterad.";
  return null;
}

/** Skälet när en slutreglering inte kan göras om som ett par. */
export const SETTLEMENT_REDO_REASON = "Slutregleringens fakturor (betalare och klient) hör ihop och görs inte om här.";

/**
 * Fakturor som skapats av ett flöde som inte görs om här. `inPair`: fakturan
 * prövas som en del av slutregleringens par (#2360), där paret är vägen.
 */
function flowBlocker(f: RedoFacts, inPair: boolean): string | null {
  if (f.purpose === "RADGIVNING") {
    return "Rådgivningstimmens faktura hör ihop med mötets låsta tidspost och görs inte om här.";
  }
  if (!inPair && f.invoiceType === "FINAL" && f.hasSettlementBreakdown) {
    return SETTLEMENT_REDO_REASON;
  }
  const final = f.liveDeductingFinals[0];
  return final === undefined ? null : `Acontot är avräknat på slutfaktura ${final}. Gör om slutfakturan först.`;
}

/** Fakturor med betalningar eller avskrivningar: reskontran kan inte visa en kreditering. */
function ledgerBlocker(f: RedoFacts): string | null {
  if (f.status === "BAD_DEBT" || f.writtenOffOre > 0) return WRITTEN_OFF_REDO_REASON;
  if (f.status === "PAID" || f.paidOre > 0) return PAID_REDO_REASON;
  return null;
}

/**
 * Hur fakturan görs om: ett obokfört utkast makuleras, en utställd (eller
 * bokförd) faktura krediteras och görs om. Annars ingen väg, med skälet.
 * Ursprunget ändrar inte vägen (#2359), bara vad som släpps med fakturan.
 */
export function redoOption(f: RedoFacts): RedoOption {
  return wayOf(f, false);
}

/** Fakturans egen väg, ensam eller som en del av slutregleringens par. */
function wayOf(f: RedoFacts, inPair: boolean): Exclude<RedoOption, { kind: "settlement" }> {
  const reason = closedBlocker(f) ?? flowBlocker(f, inPair) ?? ledgerBlocker(f);
  if (reason !== null) return { kind: "blocked", reason };
  return f.status === "DRAFT" && f.ledgerRef === null ? { kind: "void" } : { kind: "credit" };
}

/** Parets svar: båda fakturorna görs om, eller ingen av dem (med skäl). */
export type SettlementRedoOption = Extract<RedoOption, { kind: "settlement" | "blocked" }>;

/** En faktura i slutregleringens par: dess id, nummer och regelns fakta. */
export interface SettlementPartFacts {
  invoiceId: InvoiceId;
  invoiceNumber: string;
  facts: RedoFacts;
}

/** Skälet för en blockerad del; gäller den den andra fakturan nämns dess nummer. */
function partReason(part: SettlementPartFacts, reason: string, openedId: InvoiceId): string {
  return part.invoiceId === openedId ? reason : `Faktura ${part.invoiceNumber} i samma slutreglering: ${reason}`;
}

/**
 * Slutregleringens par (#2360): betalarens och klientens faktura ur samma
 * kostnadsräkning görs om tillsammans. Varje del följer sin egen regel (ett
 * obokfört utkast makuleras, en utställd faktura krediteras). Blockeras en
 * del blockeras hela paret, och skälet nämner den andra fakturans nummer när
 * det gäller den. `openedId` är fakturan som dialogen (eller anropet) gäller.
 * Ett par som inte är två fakturor görs inte om här.
 */
export function settlementRedoOption(parts: readonly SettlementPartFacts[], openedId: InvoiceId): SettlementRedoOption {
  if (parts.length !== 2) return { kind: "blocked", reason: SETTLEMENT_REDO_REASON };
  const out: SettlementRedoPart[] = [];
  for (const part of parts) {
    const way = wayOf(part.facts, true);
    if (way.kind === "blocked") return { kind: "blocked", reason: partReason(part, way.reason, openedId) };
    out.push({ invoiceId: part.invoiceId, invoiceNumber: part.invoiceNumber, way: way.kind });
  }
  return { kind: "settlement", parts: out };
}

/** Det en faktura behöver bära för att regeln ska kunna avgöras (servern och sidan). */
export interface RedoInvoice {
  status: InvoiceStatus;
  invoiceType: InvoiceType;
  purpose?: InvoicePurpose | null | undefined;
  settlementBreakdown?: unknown;
  creditNote?: unknown;
  deductedOnFinals?: ReadonlyArray<DeductionRow & {
    finalInvoice: { status: InvoiceStatus; invoiceNumber?: string | null | undefined; deletedAt?: unknown } | null;
  }> | undefined;
  /** Körningarna som pekar på fakturan (`InvoiceFull.billingRuns`). */
  billingRuns?: ReadonlyArray<RedoRun> | undefined;
}

/** En körning som pekar på fakturan, så som regeln läser den. */
export interface RedoRun {
  type: BillingRunType;
  status?: string | null | undefined;
  /** Slutregleringens koppling till kostnadsräkningen (#2358). */
  krBillingRunId?: string | null | undefined;
}

/**
 * Slutregleringens kostnadsräkning (#2360): den som en levande körning på
 * fakturan pekar på, annars `null` (ingen slutreglering, eller en som inte
 * gick att koppla).
 */
export function settlementKrIdOf(inv: Pick<RedoInvoice, "billingRuns">): string | null {
  const run = (inv.billingRuns ?? []).find((r) => r.status !== "VOIDED" && r.krBillingRunId);
  return run?.krBillingRunId ?? null;
}

/** Fakturans ursprung ur körningarna som pekar på den. */
function originOf(inv: RedoInvoice): InvoiceOrigin {
  if (settlementKrIdOf(inv) !== null) return { kind: "settlement" };
  const fromKostnadsrakning = (inv.billingRuns ?? []).some((r) => r.type === "KOSTNADSRAKNING");
  return fromKostnadsrakning ? { kind: "kostnadsrakning" } : { kind: "none" };
}

/** En avdragsrad, så som frågan om den gäller läser den. */
export interface DeductionRow {
  deletedAt?: unknown;
  finalInvoice: { status: InvoiceStatus; deletedAt?: unknown } | null;
}

/**
 * Gäller avdraget (#2360)? Avdragsraden är inte raderad, och slutfakturan den
 * pekar på är varken annullerad eller raderad. Samma regel i dialogen
 * (`liveFinals`) och i acontofrågan (`listDeductibleAccontos`, minnesrepot;
 * Postgres-repot har samma villkor i SQL).
 */
export function isLiveDeduction(d: DeductionRow): boolean {
  const f = d.finalInvoice;
  return d.deletedAt == null && f !== null && f.status !== "CANCELLED" && f.deletedAt == null;
}

/** Numren på de levande slutfakturor som drar av fakturan. */
function liveFinals(inv: RedoInvoice): string[] {
  return (inv.deductedOnFinals ?? [])
    .flatMap((d) => (isLiveDeduction(d) ? [d.finalInvoice?.invoiceNumber ?? "(utan nummer)"] : []));
}

/** Regelns fakta ur fakturan, dess körningar, dess verifikat och dess avräkning. */
export function redoFactsOf(
  inv: RedoInvoice,
  ledger: { ledgerRef: string | null; paidOre: number; writtenOffOre: number },
): RedoFacts {
  return {
    status: inv.status, invoiceType: inv.invoiceType, purpose: inv.purpose,
    origin: originOf(inv),
    hasSettlementBreakdown: inv.settlementBreakdown != null,
    hasCreditNote: inv.creditNote != null,
    liveDeductingFinals: liveFinals(inv),
    ...ledger,
  };
}
