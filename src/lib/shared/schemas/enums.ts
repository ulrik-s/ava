/**
 * Domän-enums för git-db-entiteter. Single source of truth — TS-union-typer,
 * Zod-scheman och labels härleds från konstanterna.
 *
 * Vid ny enum-medlem: lägg till i objektliteralen, allt annat uppdateras.
 */

import { z } from "zod";

// Hjälpare så vi kan skriva `enumFromLabels(LABELS)` istället för att
// upprepa nyckel-extraktion + z.enum(...) för varje enum.
function enumFromLabels<L extends Record<string, string>>(labels: L) {
  const keys = Object.keys(labels) as [keyof L & string, ...(keyof L & string)[]];
  return z.enum(keys);
}

// ─── User role ────────────────────────────────────────────────────────────

export const USER_ROLE_LABELS = {
  ADMIN: "Admin",
  LAWYER: "Advokat",
  ASSISTANT: "Assistent",
} as const satisfies Record<string, string>;
export const userRoleSchema = enumFromLabels(USER_ROLE_LABELS);
export type UserRole = z.infer<typeof userRoleSchema>;

// ─── Biltyp för milersättning (#1528) ─────────────────────────────────────

/**
 * Juristens biltyp under Min profil. Väljer Skatteverkets schablon för
 * milersättningen (`MILEAGE_RATE_ORE_PER_MIL_BY_VEHICLE` i `mileage-rate.ts`).
 */
export const VEHICLE_TYPE_LABELS = {
  OWN_CAR: "Egen bil",
  COMPANY_CAR_ELECTRIC: "Förmånsbil, helt el",
  COMPANY_CAR_OTHER: "Förmånsbil, ej helt el",
} as const satisfies Record<string, string>;
export const vehicleTypeSchema = enumFromLabels(VEHICLE_TYPE_LABELS);
export type VehicleType = z.infer<typeof vehicleTypeSchema>;

// ─── Matter status ────────────────────────────────────────────────────────

export const MATTER_STATUS_LABELS = {
  ACTIVE: "Aktivt",
  CLOSED: "Stängt",
  ARCHIVED: "Arkiverat",
} as const satisfies Record<string, string>;
export const matterStatusSchema = enumFromLabels(MATTER_STATUS_LABELS);
export type MatterStatus = z.infer<typeof matterStatusSchema>;

// ─── Jävskontroll per ärende (#1246) ──────────────────────────────────────

/**
 * Ärendets jävskontroll. `PENDING` = inte gjord mot byråns alla ärenden än
 * (skapat offline eller utan klient); `HITS` = träffar som ska bedömas innan
 * uppdraget tas; `REVIEWED` = träffarna bedömda av en jurist.
 */
export const CONFLICT_CHECK_STATUS_LABELS = {
  PENDING: "Jävskontroll väntar",
  CLEAR: "Inga träffar",
  HITS: "Träffar att bedöma",
  REVIEWED: "Bedömd",
} as const satisfies Record<string, string>;
export const conflictCheckStatusSchema = enumFromLabels(CONFLICT_CHECK_STATUS_LABELS);
export type ConflictCheckStatus = z.infer<typeof conflictCheckStatusSchema>;

// ─── Payment method (per matter) ──────────────────────────────────────────

export const PAYMENT_METHOD_LABELS = {
  PENDING: "EJ fastställt om rättsskydd/rättshjälp",
  RATTSHJALP: "Rättshjälp",
  RATTSSKYDD: "Rättsskydd",
  OFFENTLIGT_UPPDRAG: "Offentligt uppdrag",
  PRIVAT: "Klient betalar allt själv",
  MIX: "Kombinerad",
} as const satisfies Record<string, string>;
export const paymentMethodSchema = enumFromLabels(PAYMENT_METHOD_LABELS);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

// ─── Arvodeskategori (per tidspost) ───────────────────────────────────────

/**
 * Arvodeskategori per tidspost (#950/#953). Varje kategori har en EGEN årsnorm
 * hos Domstolsverket, och slutregleringen värderar posten på kategorins norm för
 * SLUTREGLERINGSÅRET — så en taxehöjning slår igenom retroaktivt (#891).
 * Kategorierna gäller både rättshjälp och rättsskydd; helgtaxorna är ovanliga
 * men ingår (DVFS-föreskrifterna i `brottmalstaxa.ts` är källan till beloppen).
 *
 *   ARBETE                — "Timarvode": timkostnadsnormen (förordningen
 *                           (2009:1237) om timkostnadsnorm inom rättshjälpsområdet)
 *   ARBETE_OBEKVAM_TID    — "Timarvode helg/kväll": häktningsförhandling lör/sön/
 *                           helgdag/midsommar-, jul-, nyårsafton (DVFS 2025:7 § 1)
 *                           och polisförhör vardagar 00–07 och 18–24 samt helg
 *                           (DVFS 2025:8 § 1)
 *   TIDSSPILLAN           — "Tidsspillan": vardag 08–18 (DVFS 2025:4 § 4), även
 *                           helg/natt i anslutning till häktningsförhandling under
 *                           helg eller polisförhör utom kontorstid (2025:7 § 1, 2025:8 § 3)
 *   TIDSSPILLAN_OVRIG_TID — "Tidsspillan helg/kväll": all annan tid, lägre norm
 *                           (DVFS 2025:4 § 4); bara 07–22 ersätts (§ 2)
 *   ADVOKATBEREDSKAP      — garantiersättning PER DAG (DVFS 2025:9 § 1)
 *   FORHANDLING           — "Deltagit i förhandling": markerar att ärendet haft
 *                           en förhandling. Prissätts som timarvode. I
 *                           kostnadsräkningen är förhandlingstiden klockans
 *                           (HUF), så posten räknas inte också som arbete där
 *                           (`isKrWorkEntry`). Utan en sådan post skapas
 *                           kostnadsräkningen utan förhandlingsklocka.
 *   FORHOR                — "Förhör (förundersökning)": ett polisförhör i ett
 *                           förordnandemål (#1855). Starttid med klockslag och
 *                           längd; ett uppehåll på 15 minuter eller mer delar
 *                           förhöret i två poster. Prissätts och räknas som
 *                           arbete; förordnandetaxan läser förhören ur posterna
 *                           (`forhorFromTimeEntries`).
 *
 * `ADVOKATBEREDSKAP` bryter mönstret: den ersätts per DAG, inte per timme, och
 * en post är ett dygns beredskap (`minutes` = 0 — beredskap är inte arbetad
 * tid). Värderingen går via `coverageEntryValueOre`, aldrig via minuter ×
 * timnorm. Se `brottmalstaxa.ts`.
 */
export const TIME_ENTRY_KIND_LABELS = {
  ARBETE: "Timarvode",
  ARBETE_OBEKVAM_TID: "Timarvode helg/kväll",
  TIDSSPILLAN: "Tidsspillan",
  TIDSSPILLAN_OVRIG_TID: "Tidsspillan helg/kväll",
  ADVOKATBEREDSKAP: "Advokatberedskap — garantiersättning per dag",
  FORHANDLING: "Deltagit i förhandling",
  FORHOR: "Förhör (förundersökning)",
} as const satisfies Record<string, string>;
export const timeEntryKindSchema = enumFromLabels(TIME_ENTRY_KIND_LABELS);
export type TimeEntryKind = z.infer<typeof timeEntryKindSchema>;

/**
 * Hur förundersökningen i ett förordnandemål avslutades (DVFS 2025:5, #1855).
 * Etiketten är också kostnadsräkningens mening om avslutet.
 */
export const FORORDNANDE_AVSLUT_LABELS = {
  NEDLAGD: "Förundersökningen lades ned",
  STRAFFORELAGGANDE: "Strafföreläggande godkändes",
  INGET_ATAL: "Förundersökningen avslutades utan åtal",
} as const satisfies Record<string, string>;
export const forordnandeAvslutSchema = enumFromLabels(FORORDNANDE_AVSLUT_LABELS);
/** Förundersökningens avslut i ett förordnandemål. */
export type ForordnandeAvslut = z.infer<typeof forordnandeAvslutSchema>;

/**
 * De TIMBASERADE kategorierna — var och en har ett eget timpris som ärvs
 * byrå → jurist → ärende (#1206). `ADVOKATBEREDSKAP` ersätts per dag och står
 * utanför.
 */
export const hourlyTimeEntryKindSchema = timeEntryKindSchema.extract([
  "ARBETE", "ARBETE_OBEKVAM_TID", "TIDSSPILLAN", "TIDSSPILLAN_OVRIG_TID",
]);
export type HourlyTimeEntryKind = z.infer<typeof hourlyTimeEntryKindSchema>;
/** De timbaserade kategorierna i dropdown-/formulärordning. */
export const HOURLY_TIME_ENTRY_KINDS: readonly HourlyTimeEntryKind[] = hourlyTimeEntryKindSchema.options;

// ─── Invoice status + type ────────────────────────────────────────────────

export const INVOICE_STATUS_LABELS = {
  // Har fakturanummer men är inte skickad ännu (#1138) — "Utkast" lät som att
  // fakturan inte fanns.
  DRAFT: "Skapad",
  SENT: "Skickad",
  PAID: "Betald",
  CANCELLED: "Annullerad",
  BAD_DEBT: "Kundförlust",
  INSTALLMENT_PLAN: "Avbetalningsplan",
} as const satisfies Record<string, string>;
export const invoiceStatusSchema = enumFromLabels(INVOICE_STATUS_LABELS);
export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>;

export const INVOICE_TYPE_LABELS = {
  STANDARD: "Standard",
  ACCONTO: "Aconto",
  FINAL: "Slutfaktura",
  CREDIT: "Kreditfaktura",
} as const satisfies Record<string, string>;
export const invoiceTypeSchema = enumFromLabels(INVOICE_TYPE_LABELS);
export type InvoiceType = z.infer<typeof invoiceTypeSchema>;

/**
 * Hur en fakturas rader är avrundade (#1438). `KRONOR` = varje rad till hela
 * kronor, momsen på den avrundade summan — alla fakturor som skapas från och med
 * #1438. `ORE` = äldre fakturor, avrundade på öret; deras belopp och dokument
 * räknas aldrig om. Saknas fältet (null) är fakturan en äldre (`ORE`).
 */
export const AMOUNT_ROUNDING_LABELS = {
  ORE: "Öre (äldre fakturor)",
  KRONOR: "Hela kronor per rad",
} as const satisfies Record<string, string>;
export const amountRoundingSchema = enumFromLabels(AMOUNT_ROUNDING_LABELS);
export type AmountRounding = z.infer<typeof amountRoundingSchema>;

/**
 * En fakturas affärsroll (#1933, ADR 0038 §4) — något som varken är dess typ
 * (`invoiceType`, som styr faktureringsflödena) eller dess text. `RADGIVNING` =
 * rättshjälpens betalda rådgivningstimme. Saknas fältet (null) är fakturan en
 * vanlig faktura. Nästa sådan roll blir ett nytt värde här, inte en ny
 * textjämförelse.
 */
export const INVOICE_PURPOSE_LABELS = {
  RADGIVNING: "Rådgivningstimme",
} as const satisfies Record<string, string>;
export const invoicePurposeSchema = enumFromLabels(INVOICE_PURPOSE_LABELS);
export type InvoicePurpose = z.infer<typeof invoicePurposeSchema>;

// ─── BillingRun (fakturerings-händelse) ───────────────────────────────────

/** Typen av billing-händelse. Skiljer aconto (klient betalar andel) från
 *  slutfaktura (full specifikation till slutbetalaren). KOSTNADSRAKNING är
 *  OFFENTLIG_FÖRSVARARE-flowet där fakturan väntar på dom + ev. prutning. */
export const BILLING_RUN_TYPE_LABELS = {
  ACCONTO: "Aconto",
  FINAL: "Faktura",
  KOSTNADSRAKNING: "Kostnadsräkning",
  CREDIT: "Kreditering",
} as const satisfies Record<string, string>;
export const billingRunTypeSchema = enumFromLabels(BILLING_RUN_TYPE_LABELS);
export type BillingRunType = z.infer<typeof billingRunTypeSchema>;

/** Vem fakturan skickas till. Påverkar mall + bevisbörda (rättshjälps­
 *  blankett vs försäkringsbolags-mall vs kostnadsräkning till domstol). */
export const BILLING_RUN_RECIPIENT_LABELS = {
  KLIENT: "Klient",
  FORSAKRING: "Försäkringsbolag",
  RATTSHJALPSMYNDIGHET: "Rättshjälpsmyndighet/domstol",
  DOMSTOL: "Domstol (kostnadsräkning)",
} as const satisfies Record<string, string>;
export const billingRunRecipientSchema = enumFromLabels(BILLING_RUN_RECIPIENT_LABELS);
export type BillingRunRecipient = z.infer<typeof billingRunRecipientSchema>;

/** Livscykel. PENDING_VERDICT = OFFENTLIG_FÖRSVARARE-fall där vi väntar
 *  på dom innan vi kan skapa fakturan (advokaten behöver veta om
 *  kostnadsräkningen är prutad innan slutfaktura). */
export const BILLING_RUN_STATUS_LABELS = {
  DRAFT: "Utkast",
  PENDING_VERDICT: "Väntar på dom",
  SENT: "Skickad",
  VOIDED: "Annullerad",
} as const satisfies Record<string, string>;
export const billingRunStatusSchema = enumFromLabels(BILLING_RUN_STATUS_LABELS);
export type BillingRunStatus = z.infer<typeof billingRunStatusSchema>;

// ─── Expense kind — utlägg vs arvodes-justering ───────────────────────────

/** Skiljer vanligt utlägg från PRUTNING. Prutning är minus-rad på en
 *  kostnadsräkning när domstolen prutar — bokförs i ärendet men har inget
 *  kvitto och ingen moms (negativt belopp på advokatens arvode). */
export const EXPENSE_KIND_LABELS = {
  EXPENSE: "Utlägg",
  PRUTNING: "Prutning (domstol)",
} as const satisfies Record<string, string>;
export const expenseKindSchema = enumFromLabels(EXPENSE_KIND_LABELS);
export type ExpenseKind = z.infer<typeof expenseKindSchema>;

// ─── Payment plan status + reminder type ──────────────────────────────────

export const PAYMENT_PLAN_STATUS_LABELS = {
  ACTIVE: "Aktiv",
  COMPLETED: "Slutförd",
  CANCELLED: "Avbruten",
} as const satisfies Record<string, string>;
export const paymentPlanStatusSchema = enumFromLabels(PAYMENT_PLAN_STATUS_LABELS);
export type PaymentPlanStatus = z.infer<typeof paymentPlanStatusSchema>;

export const REMINDER_TYPE_LABELS = {
  DUE: "Förfaller",
  OVERDUE: "Förfallen",
} as const satisfies Record<string, string>;
export const reminderTypeSchema = enumFromLabels(REMINDER_TYPE_LABELS);
export type ReminderType = z.infer<typeof reminderTypeSchema>;

// ─── Suggestion status (AI-extraktioner) ──────────────────────────────────

export const SUGGESTION_STATUS_LABELS = {
  PENDING: "Väntar",
  ACCEPTED: "Accepterad",
  REJECTED: "Avvisad",
} as const satisfies Record<string, string>;
export const suggestionStatusSchema = enumFromLabels(SUGGESTION_STATUS_LABELS);
export type SuggestionStatus = z.infer<typeof suggestionStatusSchema>;

// ─── Dokument: riktning och mottagare (#880, #901) ────────────────────────

/** Dokumentets riktning (#880): inkommande (från motpart/domstol) vs utgående (byrån skickar). */
export const DOCUMENT_DIRECTION_LABELS = {
  INKOMMANDE: "Inkommande",
  UTGAENDE: "Utgående",
} as const satisfies Record<string, string>;
export const documentDirectionSchema = enumFromLabels(DOCUMENT_DIRECTION_LABELS);
export type DocumentDirection = z.infer<typeof documentDirectionSchema>;

/** Motpart/instans dokumentet utväxlats med (#901) — mottagare för utgående,
 *  avsändare för inkommande. Driver "visa dok skickade till domstol"-filtret. */
export const DOCUMENT_RECIPIENT_LABELS = {
  DOMSTOL: "Domstol",
  MOTPART: "Motpart",
  KLIENT: "Klient",
  FORSAKRING: "Försäkringsbolag",
  MYNDIGHET: "Myndighet",
  OVRIGT: "Övrigt",
} as const satisfies Record<string, string>;
export const documentRecipientSchema = enumFromLabels(DOCUMENT_RECIPIENT_LABELS);
export type DocumentRecipient = z.infer<typeof documentRecipientSchema>;

// ─── Matter role (parts roll i ett ärende) ────────────────────────────────

export const MATTER_ROLE_LABELS = {
  KLIENT: "Klient",
  MOTPART: "Motpart",
  MOTPARTSOMBUD: "Motpartsombud",
  MEDTILLTALAD: "Medtilltalad",
  AKLAGARE: "Åklagare",
  DOMSTOL: "Domstol",
  FORSAKRINGSBOLAG: "Försäkringsbolag",
  VITTNE: "Vittne",
  OMBUD: "Ombud",
  OVRIG: "Övrig",
} as const satisfies Record<string, string>;
export const matterRoleSchema = enumFromLabels(MATTER_ROLE_LABELS);
export type MatterRole = z.infer<typeof matterRoleSchema>;

// ─── Contact type ─────────────────────────────────────────────────────────

export const CONTACT_TYPE_LABELS = {
  PERSON: "Person",
  COMPANY: "Företag",
  COURT: "Domstol",
  AUTHORITY: "Myndighet",
  INSURANCE_COMPANY: "Försäkringsbolag",
  LAW_FIRM: "Advokatbyrå",
  OTHER: "Övrig",
} as const satisfies Record<string, string>;
export const contactTypeSchema = enumFromLabels(CONTACT_TYPE_LABELS);
export type ContactType = z.infer<typeof contactTypeSchema>;

// ─── Dokumentmallens sort (#2312, ADR 0042) ──────────────────────────────

/**
 * Motordokumenten som byrån kan ha en egen mall för. Varje nyckel har en
 * standardmall i `STANDARD_TEMPLATES` (`documents/templates/standard.ts`).
 * En mall utan nyckel är en HTML-mall för Generera dokument.
 */
export const DOCUMENT_ENGINE_KEY_LABELS = {
  FAKTURA: "Faktura",
  KOSTNADSRAKNING: "Kostnadsräkning",
} as const satisfies Record<string, string>;
export const documentEngineKeySchema = enumFromLabels(DOCUMENT_ENGINE_KEY_LABELS);
export type DocumentEngineKey = z.infer<typeof documentEngineKeySchema>;

// ─── Dokumentmallens språk (#2407, ADR 0042) ─────────────────────────────

/**
 * Språket en dokumentmall är skriven i. `HTML` är Handlebars-HTML (alla äldre
 * mallar, `markup` saknas); `LAYOUT` är dokumentmotorns layoutspråk, som
 * ärendedokumenten och motormallarna. Läs språket med `templateMarkup`.
 */
export const TEMPLATE_MARKUP_LABELS = {
  HTML: "HTML",
  LAYOUT: "Layoutspråket",
} as const satisfies Record<string, string>;
export const templateMarkupSchema = enumFromLabels(TEMPLATE_MARKUP_LABELS);
export type TemplateMarkup = z.infer<typeof templateMarkupSchema>;
