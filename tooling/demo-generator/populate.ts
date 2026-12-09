/**
 * `populate` — backend-agnostisk demo-data-population via tRPC-API:t.
 *
 * Kör entiteterna i beroende-ordning genom create-mutationerna (med
 * klient-genererade id:n, ADR 0003) → backenden (git/Postgres) persisterar
 * via `IDataStore`. Samma kod oavsett backend.
 *
 * Täcker org → users → contacts → matters → matter-contacts → time-entries
 * → expenses → calendar → tasks → document-templates → conflict-checks.
 *
 * OBS: `generateInto` skickar in en seed där tid, utlägg, motpartskontakter,
 * dokument och tjänsteanteckningar är TOMMA — de skapas kronologiskt av
 * simuleringen (#880), inte härifrån. Funktionen kan fortfarande skriva dem
 * (tester gör det), men demons väg går via `runSimulation`.
 */

import { primitiveText } from "../../src/lib/shared/primitive-text";
import type { SeedDataset } from "../scripts/seed-data";
import type { GeneratorCaller } from "./backend-target";

export interface PopulateResult {
  organizations: number;
  users: number;
  contacts: number;
  matters: number;
  matterContacts: number;
  timeEntries: number;
  expenses: number;
  calendarEvents: number;
  tasks: number;
  documentTemplates: number;
  conflictChecks: number;
  offices: number;
  orgPreferences: number;
}

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCaller = any;

/** Plocka bort null/undefined → undviker optional-fält-brus mot zod-input. */
function defined(obj: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

/** Date|sträng → ISO-sträng (zod-input vill ha sträng för date-fält). */
function isoOrUndef(v: unknown): string | undefined {
  if (v instanceof Date) return v.toISOString();
  const text = primitiveText(v);
  return text === "" ? undefined : text;
}

/** Hämta en seed-collection (tål partiella test-seeds → []). */
function pick(seed: SeedDataset, key: keyof SeedDataset): Row[] {
  return ((seed[key]) ?? []);
}

async function createOrganizations(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const o of rows) {
    await c.organization.create(
      defined({ id: o.id, name: o.name, orgNumber: o.orgNumber, address: o.address, phone: o.phone, email: o.email, bankgiro: o.bankgiro, accontoThresholdOre: o.accontoThresholdOre, hourlyRates: o.hourlyRates, standardAtgarder: o.standardAtgarder }),
    );
  }
}

async function createUsers(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const u of rows) {
    await c.user.create(
      defined({ id: u.id, email: u.email, name: u.name, title: u.title, role: u.role, hourlyRates: u.hourlyRates, mileageRate: u.mileageRate }),
    );
  }
}

async function createContacts(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const ct of rows) {
    await c.contacts.create(
      defined({ id: ct.id, name: ct.name, contactType: ct.contactType, personalNumber: ct.personalNumber, orgNumber: ct.orgNumber, email: ct.email, phone: ct.phone, address: ct.address, notes: ct.notes, parentId: ct.parentId }),
    );
  }
}

async function createMatters(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const m of rows) {
    await c.matter.create(
      defined({ id: m.id, matterNumber: m.matterNumber, title: m.title, description: m.description, matterType: m.matterType, status: m.status, paymentMethod: m.paymentMethod, paymentMethodNote: m.paymentMethodNote, paymentMethodDecidedAt: isoOrUndef(m.paymentMethodDecidedAt), isTaxeArende: m.isTaxeArende, taxaLevel: m.taxaLevel, taxaHuvudforhandlingMin: m.taxaHuvudforhandlingMin, taxaHasFTax: m.taxaHasFTax, clientShareBips: m.clientShareBips, rattshjalpMaxTimmar: m.rattshjalpMaxTimmar, rattsskyddMaxOre: m.rattsskyddMaxOre, rattsskyddSjalvriskMinOre: m.rattsskyddSjalvriskMinOre, createdAt: isoOrUndef(m.createdAt) }),
    );
  }
}

async function createMatterContacts(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const mc of rows) {
    await c.matter.addContact(
      defined({ id: mc.id, matterId: mc.matterId, contactId: mc.contactId, role: mc.role, notes: mc.notes, createdAt: isoOrUndef(mc.createdAt) }),
    );
  }
}

async function createTimeEntries(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const te of rows) {
    await c.timeEntry.create(
      // `kind` (#2013): en "Deltagit i förhandling"-post (FORHANDLING) styr kostnadsräkningens taxa.
      defined({ id: te.id, userId: te.userId, matterId: te.matterId, date: isoOrUndef(te.date), minutes: te.minutes, description: te.description, billable: te.billable, hourlyRate: te.hourlyRate, invoiceId: te.invoiceId, kind: te.kind, createdAt: isoOrUndef(te.createdAt) }),
    );
  }
}

async function createExpenses(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const e of rows) {
    await c.expense.create(
      defined({ id: e.id, userId: e.userId, matterId: e.matterId, date: isoOrUndef(e.date), amount: e.amount, description: e.description, billable: e.billable, vatRate: e.vatRate, vatIncluded: e.vatIncluded, invoiceId: e.invoiceId, createdAt: isoOrUndef(e.createdAt) }),
    );
  }
}

async function createCalendarEvents(c: AnyCaller, rows: Row[]): Promise<void> {
  // startAt/endAt/createdAt är z.date()-input → skicka Date direkt (in-process caller).
  for (const ev of rows) {
    await c.calendar.create(
      defined({ id: ev.id, userId: ev.userId, kind: ev.kind, title: ev.title, description: ev.description, location: ev.location, startAt: ev.startAt, endAt: ev.endAt, allDay: ev.allDay, matterId: ev.matterId, visibility: ev.visibility, mirrorToOutlook: ev.mirrorToOutlook, createdAt: ev.createdAt }),
    );
  }
}

async function createTasks(c: AnyCaller, rows: Row[]): Promise<void> {
  // dueAt/completedAt/createdAt är z.date()-input → skicka Date direkt.
  for (const tk of rows) {
    await c.task.create(
      defined({ id: tk.id, userId: tk.userId, title: tk.title, description: tk.description, priority: tk.priority, status: tk.status, dueAt: tk.dueAt, completedAt: tk.completedAt, matterId: tk.matterId, createdAt: tk.createdAt }),
    );
  }
}

async function createDocumentTemplates(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const tpl of rows) {
    await c.documentTemplate.create(
      defined({ id: tpl.id, name: tpl.name, description: tpl.description, category: tpl.category, content: tpl.content, markup: tpl.markup, createdById: tpl.createdById, createdAt: isoOrUndef(tpl.createdAt) }),
    );
  }
}

/** Kontoren (Inställningar → Kontor), med seedens id så de är stabila mellan byggen. */
async function createOffices(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const o of rows) {
    await c.organization.addOffice(defined({ id: o.id, name: o.name, address: o.address, phone: o.phone, email: o.email, isMain: o.isMain }));
  }
}

/** Byråns egna dokument- och ärendetyper — inställningar på organisationen, inga egna rader. */
async function applyDocumentKinds(c: AnyCaller, orgs: Row[]): Promise<void> {
  for (const o of orgs) {
    // Byråns egna dokumenttyper (ADR 0038), ärendetyper (#1656, #2013) och reseplatser (#2294).
    const kinds = Array.isArray(o.documentKinds) ? o.documentKinds : [];
    if (kinds.length > 0) await c.organization.updateSettings({ documentKinds: kinds });
    const matterTypes = Array.isArray(o.matterTypes) ? o.matterTypes : [];
    if (matterTypes.length > 0) await c.organization.updateSettings({ matterTypes });
    const travelPlaces = Array.isArray(o.travelPlaces) ? o.travelPlaces : [];
    if (travelPlaces.length > 0) await c.organization.updateSettings({ travelPlaces });
  }
}

/** Byråns standardvyer för listor (Inställningar → Standardvyer). Kräver ADMIN. */
async function createOrgDefaults(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const p of rows) await c.prefs.setOrgDefault({ key: p.key, prefs: p.prefs });
}

/** Kör konflikt-sökningarna (check-flödet persisterar en konflikt-check-rad). */
async function runConflictChecks(c: AnyCaller, rows: Row[]): Promise<void> {
  for (const cc of rows) {
    await c.conflict.check(defined({ searchTerm: cc.searchTerm, searchType: cc.searchType }));
  }
}

export interface PopulateOptions {
  /** Hoppa över org + users (de bootstrappas separat). HTTP-seedningen (#846)
   *  kräver att admin-användaren redan finns (OIDC + assertAdmin), så org/users
   *  skapas in-process först; resten körs via HTTP-API:t. */
  skipOrgUsers?: boolean;
}

/**
 * Skapa BARA org + users (#846) — bootstrappen HTTP-seedningen kör in-process
 * innan den växlar till HTTP-API:t (admin-användaren måste finnas för att en
 * OIDC-token ska resolva + `user.create` är assertAdmin-gated). Returnerar antal.
 */
export async function bootstrapOrgUsers(caller: GeneratorCaller, seed: SeedDataset): Promise<{ organizations: number; users: number }> {
  const c = caller as AnyCaller;
  const organizations = pick(seed, "organizations");
  const users = pick(seed, "users");
  await createOrganizations(c, organizations);
  await createUsers(c, users);
  return { organizations: organizations.length, users: users.length };
}

export async function populate(caller: GeneratorCaller, seed: SeedDataset, opts: PopulateOptions = {}): Promise<PopulateResult> {
  const c = caller as AnyCaller;
  const organizations = pick(seed, "organizations");
  const users = pick(seed, "users");
  const contacts = pick(seed, "contacts");
  const matters = pick(seed, "matters");
  const matterContacts = pick(seed, "matterContacts");
  const timeEntries = pick(seed, "timeEntries");
  const expenses = pick(seed, "expenses");
  const calendarEvents = pick(seed, "calendarEvents");
  const tasks = pick(seed, "tasks");
  const documentTemplates = pick(seed, "documentTemplates");
  const conflictChecks = pick(seed, "conflictChecks");
  const offices = pick(seed, "offices");
  const orgPreferences = pick(seed, "orgPreferences");

  if (!opts.skipOrgUsers) {
    await createOrganizations(c, organizations); // rot — måste finnas före org-scopat
    await createUsers(c, users); // kräver ADMIN-principal (generatorns principal)
  }
  await createContacts(c, contacts);
  await createMatters(c, matters); // före matter-contacts + allt matterId-refererande
  await createMatterContacts(c, matterContacts);
  await createTimeEntries(c, timeEntries);
  await createExpenses(c, expenses);
  await createCalendarEvents(c, calendarEvents);
  await createTasks(c, tasks);
  await createDocumentTemplates(c, documentTemplates);
  await runConflictChecks(c, conflictChecks); // efter matter-contacts (söker i dem)
  // Byråns inställningar — så att Inställningar inte är tomma i demon.
  await createOffices(c, offices);
  await applyDocumentKinds(c, organizations);
  await createOrgDefaults(c, orgPreferences);

  return {
    organizations: organizations.length,
    users: users.length,
    contacts: contacts.length,
    matters: matters.length,
    matterContacts: matterContacts.length,
    timeEntries: timeEntries.length,
    expenses: expenses.length,
    calendarEvents: calendarEvents.length,
    tasks: tasks.length,
    documentTemplates: documentTemplates.length,
    conflictChecks: conflictChecks.length,
    offices: offices.length,
    orgPreferences: orgPreferences.length,
  };
}
