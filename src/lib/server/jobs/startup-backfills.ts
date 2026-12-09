/**
 * Uppstartsfyllningar (#2177) — datafyllningar som server-first kör en gång
 * efter varje start, i bakgrunden.
 *
 * Förebild: `JOB_SCHEDULES` (`job-queue.ts`). En fyllning är en post i
 * `STARTUP_BACKFILLS` med namn, ägar-issue och slutdatum; `runStartupBackfills`
 * kör posterna i tur och ordning och loggar start, resultat och fel på samma
 * sätt. Ett fel i en fyllning loggas och stoppar varken nästa fyllning eller
 * servern.
 *
 * En fyllning är tillfällig: den flyttar äldre rader till en ny form, och när
 * alla rader är flyttade gör den ingenting. `removeBy` är dagen då den senast
 * ska vara borttagen; ett enhetstest fäller CI när dagen har passerats, och
 * ägar-issuet beskriver hur man ser att den kan tas bort.
 */

import type { OrganizationId } from "@/lib/shared/schemas/ids";
import type { Repositories } from "../repositories/repositories";
import { backfillDocumentKinds } from "./document-kinds-backfill";
import { krUnlockSummary, unlockMislockedByKostnadsrakning } from "./kostnadsrakning-unlock-backfill";
import { backfillLayoutTemplates } from "./layout-templates-backfill";
import { backfillSettlementKrLinks } from "./settlement-kr-link-backfill";

/** Det en fyllning får av servern. */
export interface StartupBackfillDeps {
  /** Typade repos mot den auktoritativa databasen. */
  repos: Repositories;
  /** Byråerna som fylls (server-first: `AVA_ORGANIZATION_ID`). */
  organizationIds: readonly OrganizationId[];
  /** Fel per rad eller byrå; fyllningen fortsätter med nästa. */
  onError: (message: string) => void;
  /** Loggrad med fyllningens prefix (bara referenser och antal). */
  log: (message: string) => void;
}

/** Ett issue: en URL eller `owner/repo#N`. */
export type IssueRef = `https://${string}` | `${string}/${string}#${number}`;

/** En dag som `YYYY-MM-DD`. */
export type IsoDate = `${number}-${number}-${number}`;

/** En uppstartsfyllning i registret. */
export interface StartupBackfill {
  /** Namnet i loggen. */
  name: string;
  /** Kör fyllningen; svarar med en rad som sammanfattar resultatet. */
  run(deps: StartupBackfillDeps): Promise<string>;
  /** Issuet som äger borttagningen. */
  ownerIssue: IssueRef;
  /** Senaste dagen fyllningen får finnas kvar; testet fäller CI efter den. */
  removeBy: IsoDate;
}

/** De uppstartsfyllningar server-first kör, i den här ordningen. */
export const STARTUP_BACKFILLS: readonly StartupBackfill[] = [
  {
    // ADR 0038 §5: typerna från de äldre fälten → `kinds`, efter omstarten så
    // även rader som den gamla servern hann skriva kommer med.
    name: "dokumenttyper",
    run: async ({ repos, organizationIds, onError }) => {
      const r = await backfillDocumentKinds(repos, organizationIds, onError);
      return `${r.documents} dokument, ${r.organizations} byråer flyttade, ${r.failed} fel`;
    },
    ownerIssue: "https://github.com/ulrik-s/ava-feedback/issues/57",
    removeBy: "2027-01-31",
  },
  {
    // #2356: poster som en kostnadsräkning låste felaktigt när fakturan skapades
    // (v0.7.83) blir ofakturerade igen. Kan tas bort när loggen visar 0 i alla byråer.
    name: "kostnadsräkningslås",
    run: async ({ repos, organizationIds, log, onError }) =>
      krUnlockSummary(await unlockMislockedByKostnadsrakning(repos, organizationIds, log, onError)),
    ownerIssue: "ulrik-s/ava#2356",
    removeBy: "2027-03-31",
  },
  {
    // #2358: äldre slutregleringar i rättshjälp → `krBillingRunId` på båda
    // FINAL-körningarna och byråns prutningspost fryst till kostnadsräkningen.
    name: "slutregleringens kostnadsräkning",
    run: async ({ repos, organizationIds, onError }) => {
      const r = await backfillSettlementKrLinks(repos, organizationIds, onError);
      return `${r.linked} kopplade, ${r.skipped} lämnade, ${r.failed} fel`;
    },
    ownerIssue: "https://github.com/ulrik-s/ava/issues/2358",
    removeBy: "2027-03-31",
  },
  {
    // #2410 (ADR 0042, beslut 4): byråernas HTML-mallar → en ny rad i
    // layoutspråket, originalet mjukraderat. Kan tas bort när loggen visar 0
    // gjorda om i alla byråer (det som står kvar i HTML skrivs om för hand).
    name: "dokumentmallar i layoutspråket",
    run: async ({ repos, organizationIds, onError }) => {
      const r = await backfillLayoutTemplates(repos, organizationIds, onError);
      return `${r.converted} gjorda om, ${r.leftInHtml} kvar i HTML, ${r.failed} fel`;
    },
    ownerIssue: "ulrik-s/ava#2410",
    removeBy: "2027-03-31",
  },
];

/** Det runnern behöver utöver fyllningarnas beroenden. */
export interface RunStartupBackfillsOptions {
  /** Fyllningarnas beroenden; `onError` och `log` sätts av runnern per fyllning. */
  deps: Omit<StartupBackfillDeps, "onError" | "log">;
  /** Loggrad. */
  log: (message: string) => void;
  /** Registret (standard `STARTUP_BACKFILLS`); tester skickar ett eget. */
  backfills?: readonly StartupBackfill[];
}

/** Kör en fyllning; ett fel loggas i stället för att kastas. */
async function runOne(backfill: StartupBackfill, opts: RunStartupBackfillsOptions): Promise<void> {
  const prefix = `uppstartsfyllning ${backfill.name}`;
  opts.log(`${prefix}: startar (tas bort senast ${backfill.removeBy}, ${backfill.ownerIssue})`);
  try {
    const line = (m: string): void => opts.log(`${prefix}: ${m}`);
    const summary = await backfill.run({ ...opts.deps, onError: line, log: line });
    opts.log(`${prefix}: klar — ${summary}`);
  } catch (err) {
    opts.log(`${prefix}: misslyckades — ${String(err)}`);
  }
}

/**
 * Kör fyllningarna i tur och ordning. Avvisas aldrig: anroparen kan starta den
 * med `void` utan att vänta, och servern serverar under tiden.
 */
export async function runStartupBackfills(opts: RunStartupBackfillsOptions): Promise<void> {
  for (const backfill of opts.backfills ?? STARTUP_BACKFILLS) {
    await runOne(backfill, opts);
  }
}
