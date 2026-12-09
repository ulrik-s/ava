/**
 * Mallredigerarens variabler för en motormall (#2314, ADR 0042) och ett
 * ärendedokument (#2410): vy-modellens fält för dokumentet, motorns
 * hjälpfunktioner och delarna (`{{> namn}}`). Ärendedokumentets fält är
 * HTML-mallarnas grupper och brevfälten (`MatterDocumentView`).
 * Som HTML-mallarnas lista (`template-variables.ts`) visar den bara det som
 * fylls i: `template-variables.test.ts` renderar varje fält mot exemplet
 * (`template-examples.ts`). Hjälpfunktionernas beskrivningar typas ur
 * `DOCUMENT_HELPERS`, så att en hjälpfunktion inte kan saknas i listan.
 */

import type { DOCUMENT_HELPERS } from "@/lib/client/documents/compile-template";
import type { TemplateKind } from "@/lib/shared/documents/template-source";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import {
  helperVariables, TEMPLATE_HELPER_ARGS, TEMPLATE_HELPER_DESCRIPTIONS, TEMPLATE_HELPER_GROUP, TEMPLATE_VARIABLES,
  type TemplateVariable, type TemplateVariableGroup,
} from "./template-variables";

/** Namnen på dokumentmallarnas hjälpfunktioner. */
export type DocumentHelperName = keyof typeof DOCUMENT_HELPERS;

/** Vad varje hjälpfunktion i dokumentmallarna gör. */
export const DOCUMENT_HELPER_DESCRIPTIONS: Record<DocumentHelperName, string> = {
  ...TEMPLATE_HELPER_DESCRIPTIONS,
  upper: "Text → VERSALER, faktura → FAKTURA",
  pageNumber: "Sidans nummer (i sidhuvud och sidfot)",
  pageCount: "Antal sidor (i sidhuvud och sidfot)",
};

const DOCUMENT_HELPER_ARGS: Record<DocumentHelperName, string> = {
  ...TEMPLATE_HELPER_ARGS, upper: "heading", pageNumber: "", pageCount: "",
};

/** Gruppen med delarna ur AVA:s standardmall. */
export const DOCUMENT_PARTS_GROUP = "Delar";

/** Vad varje del i standardmallarna ritar. */
export const DOCUMENT_PART_DESCRIPTIONS: Readonly<Record<string, string>> = {
  stilar: "De namngivna stilarna — först i <document>",
  dokumentstilar: "Rubrikernas stilar rubrik1–rubrik3",
  brevhuvud: "Loggan och mottagarens adress i fönsterkuvertets läge",
  betalningsuppgifter: "Rubriken med nummer, uppgiftsblocket och dröjsmålsräntan",
  avrakning: "Avräkningstabellen med totalraden",
  sidfot: "Sidfoten på varje sida: sigill och byråns uppgifter",
  fakturarader: "Sammanställningens rader",
  summering: "Summeringsrutan: exkl moms, moms och att betala",
  tidsspecifikation: "Tidsposterna per kategori",
  utlaggsspecifikation: "Utläggen med netto och brutto",
  specifikation: "Specifikationssidan: tid och utlägg",
  "kr-brevhuvud": "Loggan (byråns namn utan logga) och domstolen via e-post",
  "kr-rubrik": "Rubriken med målnumret, betalningsreferensen och bankgirot",
  "kr-sammanstallning": "Sammanställningen och summorna med den tjocka linjen",
  "kr-noter": "Noterna och rådgivningsnotisen",
  "kr-underskrift": "Ort och datum, underskriften",
  "kr-sidfot": "Sidfoten på första sidan: byråns uppgifter och märket",
  "kr-sidnummer": "Sida N nederst från sida 2",
  "kr-arbetsredogorelse": "Arbetsredogörelsen: tiden per kategori och utläggen",
};

/** Brevfälten som fakturan och ärendedokumenten delar (`FakturaLetterFields`). */
const LETTER_FIELDS: readonly TemplateVariable[] = [
  { key: "recipientLines", desc: "Mottagarens namn och adress, en rad per rad (loop)" },
  { key: "organizationVatNumber", desc: "Byråns momsregistreringsnummer" },
  { key: "organizationPhone", desc: "Byråns telefon" },
  { key: "organizationWebsite", desc: "Byråns webbplats" },
  { key: "organizationBankgiro", desc: "Bankgiro" },
  { key: "logo", desc: "Byråns logga — <image src=\"logo\"/> (använd med #if)" },
  { key: "footerSeal", desc: "Sigillet i sidfoten — <image src=\"seal\"/> (använd med #if)" },
];

const FAKTURA_FIELDS: readonly TemplateVariableGroup[] = [
  {
    group: "Fakturan",
    vars: [
      { key: "heading", desc: "Rubriken (Faktura, Kreditfaktura …)" },
      { key: "invoiceNumber", desc: "Fakturanummer" },
      { key: "ocr", desc: "OCR-nummer" },
      { key: "date", desc: "Fakturadag" },
      { key: "dueDate", desc: "Förfallodag" },
      { key: "payable", desc: "Ska fakturan betalas? (använd med #if)" },
      { key: "matterNumber", desc: "Ärendenummer" },
      { key: "matterTitle", desc: "Ärendets titel" },
      { key: "totalLabel", desc: "Etiketten på slutsumman" },
      { key: "total", desc: "Att betala" },
      { key: "totals.exclVat", desc: "Belopp exkl moms" },
      { key: "totals.vatLabel", desc: "Momsens etikett, t.ex. Moms (25%)" },
      { key: "totals.vat", desc: "Moms" },
      { key: "totals.inclVat", desc: "Belopp inkl moms" },
    ],
  },
  {
    group: "Mottagare och byrå",
    vars: [
      { key: "recipient", desc: "Mottagarens namn" },
      { key: "clientName", desc: "Klientens namn" },
      { key: "organizationName", desc: "Byråns namn" },
      { key: "organizationOrgNumber", desc: "Byråns org.nummer" },
      ...LETTER_FIELDS,
    ],
  },
  {
    group: "Sammanställning",
    vars: [
      { key: "summary", desc: "Sammanställningens rader (loop)" },
      { key: "summary[i].label", desc: "Radens benämning" },
      { key: "summary[i].rateLabel", desc: "Timpris" },
      { key: "summary[i].hours", desc: "Timmar" },
      { key: "summary[i].amount", desc: "Belopp" },
      { key: "summaryTotalLabel", desc: "Etiketten på sammanställningens summa" },
      { key: "summaryTotal", desc: "Sammanställningens summa" },
      { key: "showSummaryTotal", desc: "Visa summan? (använd med #if)" },
      { key: "hasSplit", desc: "Finns en uppdelning klient/betalare? (använd med #if)" },
      { key: "splitRows", desc: "Uppdelningens rader (loop)" },
      { key: "splitRows[i].label", desc: "Radens text" },
      { key: "splitRows[i].amount", desc: "Belopp" },
      { key: "settlementRows", desc: "Avräkningstabellens rader (loop)" },
      { key: "settlementRows[i].label", desc: "Avräkning" },
      { key: "settlementRows[i].amount", desc: "Belopp" },
    ],
  },
  {
    group: "Specifikation",
    vars: [
      { key: "hasSpec", desc: "Finns underlag att specificera? (använd med #if)" },
      { key: "showTimeAmounts", desc: "Visa tidens belopp? (använd med #if)" },
      { key: "timeLines", desc: "Alla tidsposter (loop)" },
      { key: "timeLines[i].date", desc: "Datum" },
      { key: "timeLines[i].description", desc: "Beskrivning" },
      { key: "timeLines[i].hours", desc: "Timmar" },
      { key: "timeLines[i].amount", desc: "Belopp" },
      { key: "timeGroups", desc: "Tidsposterna per kategori (loop)" },
      { key: "timeGroups[i].label", desc: "Kategorin" },
      { key: "timeGroups[i].lines", desc: "Kategorins tidsposter (loop, som timeLines)" },
      { key: "timeGroups[i].subtotalLabel", desc: "Delsummans etikett" },
      { key: "timeGroups[i].amount", desc: "Delsumma" },
      { key: "expenseLines", desc: "Utläggen (loop)" },
      { key: "expenseLines[i].date", desc: "Datum" },
      { key: "expenseLines[i].description", desc: "Beskrivning" },
      { key: "expenseLines[i].net", desc: "Netto" },
      { key: "expenseLines[i].gross", desc: "Brutto" },
      { key: "expenseNetTotal", desc: "Summa utlägg netto" },
      { key: "expenseGrossTotal", desc: "Summa utlägg brutto" },
    ],
  },
];

/** Kostnadsräkningens fält (`KrDocumentView`, #2315). */
const KOSTNADSRAKNING_FIELDS: readonly TemplateVariableGroup[] = [
  {
    group: "Kostnadsräkningen",
    vars: [
      { key: "title", desc: "Rubriken, KOSTNADSRÄKNING i mål …" },
      { key: "paymentReference", desc: "Betalningsreferensen (ärendenumret)" },
      { key: "bankgiro", desc: "Bankgiro" },
      { key: "notes", desc: "Noterna under summorna (loop)" },
      { key: "radgivningNotice", desc: "Rådgivningsnotisen (använd med #if)" },
      { key: "placeDate", desc: "Ort och datum" },
      { key: "signatureName", desc: "Försvararens namn" },
      { key: "signatureTitle", desc: "Försvararens titel (använd med #if)" },
      { key: "totals.exclVat", desc: "Belopp exkl moms" },
      { key: "totals.vatLabel", desc: "Momsens etikett, t.ex. Moms (25%)" },
      { key: "totals.vat", desc: "Moms" },
      { key: "totals.inclVat", desc: "Belopp inkl moms" },
    ],
  },
  {
    group: "Mottagare och byrå",
    vars: [
      { key: "recipient", desc: "Domstolen (använd med #if)" },
      { key: "firmName", desc: "Byråns namn" },
      { key: "footerLines", desc: "Sidfotens rader, varje rad en lista med delar (loop)" },
      { key: "logo", desc: "Byråns logga — <image src=\"logo\"/> (använd med #if)" },
      { key: "footerSeal", desc: "Märket i sidfoten — <image src=\"seal\"/> (använd med #if)" },
    ],
  },
  {
    group: "Sammanställning",
    vars: [
      { key: "summaryRows", desc: "Sammanställningens rader (loop)" },
      { key: "summaryRows[i].label", desc: "Radens benämning" },
      { key: "summaryRows[i].quantity", desc: "Tid eller antal" },
      { key: "summaryRows[i].amount", desc: "Belopp" },
    ],
  },
  {
    group: "Arbetsredogörelse",
    vars: [
      { key: "hasSpecification", desc: "Finns något att redovisa? (använd med #if)" },
      { key: "specSections", desc: "Avsnitten per kategori (loop)" },
      { key: "specSections[i].heading", desc: "Avsnittets rubrik" },
      { key: "specSections[i].rows", desc: "Avsnittets poster (loop: date, description, quantity)" },
      { key: "specSections[i].sum", desc: "Avsnittets summa" },
      { key: "expenseSpec", desc: "Utläggen (använd med #if)" },
      { key: "expenseSpec.rows", desc: "Utläggsposterna (loop)" },
      { key: "expenseSpec.rows[i].date", desc: "Datum" },
      { key: "expenseSpec.rows[i].description", desc: "Beskrivning" },
      { key: "expenseSpec.rows[i].quantity", desc: "Antal" },
      { key: "expenseSpec.rows[i].unitPrice", desc: "Á-pris" },
      { key: "expenseSpec.rows[i].amount", desc: "Belopp" },
      { key: "expenseSpec.sum", desc: "Summa utlägg" },
    ],
  },
];

/** Ärendedokumentets fält (#2410): HTML-mallarnas grupper och brevfälten som delarna läser. */
const ARENDEDOKUMENT_FIELDS: readonly TemplateVariableGroup[] = [
  ...TEMPLATE_VARIABLES.filter((g) => g.group !== TEMPLATE_HELPER_GROUP),
  { group: "Brevet", vars: LETTER_FIELDS },
];

/** Vy-modellens fält per sort, i panelens ordning. */
export const ENGINE_FIELD_GROUPS: Readonly<Record<TemplateKind, readonly TemplateVariableGroup[]>> = {
  FAKTURA: FAKTURA_FIELDS,
  KOSTNADSRAKNING: KOSTNADSRAKNING_FIELDS,
  ARENDEDOKUMENT: ARENDEDOKUMENT_FIELDS,
};

/**
 * Delarna en mall av sorten når: standardmallens, och för ett ärendedokument
 * de som ritas ur ärendets vy (inte fakturans betalningsuppgifter och avräkning).
 */
const PART_NAMES: Readonly<Record<TemplateKind, readonly string[]>> = {
  FAKTURA: Object.keys(STANDARD_TEMPLATES.FAKTURA.source.partials),
  KOSTNADSRAKNING: Object.keys(STANDARD_TEMPLATES.KOSTNADSRAKNING.source.partials),
  ARENDEDOKUMENT: ["stilar", "dokumentstilar", "brevhuvud", "sidfot"],
};

function partVariables(kind: TemplateKind): TemplateVariable[] {
  return PART_NAMES[kind].map((name) => ({
    key: `{{> ${name}}}`,
    desc: DOCUMENT_PART_DESCRIPTIONS[name] ?? "Del ur AVA:s standardmall",
  }));
}

/** Variablerna som redigeraren visar för en mall av sorten: fälten, hjälpfunktionerna och delarna. */
export function engineTemplateVariables(kind: TemplateKind): readonly TemplateVariableGroup[] {
  return [
    ...ENGINE_FIELD_GROUPS[kind],
    { group: TEMPLATE_HELPER_GROUP, vars: helperVariables(DOCUMENT_HELPER_DESCRIPTIONS, DOCUMENT_HELPER_ARGS) },
    { group: DOCUMENT_PARTS_GROUP, vars: partVariables(kind) },
  ];
}
