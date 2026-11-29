/**
 * `seed-data` — pure data-generator för docker-firma:n.
 *
 * Exporterar:
 *   - `buildSeed()`  → in-memory dataset (typad per entitet)
 *   - `seedToFiles()` → konverterar till `{path, data}[]` via ENTITY_REGISTRY
 *
 * SOLID: separat ansvar från `seed-firma-local.ts` som äger disk + git.
 * DRY: integrationstesten + seed-scriptet använder samma data så vi inte
 * får två sourcer of truth.
 */

import { TIMKOSTNADSNORM_FTAX_ORE_PER_H } from "@/lib/shared/billing/brottmalstaxa";
import {
  KOSTNADSRAKNING_TEMPLATE_NAME,
  KOSTNADSRAKNING_TEMPLATE_CATEGORY,
  KOSTNADSRAKNING_DEFAULT_HTML,
} from "@/lib/shared/billing/kostnadsrakning-template";
import { kindsFields } from "@/lib/shared/document-kinds";
import {
  ENTITY_REGISTRY,
  type ContactType,
  type InvoiceStatus,
  type MatterStatus,
  type PaymentMethod,
  type PaymentPlanStatus,
  type UserRole,
} from "@/lib/shared/schemas";
import { buildSimpleDocx } from "./docx";

export const ORG_ID = "firma-ab";

/**
 * Rättshjälpstaxan (timkostnadsnormen, F-skatt) — den taxa byråns jurister
 * debiterar i seed-datan. Alias för `TIMKOSTNADSNORM_FTAX_ORE_PER_H` så
 * seed-datan har EN referens att följa när normen räknas upp per år.
 */
const RATTSHJALPSTAXA_ORE_PER_H = TIMKOSTNADSNORM_FTAX_ORE_PER_H;

/**
 * Options för `buildSeed()`. Default = docker-firma:n (`firma-ab` + current-user).
 * Demo-builden kör med demo-args så samma rika dataset används där.
 */
export interface BuildSeedOpts {
  /** Organisation-id som persisteras på alla entiteter. */
  orgId?: string;
  /** ID:t på den "inloggade" användaren. Defaultar till `current-user`
   *  (matchar self-hosted-bootstrap:s ensureCurrentUser). Demo använder
   *  `u-anna` för att matcha gh-pages-demon:s historiska id. */
  currentUserId?: string;
  /** Domän för seedade users-mejl + organization.email. */
  emailDomain?: string;
  /** Visningsnamn för byrån. */
  organizationName?: string;
}

/**
 * Returnera ett Date-objekt N dagar från nu, vid en given timme. Vi returnerar
 * `Date` (inte ISO-sträng) eftersom:
 *   - Smoke-testet matar datan direkt in i DemoDataStore — då måste fält som
 *     `date`/`startAt` redan vara Date (annars kraschar `isoWeek` osv.).
 *   - JSON.stringify konverterar Date → ISO-string automatiskt vid disk-skriv.
 *   - `hydrate-working-copy` revivar tillbaka ISO-strängar till Date vid läs.
 * → Konsistent representation oavsett ingång.
 */
function isoDate(daysFromNow: number, hour = 9): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** Scenariots årsgräns respektive sista händelse, i dagar från ärendets dag 0.
 *  Speglar `scenarios/rattshjalp-arsskifte.ts` — ändras de där måste de ändras här. */
const ARSSKIFTE_DAY_OFFSET = 60;
const ARSSKIFTE_LAST_DAY = 245;

/** Hela dagar mellan två datum (a före b). */
function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/**
 * `createdDaysAgo` för de två ärenden som ska SPÄNNA ÖVER ett årsskifte
 * (2026-0020/0021, #891/#899).
 *
 * De demonstrerar den retroaktiva normhöjningen (1 586 → 1 626 kr), vilket
 * kräver att arbetet faktiskt ligger på båda sidor om ett årsskifte. Det är ett
 * ABSOLUT kalenderfaktum — och ett fast `createdDaysAgo: 255` uttryckte det bara
 * så länge kalendern stod still. Den 12 september 2026 gled dag 0 förbi nyår och
 * ärendena slutade tyst korsa gränsen; demon tappade ett av sina mest
 * genomarbetade fall och `simulate-orchestrate` blev röd i orörd kod (#1098).
 *
 * Ankras därför mot årsskiftet självt: dag 0 hamnar i november, årsgränsen på
 * dag `ARSSKIFTE_DAY_OFFSET`. Ligger det senaste årsskiftet för nära i tiden för
 * att scenariots svans ska rymmas väljs föregående — annars hade en körning i
 * januari lagt tidsposter i framtiden.
 */
function arsskifteCreatedDaysAgo(now: Date = new Date()): number {
  const dec31 = (year: number): Date => new Date(year, 11, 31, 9, 0, 0, 0);
  const tailDays = ARSSKIFTE_LAST_DAY - ARSSKIFTE_DAY_OFFSET;
  let boundary = dec31(now.getFullYear() - 1);
  if (daysBetween(boundary, now) < tailDays) boundary = dec31(now.getFullYear() - 2);
  return daysBetween(boundary, now) + ARSSKIFTE_DAY_OFFSET;
}

/** Exporterad för `test/scripts/seed-arsskifte.test.ts` — invarianten är hela poängen. */
export { arsskifteCreatedDaysAgo, ARSSKIFTE_DAY_OFFSET, ARSSKIFTE_LAST_DAY };

interface UserSeed {
  id: string; email: string; name: string; role: UserRole;
  hourlyRate: number; title: string;
}

function buildUsers(currentUserId: string, emailDomain: string): UserSeed[] {
  return [
    // ALLA debiterar rättshjälpstaxan (timkostnadsnormen, F-skatt) — även David
    // som är biträdande jurist. Taxan läses ur `TIMKOSTNADSNORM_FTAX_ORE_PER_H`
    // (single source of truth i brottmalstaxa.ts) så seed-datan följer med när
    // normen räknas upp; inga hårdkodade ören här.
    { id: currentUserId, email: `user@${emailDomain}`, name: "Anna Advokat", role: "ADMIN", hourlyRate: RATTSHJALPSTAXA_ORE_PER_H, title: "Senior partner" },
    { id: "u-bjorn", email: `bjorn@${emailDomain}`, name: "Björn Bauer", role: "LAWYER", hourlyRate: RATTSHJALPSTAXA_ORE_PER_H, title: "Advokat" },
    { id: "u-cecilia", email: `cecilia@${emailDomain}`, name: "Cecilia Carlsson", role: "LAWYER", hourlyRate: RATTSHJALPSTAXA_ORE_PER_H, title: "Advokat" },
    { id: "u-david", email: `david@${emailDomain}`, name: "David Dahl", role: "ASSISTANT", hourlyRate: RATTSHJALPSTAXA_ORE_PER_H, title: "Biträdande jurist" },
    { id: "u-eva", email: `eva@${emailDomain}`, name: "Eva Eklund", role: "LAWYER", hourlyRate: RATTSHJALPSTAXA_ORE_PER_H, title: "Advokat" },
  ];
}

/** Behåll legacy-export så tester som importerar `USERS` direkt fortsätter funka. */
export const USERS: UserSeed[] = buildUsers("current-user", "firma.local");

interface ContactSeed {
  id: string; name: string;
  contactType: ContactType;
  personalNumber?: string; orgNumber?: string; email?: string; phone?: string;
}

export const CONTACTS: ContactSeed[] = [
  { id: "c-andersson", name: "Anna Andersson", contactType: "PERSON", personalNumber: "19850412-1234", email: "anna@example.se", phone: "070-1112233" },
  { id: "c-bergman", name: "Björn Bergman", contactType: "PERSON", personalNumber: "19790823-5678", email: "bjorn@example.se", phone: "070-2223344" },
  { id: "c-carlsson", name: "Cecilia Carlsson", contactType: "PERSON", personalNumber: "19911105-9012", email: "cecilia@example.se", phone: "070-3334455" },
  { id: "c-davidsson", name: "David Davidsson", contactType: "PERSON", personalNumber: "19660301-3456", email: "david@example.se", phone: "070-4445566" },
  { id: "c-ek", name: "Erika Ek", contactType: "PERSON", personalNumber: "19880717-7890", email: "erika@example.se", phone: "070-5556677" },
  { id: "c-falk", name: "Fredrik Falk", contactType: "PERSON", personalNumber: "19720902-2345", email: "fredrik@example.se", phone: "070-6667788" },
  { id: "c-gustafsson", name: "Greta Gustafsson", contactType: "PERSON", personalNumber: "19951229-6789", email: "greta@example.se", phone: "070-7778899" },
  { id: "c-brf-eken", name: "BRF Eken", contactType: "COMPANY", orgNumber: "716000-1111", email: "styrelsen@brfeken.se", phone: "08-111111" },
  { id: "c-aktiebolaget-tand", name: "Aktiebolaget Tand & Trä", contactType: "COMPANY", orgNumber: "556001-2222", email: "info@tandtra.se", phone: "08-222222" },
  { id: "c-byggfirma", name: "Byggfirma Stenhammar AB", contactType: "COMPANY", orgNumber: "556002-3333", email: "kontakt@stenhammar.se", phone: "08-333333" },
  { id: "c-tingsratten-sthlm", name: "Stockholms tingsrätt", contactType: "COURT", orgNumber: "202100-2742", email: "stockholms.tingsratt@dom.se" },
  { id: "c-hovratten-svea", name: "Svea hovrätt", contactType: "COURT", orgNumber: "202100-2718", email: "svea.hovratt@dom.se" },
  { id: "c-tingsratten-gbg", name: "Göteborgs tingsrätt", contactType: "COURT", orgNumber: "202100-2734", email: "goteborgs.tingsratt@dom.se" },
  { id: "c-folksam", name: "Folksam", contactType: "INSURANCE_COMPANY", orgNumber: "502006-1619", email: "skador@folksam.se" },
  { id: "c-trygg-hansa", name: "Trygg-Hansa", contactType: "INSURANCE_COMPANY", orgNumber: "516401-7799", email: "skador@trygghansa.se" },
  { id: "c-advokatbyran-nord", name: "Advokatbyrån Nord AB", contactType: "LAW_FIRM", orgNumber: "556003-4444", email: "kontor@nord-advokat.se" },
  { id: "c-skatteverket", name: "Skatteverket", contactType: "AUTHORITY", orgNumber: "202100-5448", email: "huvudkontoret@skatteverket.se" },
];

interface MatterSeed {
  id: string; matterNumber: string; title: string;
  status: MatterStatus; matterType: string;
  paymentMethod: PaymentMethod;
  description: string;
  klientId: string; motpartId?: string; domstolId?: string;
  createdDaysAgo: number;
  isTaxeArende?: boolean;
  /** Endast för taxa-ärenden (DVFS 2025:6). */
  taxaLevel?: 1 | 2 | 3 | 4;
  taxaHuvudforhandlingMin?: number;
  taxaHasFTax?: boolean;
  /** Klientens självrisk-/kostnadsandel i bips (4000 = 40 %). */
  clientShareBips?: number;
  /** Rättshjälpens timtak (rättshjälpslagen: 100 tim). */
  rattshjalpMaxTimmar?: number;
  /** Rättsskyddets tak (öre) + lägsta självrisk (öre) ur försäkringsbeslutet (#899). */
  rattsskyddMaxOre?: number;
  rattsskyddSjalvriskMinOre?: number;
}

export const MATTERS: MatterSeed[] = [
  { id: "m-001-vardnad", matterNumber: "2026-0001", title: "Vårdnadstvist Andersson", status: "ACTIVE", matterType: "Familjerätt", paymentMethod: "RATTSHJALP", description: "Vårdnadstvist gällande gemensam dotter, 5 år.", klientId: "c-andersson", motpartId: "c-bergman", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 95 },
  { id: "m-002-bostadsratt", matterNumber: "2026-0002", title: "Bostadsrätt – tvist BRF Eken", status: "ACTIVE", matterType: "Fastighetsrätt", paymentMethod: "RATTSSKYDD", description: "Tvist om underhållsansvar efter vattenskada.", klientId: "c-carlsson", motpartId: "c-brf-eken", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 78 },
  { id: "m-003-arvskifte", matterNumber: "2026-0003", title: "Arvskifte Davidsson", status: "CLOSED", matterType: "Familjerätt", paymentMethod: "PRIVAT", description: "Bouppteckning och arvskifte efter avliden förälder.", klientId: "c-davidsson", createdDaysAgo: 160 },
  { id: "m-004-trafikolycka", matterNumber: "2026-0004", title: "Trafikskada Ek mot Folksam", status: "ACTIVE", matterType: "Skadestånd", paymentMethod: "RATTSSKYDD", description: "Personskada vid trafikolycka. Tvist om ersättningens storlek.", klientId: "c-ek", motpartId: "c-folksam", createdDaysAgo: 60 },
  { id: "m-005-uppsagning", matterNumber: "2026-0005", title: "Uppsägning Falk vs AB Tand & Trä", status: "ACTIVE", matterType: "Arbetsrätt", paymentMethod: "PRIVAT", description: "Felaktig uppsägning av personliga skäl.", klientId: "c-falk", motpartId: "c-aktiebolaget-tand", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 42 },
  { id: "m-006-entreprenad", matterNumber: "2026-0006", title: "Entreprenadtvist Byggfirma Stenhammar", status: "ACTIVE", matterType: "Entreprenadrätt", paymentMethod: "PRIVAT", description: "Tvist om ÄTA-arbeten och slutbesiktning.", klientId: "c-gustafsson", motpartId: "c-byggfirma", domstolId: "c-tingsratten-gbg", createdDaysAgo: 50 },
  { id: "m-007-bodelning", matterNumber: "2026-0007", title: "Bodelning Bergman", status: "ACTIVE", matterType: "Familjerätt", paymentMethod: "PRIVAT", description: "Bodelning efter äktenskapsskillnad.", klientId: "c-bergman", motpartId: "c-andersson", createdDaysAgo: 30 },
  { id: "m-008-skattetvist", matterNumber: "2026-0008", title: "Skattetvist Tand & Trä AB", status: "ACTIVE", matterType: "Skatterätt", paymentMethod: "PRIVAT", description: "Överklagan av Skatteverkets omprövningsbeslut.", klientId: "c-aktiebolaget-tand", motpartId: "c-skatteverket", createdDaysAgo: 25 },
  { id: "m-009-konsumenttvist", matterNumber: "2026-0009", title: "Konsumenttvist Ek mot byggfirma", status: "CLOSED", matterType: "Konsumenträtt", paymentMethod: "RATTSSKYDD", description: "Felaktigt utförd badrumsrenovering.", klientId: "c-ek", motpartId: "c-byggfirma", createdDaysAgo: 220 },
  { id: "m-010-vardnad-2", matterNumber: "2026-0010", title: "Umgängestvist Carlsson", status: "ACTIVE", matterType: "Familjerätt", paymentMethod: "RATTSHJALP", description: "Umgänge med boförälder efter separation.", klientId: "c-carlsson", motpartId: "c-davidsson", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 15, clientShareBips: 4000, rattshjalpMaxTimmar: 100 },
  { id: "m-011-overklagan", matterNumber: "2026-0011", title: "Överklagan Bergman", status: "ACTIVE", matterType: "Förvaltningsrätt", paymentMethod: "PRIVAT", description: "Överklagan av beslut från Migrationsverket.", klientId: "c-bergman", motpartId: "c-skatteverket", createdDaysAgo: 8 },
  { id: "m-012-skadestand-tha", matterNumber: "2026-0012", title: "Skadestånd Trygg-Hansa", status: "ACTIVE", matterType: "Skadestånd", paymentMethod: "RATTSSKYDD", description: "Inbrottsskada och tvist om självrisk.", klientId: "c-gustafsson", motpartId: "c-trygg-hansa", createdDaysAgo: 5 },
  { id: "m-013-hyra", matterNumber: "2025-0013", title: "Hyresvärdstvist Falk", status: "ARCHIVED", matterType: "Hyresrätt", paymentMethod: "PRIVAT", description: "Avhysning pga obetalda hyror — avgjort 2025.", klientId: "c-falk", createdDaysAgo: 400 },
  { id: "m-014-bolagsstamma", matterNumber: "2026-0014", title: "Klanderlig bolagsstämma", status: "ACTIVE", matterType: "Bolagsrätt", paymentMethod: "PRIVAT", description: "Klander av bolagsstämmobeslut i AB Tand & Trä.", klientId: "c-davidsson", motpartId: "c-aktiebolaget-tand", createdDaysAgo: 12 },
  { id: "m-015-immaterialratt", matterNumber: "2026-0015", title: "Varumärkesintrång Stenhammar", status: "ACTIVE", matterType: "Immaterialrätt", paymentMethod: "PRIVAT", description: "Påstått varumärkesintrång på \"Stenhammar\".", klientId: "c-byggfirma", createdDaysAgo: 22 },
  // Brottmål — offentlig försvarare. Brottmålstaxan tillämpas som default;
  // domstolen kan frångå taxan ifall avsevärt mer arbete krävts.
  { id: "m-016-brottmal-rh", matterNumber: "2026-0016", title: "Brottmål — rattfylleri Falk", status: "ACTIVE", matterType: "Brottmål", paymentMethod: "OFFENTLIGT_UPPDRAG", description: "Förordnad offentlig försvarare vid Stockholms tingsrätt.", klientId: "c-falk", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 18, isTaxeArende: true, taxaLevel: 1, taxaHuvudforhandlingMin: 95, taxaHasFTax: true },
  { id: "m-017-brottmal-omf", matterNumber: "2026-0017", title: "Brottmål — omfattande utredning Davidsson", status: "ACTIVE", matterType: "Brottmål", paymentMethod: "OFFENTLIGT_UPPDRAG", description: "Frångångstaxa pga väsentligt mer arbete (komplex bevisning).", klientId: "c-davidsson", domstolId: "c-hovratten-svea", createdDaysAgo: 35, isTaxeArende: false },
  { id: "m-018-brottmal-ekobrott", matterNumber: "2026-0018", title: "Brottmål — ekobrott Carlsson", status: "ACTIVE", matterType: "Brottmål", paymentMethod: "OFFENTLIGT_UPPDRAG", description: "Misstanke om grovt bokföringsbrott. Omfattande material — kostnadsräkning skickas till domstol istället för enligt taxa.", klientId: "c-carlsson", domstolId: "c-tingsratten-sthlm", createdDaysAgo: 28, isTaxeArende: false },
  // Överklagandespåret (#828 steg 6): tingsrätten satte ned arvodet, nedsättningen
  // är överklagad och ärendet väntar på hovrätten. Utan ett ärende som VILAR i det
  // läget syns varken ÖVERKLAGAD-statusen eller knappen "Registrera hovrättens
  // beslut" i demon — trots att hela state-maskinen finns i koden.
  { id: "m-019-brottmal-overklagad", matterNumber: "2026-0019", title: "Brottmål — nedsatt arvode Bergman", status: "ACTIVE", matterType: "Brottmål", paymentMethod: "OFFENTLIGT_UPPDRAG", description: "Tingsrätten satte ned det yrkade arvodet med 25 %. Nedsättningen är överklagad till hovrätten.", klientId: "c-bergman", domstolId: "c-hovratten-svea", createdDaysAgo: 60, isTaxeArende: false },
  // Rättshjälp med TIDSVARIERANDE avgift (#878): klienten var arbetslös (5 %), fick
  // jobb (40 %) och blev arbetslös igen (5 %). Aconton ställdes ut vid de löpande
  // satserna; rättshjälpsmyndighetens SLUTLIGA helhetsbeslut blev 5 % → klienten
  // överfakturerades (särskilt via 40 %-acontot) → kreditfaktura. clientShareBips =
  // det slutliga helhetsbeslutet (5 %). Egen tidslogg (nedan) → deterministiskt arvode.
  // 2026-0021 (#899/#903): SPEGLAR Fredrik Falks vårdnadstvist (2026-0020) men här
  // BEVILJAR försäkringen rättsskydd (i st.f. rättshjälps-vägen efter avslag). Positivt
  // besked: högst 100 tim arvode, självrisk 20 % dock lägst 1 800 kr → försäkringen tar
  // merparten, klienten bara självrisken (golvet 1 800 kr slår in vid litet arbete).
  { id: "m-021-rattsskydd-positivt", matterNumber: "2026-0021", title: "Vårdnadstvist — rättsskydd beviljat Falk", status: "ACTIVE", matterType: "Familjerätt", paymentMethod: "RATTSSKYDD", description: "Speglar Fredrik Falks vårdnadstvist (jfr 2026-0020, rättshjälp) men här BEVILJAR försäkringen rättsskydd (100 tim arvode, självrisk 20 % dock lägst 1 800 kr). Större ärende som börjar nov 2025 och går över årsskiftet: löpande aconto-fakturor till klienten på självrisken (några 2025, några 2026), slutfaktura till försäkringen som PRUTAR — och då bär KLIENTEN mellanskillnaden (skillnad mot rättshjälp där byrån bär prutningen).", klientId: "c-falk", motpartId: "c-bergman", domstolId: "c-tingsratten-sthlm", createdDaysAgo: arsskifteCreatedDaysAgo(), clientShareBips: 2000, rattsskyddMaxOre: 16_260_000, rattsskyddSjalvriskMinOre: 180_000 },
  { id: "m-020-rattshjalp-varierande", matterNumber: "2026-0020", title: "Vårdnadstvist — varierande rättshjälp Falk", status: "ACTIVE", matterType: "Familjerätt", paymentMethod: "RATTSHJALP", description: "Rättshjälp över ett årsskifte (start nov 2025, norm 1 586 kr → 2026 norm 1 626 kr) med varierande avgift (arbetslös 5 % → anställd 40 % → arbetslös 5 %) och tidsspillan. Vid slutregleringen räknas HELA ärendet om på 2026 års norm (retroaktiv höjning) — skillnaden regleras på slutfakturorna till klient + domstol. Myndighetens slutliga avgift: 5 %.", klientId: "c-falk", motpartId: "c-bergman", domstolId: "c-tingsratten-sthlm", createdDaysAgo: arsskifteCreatedDaysAgo(), clientShareBips: 500, rattshjalpMaxTimmar: 100 },
];

// ASSIGN_USERS härleds inuti buildSeed() från de aktuella users — så ifall
// buildSeed:s currentUserId-opt sätts till "u-anna" hamnar det id:t här.

export interface SeedDataset {
  organizations: Record<string, unknown>[];
  offices: Record<string, unknown>[];
  users: Record<string, unknown>[];
  contacts: Record<string, unknown>[];
  matters: Record<string, unknown>[];
  matterContacts: Record<string, unknown>[];
  documents: Record<string, unknown>[];
  timeEntries: Record<string, unknown>[];
  expenses: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  calendarEvents: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  documentTemplates: Record<string, unknown>[];
  conflictChecks: Record<string, unknown>[];
  paymentPlans: Record<string, unknown>[];
  paymentPlanReminders: Record<string, unknown>[];
  serviceNotes: Record<string, unknown>[];
  /** Faktureringskörningar — kostnadsräkningarnas livscykel (#828, #1021). */
  billingRuns: Record<string, unknown>[];
  /** Utskickshistorik per utställd faktura (#1021). */
  invoiceDispatches: Record<string, unknown>[];
  /** Byråns standardvyer för listor (Inställningar → Standardvyer). */
  orgPreferences: Record<string, unknown>[];
}

/** Nullbara matter-fält som defaultar till null i seed-raden. */
const MATTER_NULLABLE_FIELDS: readonly (keyof MatterSeed)[] = [
  "taxaLevel", "taxaHuvudforhandlingMin", "clientShareBips",
  "rattshjalpMaxTimmar", "rattsskyddMaxOre", "rattsskyddSjalvriskMinOre",
];

/** MATTERS-mall → matter-rad. Nullbara fält via loop (håller komplexitet ≤8, #199). */
function toMatterRow(m: MatterSeed, orgId: string): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: m.id, organizationId: orgId, matterNumber: m.matterNumber, title: m.title,
    description: m.description, status: m.status, matterType: m.matterType,
    paymentMethod: m.paymentMethod, paymentMethodNote: null,
    paymentMethodDecidedAt: isoDate(-m.createdDaysAgo + 5),
    isTaxeArende: m.isTaxeArende ?? false,
    taxaHasFTax: m.taxaHasFTax ?? true,
    createdAt: isoDate(-m.createdDaysAgo),
    updatedAt: isoDate(-Math.max(1, m.createdDaysAgo - 7)),
  };
  for (const f of MATTER_NULLABLE_FIELDS) row[f] = m[f] ?? null;
  return row;
}

export function buildSeed(opts: BuildSeedOpts = {}): SeedDataset {
  const orgId = opts.orgId ?? ORG_ID;
  const currentUserId = opts.currentUserId ?? "current-user";
  const emailDomain = opts.emailDomain ?? "firma.local";
  const organizationName = opts.organizationName ?? "Firma Advokatbyrå AB";
  const users = buildUsers(currentUserId, emailDomain);
  const ASSIGN_USERS = users.map((u) => u.id);

  const out: SeedDataset = {
    organizations: [{
      id: orgId, name: organizationName, orgNumber: "556999-9999",
      email: `kontor@${emailDomain}`, phone: "08-100 100",
      address: "Storgatan 1, 111 11 Stockholm",
      accontoThresholdOre: 150_000, // 1500 kr — gränsbelopp för aconto-utskick (#885)
      // Byråns standardåtgärder (#956): samma beskrivning + tidsåtgång för alla.
      // Tiden är en huvudregel — handläggaren justerar per ärende vid behov.
      standardAtgarder: [
        {
          id: "inledande-atgarder", stage: "OPENING", minutes: 30, kind: "ARBETE",
          description: "Inledande åtgärder och genomgång av handlingar",
          paymentMethods: [], billable: true, active: true,
        },
        {
          id: "avslutande-atgarder", stage: "CLOSING", minutes: 45, kind: "ARBETE",
          description: "Avslutande åtgärder inklusive mottagande av dom och kontakt med huvudman",
          paymentMethods: [], billable: true, active: true,
        },
      ],
      // Byråns reseplatser (#2294), så att Inställningar → Resor inte står tom.
      // Påhittade, allmänna platser; restid och mil tur och retur från kontoret.
      travelPlaces: [
        { id: "resa-tingsratten", name: "Tingsrätten", keywords: ["tingsrätt"], minutes: 90, mil: 4, text: null },
        { id: "resa-haktet", name: "Häktet", keywords: ["häkte"], minutes: 60, mil: 3, text: "Besök hos klienten på häktet" },
      ],
      // Etiketterna dokument kan taggas med (Inställningar → Dokument-etiketter).
      documentKinds: [...DOCUMENT_KINDS],
      // Ärendetyperna (#1656): de som demons ärenden redan har, så att valet
      // och Inställningar → Ärendetyper inte står tomma. Ingen markeras som
      // offentligt uppdrag — det styr faktureringen och ändras inte här.
      matterTypes: [...new Set(MATTERS.map((m) => m.matterType))],
      createdAt: isoDate(-365), updatedAt: isoDate(-30),
    }],
    // Kontoren som står i dokumentens sidfot (Inställningar → Kontor).
    offices: [{
      id: "o-sthlm", organizationId: orgId, name: "Stockholm — huvudkontor",
      address: "Storgatan 1, 111 11 Stockholm", phone: "08-100 100", email: `kontor@${emailDomain}`, isMain: true,
      createdAt: isoDate(-365), updatedAt: isoDate(-365),
    }, {
      id: "o-gbg", organizationId: orgId, name: "Göteborg",
      address: "Kungsportsavenyen 10, 411 36 Göteborg", phone: "031-100 100", email: `goteborg@${emailDomain}`, isMain: false,
      createdAt: isoDate(-200), updatedAt: isoDate(-200),
    }],
    users: users.map((u) => ({
      id: u.id, organizationId: orgId, email: u.email, name: u.name,
      // Juristens timarvode (#1206) — övriga kategorier ärver det.
      title: u.title, role: u.role, hourlyRates: { ARBETE: u.hourlyRate }, mileageRate: 250,
      active: true,
      createdAt: isoDate(-200), updatedAt: isoDate(-30),
    })),
    contacts: CONTACTS.map((c) => ({
      id: c.id, organizationId: orgId, name: c.name, contactType: c.contactType,
      personalNumber: c.personalNumber ?? null, orgNumber: c.orgNumber ?? null,
      email: c.email ?? null, phone: c.phone ?? null,
      address: null, notes: null,
      createdAt: isoDate(-180), updatedAt: isoDate(-30),
    })),
    matters: MATTERS.map((m) => toMatterRow(m, orgId)),
    matterContacts: [],
    documents: [],
    timeEntries: [],
    expenses: [],
    invoices: [],
    payments: [],
    calendarEvents: [],
    tasks: [],
    documentTemplates: [],
    conflictChecks: [],
    paymentPlans: [],
    paymentPlanReminders: [],
    serviceNotes: [],
    billingRuns: [],
    invoiceDispatches: [],
    orgPreferences: buildOrgPreferences(orgId, currentUserId),
  };

  out.matterContacts = buildMatterContacts(orgId);

  out.documents = buildDocuments(orgId, users);

  out.timeEntries = buildTimeEntries(orgId, users);

  out.expenses = buildExpenses(orgId, users);

  out.invoices = buildInvoices(orgId);

  const plan = buildPaymentPlans({ orgId, currentUserId, invoices: out.invoices });
  out.payments = plan.payments;
  out.paymentPlans = plan.paymentPlans;
  out.paymentPlanReminders = plan.paymentPlanReminders;

  // Efter plan-bygget: statusarna är slutgiltiga, så fryst-länkningen ser
  // fakturornas verkliga tillstånd.
  linkFrozenWork(out.timeEntries, out.invoices);

  // Tidslinjen knyts ihop sist (#1021): `paidAt` härleds ur den betalning som
  // fullbordar täckningen, och utskicken dateras ur fakturornas utställning.
  stampPaidAt(out.invoices, out.payments);
  out.billingRuns = buildBillingRuns(orgId);
  out.invoiceDispatches = buildInvoiceDispatches(out.invoices, currentUserId);

  out.calendarEvents = buildCalendarEvents(orgId, ASSIGN_USERS);
  out.tasks = buildTasks(orgId, ASSIGN_USERS);
  out.documentTemplates = buildTemplates(orgId, currentUserId);
  out.conflictChecks = buildConflictChecks(currentUserId);
  out.serviceNotes = buildServiceNotes(orgId, ASSIGN_USERS);

  return out;
}

/** Etiketterna byrån taggar dokument med. */
/** Demobyråns egna dokumenttyper (ADR 0038), utöver de inbyggda. */
const DOCUMENT_KINDS = ["Korrespondens", "Ansökan"] as const;

/**
 * Byråns standardvyer (Inställningar → Standardvyer): sortering för listor som
 * alla på byrån ser tills de gör egna val. Kolumnnycklarna är listornas egna.
 */
function buildOrgPreferences(orgId: string, adminId: string): SeedDataset["orgPreferences"] {
  const row = (key: string, prefs: Record<string, unknown>) => ({
    id: `op-${key.replace(/\W+/g, "-")}`, organizationId: orgId, key, prefs, createdById: adminId,
    createdAt: isoDate(-60), updatedAt: isoDate(-60),
  });
  return [
    row("list.invoices", { sortBy: "invoiceDate", sortDir: "desc" }),
    row("list.contacts", { sortBy: "name", sortDir: "asc" }),
  ];
}

/** Tjänsteanteckningar (#348) — 2-3 per aktivt ärende, spridda författare/datum. */
function buildServiceNotes(orgId: string, assignUsers: string[]): SeedDataset["serviceNotes"] {
  const out: SeedDataset["serviceNotes"] = [];
  const texts = [
    "Telefonsamtal med klienten — gick igenom nästa steg och tidplan.",
    "Genomgång av motpartens svaromål; noterade två svaga punkter.",
    "Kort avstämning med domstolen om förhandlingsdatum.",
    "Klienten inkom med kompletterande underlag, diarieförde.",
    "Övervägande kring förlikningsbud — bevakar klientens instruktion.",
  ];
  const activeMatters = MATTERS.filter((m) => m.status === "ACTIVE");
  let seq = 0;
  activeMatters.forEach((matter, mi) => {
    const count = 2 + (mi % 2); // 2-3 per aktivt ärende
    for (let j = 0; j < count; j++) {
      seq++;
      const authorId = assignUsers[(mi + j) % assignUsers.length];
      const daysAgo = (seq * 2) + 1;
      const d = isoDate(-daysAgo, 9 + (j % 6));
      const pad = (n: number) => String(n).padStart(2, "0");
      out.push({
        id: `sn-${String(seq).padStart(3, "0")}`,
        organizationId: orgId,
        matterId: matter.id,
        authorId,
        date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
        time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
        text: texts[seq % texts.length],
        createdAt: d,
        updatedAt: d,
      });
    }
  });
  return out;
}

// ─── Per-entitet-byggare (utbrutna ur buildSeed för max-lines, #6) ──────────

function buildMatterContacts(orgId: string): SeedDataset["matterContacts"] {
  const out: SeedDataset["matterContacts"] = [];
  // matterContacts — klient + (motpart, motpartsombud, domstol där relevant).
  for (const m of MATTERS) {
    const created = isoDate(-m.createdDaysAgo);
    out.push({ id: `mc-${m.id}-klient`, matterId: m.id, contactId: m.klientId, role: "KLIENT", organizationId: orgId, createdAt: created });
    if (m.motpartId) {
      out.push({ id: `mc-${m.id}-motpart`, matterId: m.id, contactId: m.motpartId, role: "MOTPART", organizationId: orgId, createdAt: created });
      // Motpartsombud (advokatbyrå) — gör parts-vyn fylligare + jäv-träffar rikare.
      out.push({ id: `mc-${m.id}-ombud`, matterId: m.id, contactId: "c-advokatbyran-nord", role: "MOTPARTSOMBUD", organizationId: orgId, createdAt: created });
    }
    if (m.domstolId) out.push({ id: `mc-${m.id}-domstol`, matterId: m.id, contactId: m.domstolId, role: "DOMSTOL", organizationId: orgId, createdAt: created });
  }
  return out;
}

function buildDocuments(orgId: string, users: UserSeed[]): SeedDataset["documents"] {
  const out: SeedDataset["documents"] = [];
  // documents — 20 PDF + 20 DOCX. Faktiska binärfiler skrivs av
  // `seed-firma-local.ts` via `generateDocumentBytes()` exporterad nedan.
  // `type` = dokumentets typ (ADR 0038, inbyggd kod); `baseName` = filnamnet.
  const docKinds = [
    { type: "STAMNING", baseName: "Stämningsansökan" },
    { type: "INLAGA", baseName: "Svaromål" },
    { type: "BEVIS", baseName: "Bevisförteckning" },
    { type: "DOM", baseName: "Dom" },
    { type: "FULLMAKT", baseName: "Fullmakt" },
    { type: "AVTAL", baseName: "Avtal" },
    { type: "BEVIS", baseName: "Bilaga" },
    { type: "INLAGA", baseName: "Yttrande" },
  ];
  const formats: Array<{ ext: "pdf" | "docx"; mime: string; count: number }> = [
    { ext: "pdf", mime: "application/pdf", count: 20 },
    { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", count: 20 },
  ];
  let docSeq = 0;
  for (const fmt of formats) {
    for (let i = 0; i < fmt.count; i++) {
      const matter = MATTERS[i % MATTERS.length];
      const k = docKinds[i % docKinds.length];
      const uploader = users[i % users.length];
      if (!matter || !k || !uploader) continue;
      const id = `doc-${fmt.ext}-${String(i + 1).padStart(2, "0")}`;
      const daysAgo = (docSeq * 2) + 3;
      docSeq++;
      out.push({
        id, organizationId: orgId, matterId: matter.id, folderId: null,
        fileName: `${k.baseName} ${matter.matterNumber}.${fmt.ext}`,
        mimeType: fmt.mime,
        sizeBytes: 0, // fylls i av seed-script efter att binärfilen genererats
        storagePath: `documents/content/${id}.${fmt.ext}`, version: 1,
        uploadedById: uploader.id,
        title: `${k.baseName} ${matter.matterNumber}`,
        ...kindsFields([k.type], true),
        summary: `${k.baseName} för ärende ${matter.matterNumber} — ${matter.title}. Skapat som demo-data med svenska tecken (å, ä, ö).`,
        analyzedAt: isoDate(-daysAgo + 1), analysisStatus: "DONE",
        createdAt: isoDate(-daysAgo), updatedAt: isoDate(-daysAgo + 1),
      });
    }
  }
  return out;
}

function buildTimeEntries(orgId: string, users: UserSeed[]): SeedDataset["timeEntries"] {
  const out: SeedDataset["timeEntries"] = [];
  // time entries — 4-6 per aktivt ärende (annars ser ärende-vyn tom ut).
  const tasks = ["Genomgång av handlingar", "Klientmöte", "Skrivit inlaga", "Telefon med motpart", "Förberedelse inför huvudförhandling", "Granskning av dom", "Möte med domstolen", "Korrespondens", "Förlikningsdiskussion", "Strategisk analys"];
  const activeMatters = MATTERS.filter((m) => m.status === "ACTIVE");
  let teSeq = 0;
  activeMatters.forEach((matter, mi) => {
    // Umgängestvist Carlsson (m-010) + varierande-rättshjälp (m-020) har dedikerade,
    // kronologiskt koherenta tidsloggar — se nedan (#862/#878).
    if (matter.id === "m-010-vardnad-2" || matter.id === "m-020-rattshjalp-varierande") return;
    const count = 4 + (mi % 3); // 4,5,6,4,5,6…
    for (let j = 0; j < count; j++) {
      teSeq++;
      const user = users[(mi + j) % users.length];
      if (!user) continue;
      const daysAgo = (teSeq * 2) + 1;
      out.push({
        id: `te-${String(teSeq).padStart(3, "0")}`,
        organizationId: orgId,
        userId: user.id, matterId: matter.id, date: isoDate(-daysAgo, 14),
        minutes: 30 + ((teSeq * 17) % 6) * 15,
        description: `${tasks[teSeq % tasks.length]} (${matter.title.slice(0, 30)})`,
        hourlyRate: user.hourlyRate, billable: teSeq % 8 !== 6,
        invoiceId: null, createdAt: isoDate(-daysAgo, 14), updatedAt: isoDate(-daysAgo, 14),
      });
    }
  });
  appendVardnad2TimeEntries(out, orgId, users);
  appendVaryingRattshjalpTimeEntries(out, orgId, users);
  appendHearingEntries(out, orgId, users);
  return out;
}

/**
 * En "Deltagit i förhandling"-post (`kind: FORHANDLING`) i varje ärende med en
 * kostnadsräkning: en räkning till domstol förutsätter en förhandling, och utan
 * posten visar dialogen varken förhandlingsklockan eller brottmålstaxan
 * (#1494). Posten räknas inte som arbete (`isKrWorkEntry`).
 */
function appendHearingEntries(out: SeedDataset["timeEntries"], orgId: string, users: UserSeed[]): void {
  const lawyer = users.find((u) => u.role === "LAWYER") ?? users[0];
  if (!lawyer) return;
  for (const run of BILLING_RUN_SEEDS) {
    const date = isoDate(-(run.daysAgo + 7), 9);
    out.push({
      id: `te-forhandling-${run.id}`,
      organizationId: orgId,
      userId: lawyer.id, matterId: run.matterId, date,
      minutes: 95, kind: "FORHANDLING",
      description: "Deltagit i förhandling (huvudförhandling)",
      hourlyRate: lawyer.hourlyRate, billable: true,
      invoiceId: null, createdAt: date, updatedAt: date,
    });
  }
}

/**
 * Dedikerad tidslogg för "Vårdnadstvist — varierande rättshjälp" (m-020) (#878):
 * arbete spritt över ~120 dagar så aconton hinner ställas ut vid olika
 * rättshjälpsavgifts-satser (arbetslös/anställd/arbetslös). Totalt 9,5 tim, som
 * alla ingår i kostnadsräkningen. Rådgivningsmötet loggas INTE här: rådgivnings-
 * fakturan (`invoice.createRadgivning`, auto-skapad av panelen) registrerar själv
 * mötets låsta tidspost (#1205).
 */
function appendVaryingRattshjalpTimeEntries(out: SeedDataset["timeEntries"], orgId: string, users: UserSeed[]): void {
  const lawyer = users.find((u) => u.role === "LAWYER") ?? users[0];
  if (!lawyer) return;
  const rows: Array<{ daysAgo: number; minutes: number; description: string }> = [
    { daysAgo: 100, minutes: 90, description: "Genomgång av handlingar (klient arbetslös, 5 % avgift)" },
    { daysAgo: 70, minutes: 120, description: "Förhandlingsförberedelse och inlaga" },
    { daysAgo: 55, minutes: 90, description: "Klientmöte (klient fått anställning, 40 % avgift)" },
    { daysAgo: 40, minutes: 120, description: "Sammanträde i tingsrätten" },
    { daysAgo: 20, minutes: 90, description: "Uppföljning och korrespondens (klient åter arbetslös, 5 %)" },
    { daysAgo: 8, minutes: 60, description: "Slutförberedelse inför avgörande" },
  ];
  rows.forEach((r, i) => {
    out.push({
      id: `te-m020-${i + 1}`,
      organizationId: orgId,
      userId: lawyer.id, matterId: "m-020-rattshjalp-varierande", date: isoDate(-r.daysAgo, 9),
      minutes: r.minutes, description: r.description,
      hourlyRate: lawyer.hourlyRate, billable: true,
      invoiceId: null, createdAt: isoDate(-r.daysAgo, 9), updatedAt: isoDate(-r.daysAgo, 9),
    });
  });
}

/**
 * Dedikerad tidslogg för "Umgängestvist Carlsson" (m-010, rättshjälp) (#862):
 * några arbetsposter — totalt 4,75 tim så ärendet får ett rimligt antal timmar.
 * Ärendet skapades för 15 dagar sedan. Rådgivningsmötet registreras av rådgivnings-
 * fakturan som en låst post (#1205), inte här.
 */
function appendVardnad2TimeEntries(out: SeedDataset["timeEntries"], orgId: string, users: UserSeed[]): void {
  const lawyer = users.find((u) => u.role === "LAWYER") ?? users[0];
  if (!lawyer) return;
  const rows: Array<{ daysAgo: number; minutes: number; description: string }> = [
    { daysAgo: 11, minutes: 60, description: "Genomgång av handlingar och underlag" },
    { daysAgo: 8, minutes: 90, description: "Upprättande av inlaga till tingsrätten" },
    { daysAgo: 4, minutes: 75, description: "Telefonkontakt med motpartens ombud" },
    { daysAgo: 2, minutes: 60, description: "Förberedelse inför sammanträde" },
  ];
  rows.forEach((r, i) => {
    out.push({
      id: `te-m010-${i + 1}`,
      organizationId: orgId,
      userId: lawyer.id, matterId: "m-010-vardnad-2", date: isoDate(-r.daysAgo, 9),
      minutes: r.minutes, description: r.description,
      hourlyRate: lawyer.hourlyRate, billable: true,
      invoiceId: null, createdAt: isoDate(-r.daysAgo, 9), updatedAt: isoDate(-r.daysAgo, 9),
    });
  });
}

function buildExpenses(orgId: string, users: UserSeed[]): SeedDataset["expenses"] {
  const out: SeedDataset["expenses"] = [];
  // expenses
  // `vatRate` är satsen BYRÅN BETALADE (persontransport 6 %, restaurang 12 %,
  // myndighetsavgift 0 %, övrigt 25 %). Den räknas av innan utlägget debiteras
  // vidare med 25 % enligt NJA 2005 s. 606 (#975) — den är alltså inte satsen
  // klienten ser. `amount` är kvitto-beloppet inkl moms; lagras NETTO per #782.
  //
  // `passThrough` markerar ÄKTA utlägg: fakturan ställd till klienten, byrån har
  // bara förmedlat betalningen → vidarefaktureras utan moms. Domstolsavgiften är
  // det typiska fallet; allt annat här är omkostnader i byråns egen verksamhet.
  const cats: Array<{ amount: number; description: string; vatRate: number; passThrough?: boolean }> = [
    { amount: 12500, description: "Domstolsavgift", vatRate: 0, passThrough: true }, // äkta utlägg
    { amount: 4500, description: "Tåg Stockholm-Göteborg", vatRate: 600 }, // 6 % persontransport
    { amount: 1850, description: "Taxi domstol", vatRate: 600 },           // 6 %
    { amount: 28000, description: "Översättningskostnad", vatRate: 2500 }, // 25 %
    { amount: 9900, description: "Kopiering vittnesmaterial", vatRate: 2500 },
    { amount: 6200, description: "Lunch klientmöte", vatRate: 1200 },      // 12 % restaurang
    { amount: 3200, description: "Parkeringsavgift", vatRate: 2500 },
    { amount: 15000, description: "Expertutlåtande", vatRate: 2500 },
  ];
  let exSeq = 0;
  const activeMatters = MATTERS.filter((m) => m.status === "ACTIVE");
  activeMatters.forEach((matter, mi) => {
    const count = 2 + (mi % 2); // 2-3 per aktivt ärende
    for (let j = 0; j < count; j++) {
      exSeq++;
      const user = users[(mi + j) % users.length];
      const cat = cats[exSeq % cats.length];
      if (!user || !cat) continue;
      const daysAgo = (exSeq * 3) + 2;
      // Lagra netto: härled exkl-moms ur kvittots inkl-belopp (#782).
      const netAmount = cat.vatRate === 0 ? cat.amount : Math.round((cat.amount * 10000) / (10000 + cat.vatRate));
      out.push({
        id: `ex-${String(exSeq).padStart(3, "0")}`,
        organizationId: orgId,
        userId: user.id, matterId: matter.id, date: isoDate(-daysAgo, 12),
        amount: netAmount, description: cat.description,
        vatRate: cat.vatRate, vatIncluded: false, passThrough: cat.passThrough ?? false,
        billable: true, invoiceId: null,
        createdAt: isoDate(-daysAgo, 12), updatedAt: isoDate(-daysAgo, 12),
      });
    }
  });
  return out;
}

function buildInvoices(orgId: string): SeedDataset["invoices"] {
  const out: SeedDataset["invoices"] = [];
  // invoices
  const statuses: InvoiceStatus[] = ["DRAFT", "SENT", "PAID", "INSTALLMENT_PLAN"];
  for (let i = 0; i < 12; i++) {
    const matter = MATTERS[i % MATTERS.length];
    if (!matter) continue;
    const daysAgo = (i * 7) + 5;
    const amountInclVat = 80_000 + (i * 23_000);
    // 25 % moms baked-in: exklusiv-belopp = inkl / 1.25 (avrundat till örestal)
    const amountExclVat = Math.round(amountInclVat / 1.25);
    const status = statuses[i % statuses.length];
    const issuedAt = isoDate(-daysAgo);
    const dueAt = isoDate(-daysAgo + 30);
    const paidAt = status === "PAID" ? isoDate(-daysAgo + 20) : null;
    out.push({
      id: `inv-${String(i + 1).padStart(3, "0")}`,
      organizationId: orgId,
      matterId: matter.id,
      invoiceNumber: `${new Date().getFullYear()}-${String(i + 1).padStart(4, "0")}`,
      // `invoiceType` är kanoniskt. Legacy-aliaset `type` skrivs inte längre
      // (borttaget i schemaVersion 2).
      invoiceType: "STANDARD",
      status,
      // Båda fältnamnen — UI använder gamla `amount`/`invoiceDate`/`dueDate`,
      // projection-hydratorn använder amountInclVat/issuedAt/dueAt/paidAt.
      amountExclVat,
      vat: amountInclVat - amountExclVat,
      amountInclVat,
      amount: amountInclVat,
      issuedAt,
      invoiceDate: issuedAt,
      dueAt,
      dueDate: dueAt,
      paidAt,
      notes: null,
      createdAt: issuedAt,
      updatedAt: issuedAt,
    });
  }
  return out;
}

/**
 * Frys arbete mot fakturorna (#1018).
 *
 * "Fakturerat per jurist" (#90) fördelar fakturabelopp mot juristens andel av
 * FRYST arbete — tidsposter med `invoiceId`. Utan länkarna var kolumnen 0 kr
 * för alla trots 24 780 kr fakturerat i fordringsbryggan, och byråöversikten
 * (#1016) gick inte att demo:a: fakturorna var föräldralösa.
 *
 * Länkar upp till 3 debiterbara, ännu olänkade poster per UTSTÄLLD faktura
 * (ej DRAFT), daterade före fakturadatumet, på fakturans ärende. Posterna
 * roterar författare, så attributionen sprids över flera jurister. De
 * dedikerade tidsloggarna (m-010 #862, m-020 #878) lämnas orörda — deras
 * berättelser äger sina fakturaflöden — och merparten av posterna förblir
 * olänkade så "Upparbetat ofakturerat" lever (#882).
 */
/** Olänkad, debiterbar post på ärendet, daterad före fakturadatumet? */
function isFreezable(te: SeedDataset["timeEntries"][number], inv: SeedDataset["invoices"][number]): boolean {
  return te.matterId === inv.matterId
    && te.invoiceId === null
    && te.billable === true
    && (te.date as Date).getTime() < (inv.invoiceDate as Date).getTime();
}

function linkFrozenWork(timeEntries: SeedDataset["timeEntries"], invoices: SeedDataset["invoices"]): void {
  const DEDICATED = new Set(["m-010-vardnad-2", "m-020-rattshjalp-varierande"]);
  for (const inv of invoices) {
    if (inv.status === "DRAFT" || DEDICATED.has(inv.matterId as string)) continue;
    for (const te of timeEntries.filter((t) => isFreezable(t, inv)).slice(0, 3)) {
      te.invoiceId = inv.id;
    }
  }
}

interface PlanBundle {
  paymentPlans: SeedDataset["paymentPlans"];
  paymentPlanReminders: SeedDataset["paymentPlanReminders"];
  payments: SeedDataset["payments"];
}

// Payment plans — vi vill att data:n känns levande:
//   • 5 ACTIVE planer i olika faser (precis startad, mitt i, nästan klar)
//   • 1 COMPLETED plan (alla månadsbetalningar finns som payments)
//   • 1 CANCELLED plan (avbruten utan inbetalningar)
// INVARIANT: varje INSTALLMENT_PLAN-faktura MÅSTE ha en motsvarande ACTIVE-plan.
// buildPaymentPlans patchar fakturornas status så det stämmer.
interface PlanTarget {
  invoiceId: string;
  status: PaymentPlanStatus;
  monthlyAmount: number;
  dayOfMonth: number;
  startsDaysAgo: number;
  /** Hur många månads-inbetalningar som redan kommit in. */
  paymentsMade: number;
  /** Senaste-månader reminders. */
  withReminders: boolean;
}
const PLAN_TARGETS: PlanTarget[] = [
  { invoiceId: "inv-001", status: "ACTIVE", monthlyAmount: 20_000, dayOfMonth: 15, startsDaysAgo: 30, paymentsMade: 1, withReminders: true },
  { invoiceId: "inv-004", status: "ACTIVE", monthlyAmount: 25_000, dayOfMonth: 15, startsDaysAgo: 90, paymentsMade: 3, withReminders: true },
  { invoiceId: "inv-005", status: "ACTIVE", monthlyAmount: 15_000, dayOfMonth: 1, startsDaysAgo: 120, paymentsMade: 4, withReminders: true },
  { invoiceId: "inv-009", status: "ACTIVE", monthlyAmount: 35_000, dayOfMonth: 25, startsDaysAgo: 60, paymentsMade: 2, withReminders: true },
  // inv-010 ligger efter (#2136): den första förfallodagen är minst 15 dagar före byggdagen.
  { invoiceId: "inv-010", status: "ACTIVE", monthlyAmount: 22_000, dayOfMonth: 10, startsDaysAgo: 45, paymentsMade: 0, withReminders: false },
  { invoiceId: "inv-008", status: "COMPLETED", monthlyAmount: 18_000, dayOfMonth: 1, startsDaysAgo: 365, paymentsMade: 6, withReminders: true },
  { invoiceId: "inv-012", status: "CANCELLED", monthlyAmount: 30_000, dayOfMonth: 28, startsDaysAgo: 60, paymentsMade: 0, withReminders: false },
];

/** Reminders för en plan (aktiva: senaste 2 mån; completed: hela historiken). */
function planReminders(p: PlanTarget, planId: string): SeedDataset["paymentPlanReminders"] {
  const out: SeedDataset["paymentPlanReminders"] = [];
  if (!p.withReminders) return out;
  const monthsBack = p.status === "COMPLETED" ? 6 : Math.min(2, p.paymentsMade + 1);
  for (let m = monthsBack; m >= 1; m--) {
    const due = new Date();
    due.setMonth(due.getMonth() - m);
    const dueMonth = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}`;
    out.push({
      id: `ppr-${planId}-${dueMonth}-DUE`,
      planId, dueMonth, type: "DUE",
      sentAt: new Date(due.getFullYear(), due.getMonth(), p.dayOfMonth - 5),
    });
  }
  return out;
}

/**
 * Avbetalningens k:te datum: `months` månader efter planstarten, snappat till
 * planens `dayOfMonth` och klämt inom [planstart, igår] (#1021) — en betalning
 * får varken ligga före sin plan eller i framtiden.
 */
function installmentDate(planStart: Date, months: number, dayOfMonth: number): Date {
  const d = new Date(planStart);
  d.setMonth(d.getMonth() + months);
  d.setDate(dayOfMonth);
  d.setHours(9, 0, 0, 0);
  const latest = isoDate(-1);
  if (d.getTime() < planStart.getTime()) return new Date(planStart);
  return d.getTime() > latest.getTime() ? latest : d;
}

/**
 * Backa fakturans datum så den föregår sin avbetalningsplan (#1021).
 *
 * Fakturorna dateras på index och planerna på `startsDaysAgo` — två serier som
 * aldrig möttes, så en plan kunde skapas tio månader innan sin faktura fanns.
 * Fakturan ställs nu ut en vecka före planstarten (planen förhandlas efter att
 * kravet gått ut) med 30 dagars förfallotid.
 */
function backdateInvoiceBeforePlan(inv: Record<string, unknown>, planStart: Date): void {
  const issued = new Date(planStart);
  issued.setDate(issued.getDate() - 7);
  const due = new Date(issued);
  due.setDate(due.getDate() + 30);
  inv.issuedAt = issued;
  inv.invoiceDate = issued;
  inv.dueAt = due;
  inv.dueDate = due;
  inv.createdAt = issued;
  inv.updatedAt = issued;
}

/** Datumfält → Date (seed-rader bär Date, projektionen ISO-strängar). */
function asDate(v: unknown): Date {
  return v instanceof Date ? v : new Date(String(v));
}

/**
 * Sätt `paidAt` på varje PAID-faktura ur den betalning som fullbordar
 * täckningen (#1021). Statusen sattes förut utan datum, så en fullbetald
 * faktura saknade realiseringstidpunkt och föll ur åldersanalysen (ADR 0007).
 */
function stampPaidAt(invoices: SeedDataset["invoices"], payments: SeedDataset["payments"]): void {
  for (const inv of invoices) {
    if (inv.status !== "PAID") continue;
    const total = Number(inv.amountInclVat ?? inv.amount ?? 0);
    const rows = payments
      .filter((p) => p.invoiceId === inv.id)
      .sort((a, b) => asDate(a.paidAt).getTime() - asDate(b.paidAt).getTime());
    let covered = 0;
    for (const r of rows) {
      covered += Number(r.amount ?? 0);
      if (covered >= total) {
        inv.paidAt = r.paidAt;
        break;
      }
    }
  }
}

/** Invoice-status som matchar planens livscykel. */
function invoiceStatusForPlan(planStatus: PlanTarget["status"]): InvoiceStatus {
  if (planStatus === "ACTIVE") return "INSTALLMENT_PLAN";
  if (planStatus === "COMPLETED") return "PAID";
  return "SENT";
}

/** Full betalning mot VARJE vanlig PAID-faktura (utan plan) så att en PAID-
 *  status alltid är ledger-koherent (#350: ingen PAID utan täckande betalning).
 *  Numreras från `startSeq`. */
function extraPayments(invoices: SeedDataset["invoices"], startSeq: number, currentUserId: string): SeedDataset["payments"] {
  const out: SeedDataset["payments"] = [];
  const paidExtras = invoices.filter((x) => {
    const r = x as { status: string; id: string };
    return r.status === "PAID" && !PLAN_TARGETS.some((p) => p.invoiceId === r.id);
  });
  let seq = startSeq;
  for (const inv of paidExtras) {
    const r = inv as { id: string; amountInclVat: number; issuedAt: Date | string };
    seq++;
    const issuedIso = typeof r.issuedAt === "string" ? r.issuedAt : r.issuedAt.toISOString();
    out.push({
      id: `pay-${String(seq).padStart(3, "0")}`,
      invoiceId: r.id, amount: r.amountInclVat, paidAt: new Date(issuedIso),
      note: "Engångsbetalning", recordedById: currentUserId, createdAt: new Date(issuedIso),
    });
  }
  return out;
}

function buildPaymentPlans({ currentUserId, invoices }: {
  orgId: string; currentUserId: string; invoices: SeedDataset["invoices"];
}): PlanBundle {
  const paymentPlans: SeedDataset["paymentPlans"] = [];
  const paymentPlanReminders: SeedDataset["paymentPlanReminders"] = [];
  const payments: SeedDataset["payments"] = [];

  let paymentSeq = 0;
  for (let i = 0; i < PLAN_TARGETS.length; i++) {
    const p = PLAN_TARGETS[i];
    if (!p) continue;
    const planId = `pp-${String(i + 1).padStart(3, "0")}`;
    const planStart = isoDate(-p.startsDaysAgo);
    paymentPlans.push({
      id: planId, invoiceId: p.invoiceId, monthlyAmount: p.monthlyAmount,
      dayOfMonth: p.dayOfMonth, startDate: planStart, status: p.status,
      notes: p.status === "CANCELLED" ? "Avbruten på klientens begäran" : null,
      createdAt: isoDate(-p.startsDaysAgo - 1), updatedAt: isoDate(-1),
    });
    paymentPlanReminders.push(...planReminders(p, planId));

    // Patcha invoice-statusen OCH datumen så den matchar planen (#1021).
    const inv = invoices.find((x) => (x as { id: string }).id === p.invoiceId);
    if (inv) {
      inv.status = invoiceStatusForPlan(p.status);
      backdateInvoiceBeforePlan(inv, planStart);
    }

    const rows = planPaymentRows(p, inv, planStart, paymentSeq, currentUserId);
    payments.push(...rows);
    paymentSeq += rows.length;
  }

  payments.push(...extraPayments(invoices, paymentSeq, currentUserId));
  return { paymentPlans, paymentPlanReminders, payments };
}

/** Payment-rader för en plan: en per "inkommen" månad + (för COMPLETED) en
 *  slutbetalning som täcker resten av fakturan (#350: PAID ⇒ ledger-koherent). */
function planPaymentRows(
  p: PlanTarget, inv: Record<string, unknown> | undefined, planStart: Date, startSeq: number, currentUserId: string,
): SeedDataset["payments"] {
  const rows: SeedDataset["payments"] = [];
  let seq = startSeq;
  // Betalning k ligger k−1 månader efter planstarten — kronologiskt, och
  // numrerad i samma riktning (#1021: numreringen gick förut baklänges).
  for (let k = 1; k <= p.paymentsMade; k++) {
    const paidAt = installmentDate(planStart, k - 1, p.dayOfMonth);
    seq++;
    rows.push({
      id: `pay-${String(seq).padStart(3, "0")}`,
      invoiceId: p.invoiceId, amount: p.monthlyAmount, paidAt,
      note: `Månadsbetalning ${k} av planen`, recordedById: currentUserId, createdAt: paidAt,
    });
  }
  const remainder = inv ? Number(inv.amountInclVat ?? inv.amount ?? 0) - p.paymentsMade * p.monthlyAmount : 0;
  if (p.status === "COMPLETED" && remainder > 0) {
    const paidAt = installmentDate(planStart, p.paymentsMade, p.dayOfMonth);
    seq++;
    rows.push({
      id: `pay-${String(seq).padStart(3, "0")}`,
      invoiceId: p.invoiceId, amount: remainder, paidAt,
      note: "Slutbetalning (planen fullföljd)", recordedById: currentUserId, createdAt: paidAt,
    });
  }
  return rows;
}

/**
 * Kostnadsräkningarnas livscykel för de offentliga uppdragen (#828, #1021).
 *
 * Sandlådan hade NOLL faktureringskörningar, så KR-panelen var tom och
 * 2026-0019:s beskrivning — "tingsrätten satte ned arvodet 25 %, nedsättningen
 * är överklagad" — hade ingen data bakom sig. Nu vilar de fyra brottmålen på
 * var sin punkt i kedjan, precis som demo-generatorns rikare data gör (#828
 * steg 6): inskickad, beslutad, överklagad.
 *
 * Beloppen speglar ärendets upparbetade arbete; prutningen är negativ per
 * schemat och `awardedOre` är det domstolen faktiskt dömde ut.
 */
interface BillingRunSeed {
  id: string;
  matterId: string;
  reference: string;
  workValueOre: number;
  kostnadsrakningStatus: "INSKICKAD" | "BESLUTAD" | "OVERKLAGAD";
  daysAgo: number;
  /** Domstolens nedsättning i bips — 0 = ingen prutning. */
  prutningBips?: number;
}

const BILLING_RUN_SEEDS: readonly BillingRunSeed[] = [
  // Väntar på tingsrättens beslut.
  { id: "br-016", matterId: "m-016-brottmal-rh", reference: "KR-2026-0016", workValueOre: 731_700, kostnadsrakningStatus: "INSKICKAD", daysAgo: 9 },
  { id: "br-017", matterId: "m-017-brottmal-omf", reference: "KR-2026-0017", workValueOre: 731_700, kostnadsrakningStatus: "INSKICKAD", daysAgo: 21 },
  // Beslutad med en mindre nedsättning som byrån accepterat.
  { id: "br-018", matterId: "m-018-brottmal-ekobrott", reference: "KR-2026-0018", workValueOre: 934_950, kostnadsrakningStatus: "BESLUTAD", daysAgo: 14, prutningBips: 1000 },
  // Ärendets egen berättelse: 25 % nedsättning, överklagad till hovrätten.
  { id: "br-019", matterId: "m-019-brottmal-overklagad", reference: "KR-2026-0019", workValueOre: 731_700, kostnadsrakningStatus: "OVERKLAGAD", daysAgo: 45, prutningBips: 2500 },
];

function buildBillingRuns(orgId: string): SeedDataset["billingRuns"] {
  return BILLING_RUN_SEEDS.map((r) => {
    const prutning = Math.round((r.workValueOre * (r.prutningBips ?? 0)) / 10_000);
    const decided = r.kostnadsrakningStatus !== "INSKICKAD";
    return {
      id: r.id,
      organizationId: orgId,
      matterId: r.matterId,
      type: "KOSTNADSRAKNING",
      recipient: "DOMSTOL",
      // Ingen faktura förrän kostnadsräkningen är FAKTURERAD — alla fyra
      // vilar före den punkten, så körningen väntar fortfarande på dom.
      status: "PENDING_VERDICT",
      workValueOreAtRun: r.workValueOre,
      clientShareBips: null,
      proposedAmountOre: r.workValueOre,
      amountOre: r.workValueOre,
      prutningOre: decided && prutning > 0 ? -prutning : null,
      kostnadsrakningStatus: r.kostnadsrakningStatus,
      reference: r.reference,
      awardedOre: decided ? r.workValueOre - prutning : null,
      // Hovrätten har inte sagt sitt än — överklagandet är öppet.
      beslutSlutgiltigt: false,
      invoiceId: null,
      deductedBillingRunIds: [],
      periodFrom: null,
      periodTo: isoDate(-r.daysAgo),
      notes: null,
      createdAt: isoDate(-r.daysAgo),
      updatedAt: isoDate(-Math.max(1, r.daysAgo - 5)),
    };
  });
}

/** Fakturastatusar som betyder att fakturan har gått ut till mottagaren. */
const ISSUED_INVOICE_STATUSES = new Set(["SENT", "PAID", "INSTALLMENT_PLAN"]);

/**
 * Utskickshistorik per utställd faktura (#1021).
 *
 * Utan den går "aldrig skickad" inte att skilja från "skickad men obetald" —
 * exakt den fråga man ställer om en förfallen faktura. Utskicket dateras ur
 * fakturans egen utställning, så tidslinjen håller.
 */
function buildInvoiceDispatches(invoices: SeedDataset["invoices"], currentUserId: string): SeedDataset["invoiceDispatches"] {
  const out: SeedDataset["invoiceDispatches"] = [];
  let seq = 0;
  for (const inv of invoices) {
    if (!ISSUED_INVOICE_STATUSES.has(String(inv.status))) continue;
    const issued = asDate(inv.issuedAt);
    const sentAt = new Date(issued.getTime() + 3600_000);
    // Betald faktura bevisar att den kom fram; övriga stannar på "sent" —
    // AVA kan inte veta mer än att den lämnade huset.
    const delivered = inv.status === "PAID";
    seq++;
    out.push({
      id: `disp-${String(seq).padStart(3, "0")}`,
      invoiceId: inv.id,
      channel: "email",
      recipient: `faktura+${String(inv.id)}@example.se`,
      status: delivered ? "delivered" : "sent",
      queuedAt: issued,
      sentAt,
      deliveredAt: delivered ? new Date(sentAt.getTime() + 7200_000) : null,
      failedAt: null,
      messageId: `<${String(inv.id)}@firma.local>`,
      error: null,
      recordedById: currentUserId,
      createdAt: issued,
    });
  }
  return out;
}

/** Ett möte eller en förhandling i seedens kalender. */
type AppointmentTemplate = { title: string; location: string; hoursLong: number };

/**
 * En plats i seedens kalenderslinga: ett möte, eller en frist. Fristerna blir
 * uppgifter (#2120), eftersom Frister och Att bevaka bara läser uppgifter.
 */
type SlotTemplate = { appointment: AppointmentTemplate } | { deadline: string };

const SLOT_TEMPLATES: readonly SlotTemplate[] = [
  { appointment: { title: "Klientmöte", location: "Kontoret", hoursLong: 1 } },
  { appointment: { title: "Huvudförhandling", location: "Stockholms tingsrätt, sal 3", hoursLong: 6 } },
  { appointment: { title: "Förberedande sammanträde", location: "Stockholms tingsrätt, sal 7", hoursLong: 2 } },
  { deadline: "Inlaga inlämnas" },
  { deadline: "Bevisuppgift" },
  { appointment: { title: "Förlikningsmöte", location: "Motpartens kontor", hoursLong: 3 } },
  { deadline: "Överklagan sista dag" },
  { appointment: { title: "Intern teammöte", location: "Konferensrum", hoursLong: 1 } },
];

/** En plats i slingan med sitt ärende, sin ägare och sin starttid. */
type CalendarSlot = { i: number; tpl: SlotTemplate; matter: MatterSeed; userId: string; start: Date };

/**
 * Seedens 25 kalenderplatser, fördelade över ALLA användare — annars känns
 * multi-user-vyn tom när användaren togglar in en annan kollega. Varje user
 * får minst 3 platser i ett nära tidsfönster.
 */
function calendarSlots(ASSIGN_USERS: string[]): CalendarSlot[] {
  const out: CalendarSlot[] = [];
  for (let i = 0; i < 25; i++) {
    const tpl = SLOT_TEMPLATES[i % SLOT_TEMPLATES.length];
    const matter = MATTERS[i % MATTERS.length];
    const userId = ASSIGN_USERS[i % ASSIGN_USERS.length];
    if (!tpl || !matter || !userId) continue;
    const daysOffset = (i % 14) - 5; // -5..+8 dagar runt idag
    out.push({ i, tpl, matter, userId, start: isoDate(daysOffset, 9 + (i % 4) * 2) });
  }
  return out;
}

/** Kalenderhändelserna: bara möten och förhandlingar (#2120). */
function buildCalendarEvents(orgId: string, ASSIGN_USERS: string[]): SeedDataset["calendarEvents"] {
  const out: SeedDataset["calendarEvents"] = [];
  for (const { i, tpl, matter, userId, start } of calendarSlots(ASSIGN_USERS)) {
    if (!("appointment" in tpl)) continue;
    const t: AppointmentTemplate = tpl.appointment;
    out.push({
      id: `cal-${String(i + 1).padStart(3, "0")}`,
      userId, organizationId: orgId, kind: "appointment",
      title: `${t.title} — ${matter.matterNumber}`, description: null,
      location: t.location, startAt: start, endAt: new Date(start.getTime() + t.hoursLong * 3600_000),
      allDay: false, matterId: matter.id, visibility: "normal",
      mirrorToOutlook: false, createdAt: isoDate(-30), updatedAt: isoDate(-30),
    });
  }
  return out;
}

/** Kalenderslingans frister som uppgifter (#2120): samma ärende, ägare och dag. */
function buildDeadlineTasks(orgId: string, ASSIGN_USERS: string[]): SeedDataset["tasks"] {
  const out: SeedDataset["tasks"] = [];
  for (const { i, tpl, matter, userId, start } of calendarSlots(ASSIGN_USERS)) {
    if (!("deadline" in tpl)) continue;
    out.push({
      id: `task-frist-${String(i + 1).padStart(3, "0")}`,
      userId, organizationId: orgId,
      title: `${tpl.deadline} — ${matter.matterNumber}`, description: null,
      status: "TODO", priority: "MEDIUM", dueAt: start, completedAt: null,
      matterId: matter.id, createdAt: isoDate(-30), updatedAt: isoDate(-30),
    });
  }
  return out;
}

function buildTasks(orgId: string, ASSIGN_USERS: string[]): SeedDataset["tasks"] {
  const out: SeedDataset["tasks"] = [];
  // tasks — sprid 80 stycken över förfluten + framtid, alla användare,
  // alla ärenden, mix av status/prioritet. Ger realistisk volym till
  // dashboard-widgeten och /todo-vyn.
  const taskTitles = [
    "Skriv inlaga till tingsrätten", "Granska motpartens svaromål",
    "Beställ vittnesinkallelser", "Boka tolk till huvudförhandling",
    "Förbereda korsförhör", "Skicka faktura efter förlikning",
    "Uppdatera ärendebeskrivning", "Ring klient angående status",
    "Kopiera handlingar till motparten", "Boka mötesrum för klientmöte",
    "Skicka in fullmakt", "Sammanställ bevisuppgift",
    "Förbered slutplädering", "Skicka påminnelse om obetald faktura",
    "Kontakta domstolen om förhandlingsdatum", "Begär ut handlingar från myndighet",
    "Skicka över förslag till förlikning", "Förbered avtalsmall",
    "Boka medling", "Genomgång av nytt material",
    "Hör med vittne om tillgänglighet", "Lägg in tidrapport för förra veckan",
    "Korrekturläsning av dom", "Skicka kvitto till klient",
    "Förbereda agenda för möte", "Uppdatera klient om ärendets status",
    "Skicka in överklagan", "Granska sakkunnigutlåtande",
    "Förbered budget för ärendet", "Skriva sammanfattning till klient",
  ];
  const priorities: Array<"LOW" | "MEDIUM" | "HIGH"> = ["LOW", "MEDIUM", "HIGH"];
  // Vikt mot TODO (oavslutade dominerar i en advokatbyrå).
  const taskStatusPool: Array<"TODO" | "IN_PROGRESS" | "DONE"> = [
    "TODO", "TODO", "TODO", "TODO", "IN_PROGRESS", "IN_PROGRESS", "DONE", "DONE",
  ];
  // Generera per användare så var och en garanterat får tasks vid offset=0
  // (idag) — annars gör gcd-fall att vissa users hamnar utanför "idag".
  const userTaskOffsets = [-14, -10, -7, -4, -2, -1, 0, 0, 1, 2, 3, 5, 7, 10, 14, 21];
  let taskSeq = 0;
  for (const uid of ASSIGN_USERS) {
    for (let j = 0; j < userTaskOffsets.length; j++) {
      const matter = MATTERS[taskSeq % MATTERS.length];
      const status = taskStatusPool[taskSeq % taskStatusPool.length];
      const dueOffset = userTaskOffsets[j];
      if (!matter || dueOffset === undefined || !status) continue;
      out.push(makeTaskRow({
        taskSeq, uid, orgId, j, matter, status, dueOffset,
        title: taskTitles[taskSeq % taskTitles.length]!,
        priority: priorities[taskSeq % priorities.length]!,
      }));
      taskSeq++;
    }
  }

  out.push(...buildDeadlineTasks(orgId, ASSIGN_USERS));
  return out;
}

/** Bygger en enskild task-rad ur loop-index + utvald matter/status/prioritet. */
function makeTaskRow(args: {
  taskSeq: number; uid: string; orgId: string; j: number;
  matter: MatterSeed; title: string; status: "TODO" | "IN_PROGRESS" | "DONE";
  priority: "LOW" | "MEDIUM" | "HIGH"; dueOffset: number;
}): SeedDataset["tasks"][number] {
  const { taskSeq, uid, orgId, j, matter, title, status, priority, dueOffset } = args;
  const dueAt = isoDate(dueOffset, [9, 11, 14, 16][j % 4] ?? 9);
  dueAt.setMinutes([0, 15, 30, 45][j % 4] ?? 0);
  const createdOffset = -((taskSeq * 3) % 30 + 1);
  return {
    id: `task-${String(taskSeq + 1).padStart(3, "0")}`,
    userId: uid,
    organizationId: orgId,
    title,
    description: taskSeq % 3 === 0 ? `Uppgift kopplad till ärende ${matter.title}.` : null,
    status,
    priority,
    dueAt,
    completedAt: status === "DONE" ? isoDate(dueOffset - 1) : null,
    matterId: matter.id,
    createdAt: isoDate(createdOffset),
    updatedAt: isoDate(Math.max(-1, createdOffset + 2)),
  };
}

function buildTemplates(orgId: string, currentUserId: string): SeedDataset["documentTemplates"] {
  const out: SeedDataset["documentTemplates"] = [];
  // templates
  const templates = [
    { id: "tpl-fullmakt", name: "Fullmakt", category: "Allmänt", body: "<h1>Fullmakt</h1><p>{{klient.name}} ger härmed {{generatedBy.name}} rätt att företräda mig i ärende {{matter.matterNumber}}.</p>" },
    { id: "tpl-stamning", name: "Stämningsansökan", category: "Tvist", body: "<h1>Stämningsansökan</h1><p>Mål nr: {{matter.matterNumber}}</p>" },
    { id: "tpl-avtal", name: "Avtal", category: "Avtal", body: "<h1>Avtal</h1>" },
    { id: "tpl-forlikning", name: "Förlikningsavtal", category: "Tvist", body: "<h1>Förlikningsavtal</h1>" },
    { id: "tpl-besvarsskrivelse", name: "Besvärsskrivelse", category: "Förvaltning", body: "<h1>Överklagan</h1>" },
    { id: "tpl-kostnadsrakning", name: KOSTNADSRAKNING_TEMPLATE_NAME, category: KOSTNADSRAKNING_TEMPLATE_CATEGORY, body: KOSTNADSRAKNING_DEFAULT_HTML },
  ];
  for (const t of templates) {
    out.push({
      id: t.id, organizationId: orgId, name: t.name,
      description: `Standardmall för ${t.name.toLowerCase()}.`,
      category: t.category, content: t.body, createdById: currentUserId,
      createdAt: isoDate(-90), updatedAt: isoDate(-30),
    });
  }

  return out;
}

function buildConflictChecks(currentUserId: string): SeedDataset["conflictChecks"] {
  const out: SeedDataset["conflictChecks"] = [];
  // conflict checks
  const cc = [
    { id: "cc-01", searchTerm: "Andersson", searchType: "name" as const },
    { id: "cc-02", searchTerm: "19850412-1234", searchType: "personalNumber" as const },
    { id: "cc-03", searchTerm: "Eriksson", searchType: "name" as const },
    { id: "cc-04", searchTerm: "BRF Eken", searchType: "name" as const },
    { id: "cc-05", searchTerm: "Folksam", searchType: "name" as const },
  ];
  for (let i = 0; i < cc.length; i++) {
    const c = cc[i];
    if (!c) continue;
    out.push({
      id: c.id, searchTerm: c.searchTerm, searchType: c.searchType,
      results: [], checkedById: currentUserId, createdAt: isoDate(-(i * 3 + 1)),
    });
  }

  return out;
}

/**
 * Generera binärfil-bytes för ett seed-dokument. Stödjer PDF + DOCX.
 *
 * - PDF: enkelsidig, brödtext via pdf-lib. Bäddar in en Type-1-font från
 *   pdf-lib (StandardFonts.Helvetica) som täcker latin-1 inklusive svenska
 *   tecken via WinAnsi-encoding (å=0xE5, ä=0xE4, ö=0xF6).
 * - DOCX: html-to-docx tar HTML och returnerar en Buffer med en giltig
 *   docx-zip. HTML innehåller å/ä/ö → encoder hanterar UTF-8 inom XML.
 *
 * Returnerar `Uint8Array` så callern enkelt kan skriva via `writeFileSync`.
 */
// eslint-disable-next-line complexity
export async function generateDocumentBytes(doc: {
  id: string;
  title?: string;
  fileName?: string;
  /** Rubriken överst i filen, t.ex. typens visningsnamn. */
  heading?: string;
  summary?: string;
  mimeType?: string;
  storagePath?: string;
}): Promise<Uint8Array> {
  const title = doc.title ?? doc.fileName ?? doc.id;
  const heading = doc.heading ?? "Dokument";
  const body = doc.summary
    ?? "Detta är ett demo-dokument med svenska tecken: å, ä, ö, Å, Ä, Ö.";
  const ext = doc.storagePath?.toLowerCase().endsWith(".pdf") ? "pdf"
    : doc.storagePath?.toLowerCase().endsWith(".docx") ? "docx"
    : doc.mimeType?.includes("pdf") ? "pdf" : "docx";

  if (ext === "pdf") {
    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
    const pdf = await PDFDocument.create();
    pdf.setTitle(title);
    pdf.setAuthor("AVA Seed");
    pdf.setSubject(heading);
    const page = pdf.addPage([595, 842]); // A4
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    page.drawText(title, { x: 50, y: 780, size: 18, font: bold, color: rgb(0, 0, 0) });
    page.drawText(heading, { x: 50, y: 750, size: 12, font: bold, color: rgb(0.3, 0.3, 0.3) });
    // Brödtext med ordbrytning (manuell — pdf-lib har inget auto-wrap)
    const lines = wrapText(body, 80);
    let y = 710;
    for (const line of lines) {
      page.drawText(line, { x: 50, y, size: 11, font });
      y -= 16;
    }
    return pdf.save();
  }

  // DOCX via egen minimal skrivare (#970). Ersatte `html-to-docx`, som drog in
  // ~13 transitiva paket för att rendera tre element — däribland `image-size`
  // med två high-CVE:er utan fix uppströms. Vår enda DOCX-väg är den här fasta
  // mallen: inga bilder, ingen användar-HTML, så beroendet bar bara risk.
  return buildSimpleDocx({ title, heading, body });
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur ? cur + " " : "") + w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Konvertera dataset till `{ path, data }[]` via `ENTITY_REGISTRY.gitPath()`.
 * Single source of truth för path-konventionen.
 */
export function seedToFiles(dataset: SeedDataset): Array<{ path: string; data: Record<string, unknown> }> {
  const entityKeys: Array<[keyof SeedDataset, string]> = [
    ["organizations", "organization"],
    ["offices", "office"],
    ["users", "user"],
    ["contacts", "contact"],
    ["matters", "matter"],
    ["matterContacts", "matterContact"],
    ["documents", "document"],
    ["timeEntries", "timeEntry"],
    ["expenses", "expense"],
    ["invoices", "invoice"],
    ["payments", "payment"],
    ["calendarEvents", "calendarEvent"],
    ["tasks", "task"],
    ["documentTemplates", "documentTemplate"],
    ["conflictChecks", "conflictCheck"],
    ["paymentPlans", "paymentPlan"],
    ["paymentPlanReminders", "paymentPlanReminder"],
    ["orgPreferences", "orgPreference"],
  ];
  const out: Array<{ path: string; data: Record<string, unknown> }> = [];
  for (const [key, entityName] of entityKeys) {
    const entry = ENTITY_REGISTRY[entityName];
    if (!entry) continue;
    for (const row of dataset[key]) {
      const data = row;
      const path = entry.gitPath(data.id as string, data);
      out.push({ path, data });
    }
  }
  return out;
}
