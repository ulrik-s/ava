"use client";

/**
 * `generateKrDoc` (#828 steg 4) — generera ett kostnadsräknings-DOKUMENT (PDF)
 * för rättshjälp och lägg det i ärendets fil-lista, parallellt med
 * KOSTNADSRAKNING-billing-run:en.
 *
 * Rättshjälpens KR värderas på timkostnadsnormen (inte brottmålstaxan) →
 * `isTaxeArende: false` i `buildKostnadsrakningContext` ger arvode =
 * timkostnadsnorm × billable tid. Ingen huvudförhandling (hufStart = hufEnd).
 *
 * Använder `document.register` (inga events → ingen read-only-trap) precis som
 * `generateFakturaFromTemplate`, så det funkar i både demo- och git/server-backend.
 */

import type { KrDocumentFields, TimeEntryInput } from "@/lib/shared/billing/kostnadsrakning";
import { omitUndefined } from "@/lib/shared/omit-undefined";
import { asId, type BillingRunId, type MatterId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { uuidv7 } from "@/lib/shared/uuid";
import type { AgencyTemplateUtils, DocUtils, RegisterMut } from "./generate-faktura-doc";

/** Dokumentets metadata; dokumentfälten (#1218) ger målnummer, titel, sidfot. */
export interface KrDocMeta extends KrDocumentFields {
  matterNumber: string;
  matterTitle: string;
  clientName?: string;
  courtName?: string;
  defenderName: string;
  defenderEmail?: string;
  organizationName?: string;
  organizationOrgNumber?: string;
  organizationAddress?: string;
  /** Rättshjälp: rådgivningstimmen betald separat → transparens-rad. */
  radgivningPaid?: boolean;
}

export interface KrDocExpense {
  id: string; date: string | Date; description: string;
  amount: number; vatRate?: number; vatIncluded?: boolean; billable?: boolean;
}
/** Tidspost till KR-dokumentet. Låsfälten (#1205) avgör om posten redan är
 *  fakturerad (t.ex. rådgivningstimmen) och därför utelämnas. */
export type KrDocTimeEntry = TimeEntryInput;

export interface GenerateKrDocArgs {
  matterId: MatterId;
  meta: KrDocMeta;
  expenses: readonly KrDocExpense[];
  timeEntries: readonly KrDocTimeEntry[];
  /** Kostnadsräkningens körning: posterna den just frös är dess underlag (#1205),
   *  och dokumentet länkas till den så att det försvinner om körningen ångras (#1230). */
  ownBillingRunId?: BillingRunId;
  /** Kostnadsräkningens datum (#2375): en kommande dag ger dokumentets datum,
   *  normåret och filnamnet. Utelämnat: tiden då dokumentet ritas, som förut. */
  yrkandeDate?: Date;
  register: RegisterMut;
  /** Dokumentlistorna och byråns kostnadsräkningsmall (#2315). */
  utils: DocUtils & AgencyTemplateUtils;
}

/** Utfallet: skapat, eller skapat med standardmallen för att byråns mall inte gick att rita (#2315). */
export type KrDocOutcome = "generated" | "generated-fallback";

/**
 * Rita kostnadsräkningen med byråns mall (annars standardmallen, daterad med
 * yrkandet) och lägg den i ärendets dokument.
 */
export async function generateKrDoc(args: GenerateKrDocArgs): Promise<KrDocOutcome> {
  const { matterId, meta, expenses, timeEntries, ownBillingRunId, register, utils } = args;
  const { buildKostnadsrakningContext, withDocumentFields } = await import("@/lib/shared/billing/kostnadsrakning");
  const { renderAgencyKostnadsrakningPdf } = await import("@/lib/client/kostnadsrakning/render-pdf");
  const { persistGeneratedDoc } = await import("@/lib/client/demo/persist-generated-doc");

  const now = new Date();
  const yrkandeDate = args.yrkandeDate ?? now;
  const ctx = buildKostnadsrakningContext(withDocumentFields({
    matter: { matterNumber: meta.matterNumber, title: meta.matterTitle, ...omitUndefined({ clientName: meta.clientName, radgivningPaid: meta.radgivningPaid }) },
    defender: { name: meta.defenderName, ...omitUndefined({ email: meta.defenderEmail }) },
    organization: omitUndefined({ name: meta.organizationName, orgNumber: meta.organizationOrgNumber, address: meta.organizationAddress }),
    ...omitUndefined({ courtName: meta.courtName }),
    // Ingen huvudförhandling i rättshjälps-KR:n — arvodet kommer ur tidsposterna.
    hufStart: now, hufEnd: now,
    // Yrkandet framställs när räkningen skapas (#980), eller den valda kommande
    // dagen (#2375). HUF-fälten och dokumentets id följer inte med: de är `now`.
    yrkandeDate,
    isTaxeArende: false,
    expenses,
    timeEntries,
    ...omitUndefined({ ownBillingRunId }),
  }, meta));

  const agency = await utils.documentTemplate.forEngineKey.fetch({ key: "KOSTNADSRAKNING" });
  const { bytes, fallback } = await renderAgencyKostnadsrakningPdf({ result: ctx }, yrkandeDate, agency);

  // uuid — servern lagrar bara uuid-nycklade rader (dataförlusten 2026-09-23).
  const docId = uuidv7(now.getTime());
  const fileName = `Kostnadsräkning ${meta.matterNumber} ${stockholmDay(yrkandeDate)}.pdf`;
  const storagePath = `documents/content/${docId}.pdf`;
  await register.mutateAsync({
    id: asId<"DocumentId">(docId), matterId, fileName, mimeType: "application/pdf",
    sizeBytes: bytes.byteLength, storagePath, kinds: ["KOSTNADSRAKNING"],
    analysisStatus: "DONE",
    ...omitUndefined({ billingRunId: ownBillingRunId }),
  });
  await persistGeneratedDoc({ id: docId, storagePath, fileName, mimeType: "application/pdf", bytes });
  try {
    await utils.document.tree.invalidate({ matterId });
    await utils.document.tree.refetch({ matterId });
    await utils.document.list.invalidate();
  } catch { /* best-effort */ }
  return fallback ? "generated-fallback" : "generated";
}
