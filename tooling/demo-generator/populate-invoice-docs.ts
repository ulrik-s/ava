/**
 * `populateInvoiceDocs` — genererar ett FAKTURA-dokument per faktura och kopplar
 * det till fakturan (document.register med invoiceId), så att faktura-detaljen
 * kan länka till "hela bilden" — en formell faktura som ligger i ärendet.
 *
 * PDF:en renderas med APPENS delade vy-modell och PDF-renderare
 * (`buildFakturaView` + `renderFakturaPdf`, #937/#1439) — demon hade tidigare en
 * EGEN renderare, så mall-ändringar nådde aldrig demons fakturor. Nu finns en
 * enda renderare, underlaget hämtas ur samma router som appen använder
 * (`billingRun.invoiceSpecification`), och demons fakturor är PDF:er precis som
 * appens (#1439).
 */

import { fakturaPdfDate, renderFakturaPdf } from "@/lib/client/documents/faktura-pdf";
import { fakturaOrgMeta, type FakturaOrgMeta } from "@/lib/client/kostnadsrakning/faktura-org-meta";
import { buildFakturaView, fakturaHeading, type FakturaBreakdown } from "@/lib/client/kostnadsrakning/faktura-template";
import { isRadgivningInvoice } from "@/lib/shared/billing/radgivning-entry";
import { invoiceBreakdown } from "@/lib/shared/billing/settlement-view";
import { BILLING_RUN_RECIPIENT_LABELS } from "@/lib/shared/schemas/enums";
import type { BinarySink, GeneratorCaller } from "./backend-target";
import { ensureFolderPath, INVOICE_FOLDER, type FolderCache } from "./folder-filing";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Dokument-id för en faktura. Default = läsbar `invdoc-<id>` (in-memory demo +
 *  GH Pages). Server-first (Postgres uuid-kolumn) skickar in en uuid-generator. */
export type InvoiceDocIdFn = (invoiceId: string) => string;

/** Får ett genererat dokument (#878): slutfakturor (FINAL), kreditfakturor (CREDIT),
 *  allt med en persisterad nedbrytning (aconton, `invoiceBreakdown`) + rådgivnings-
 *  fakturan. Så alla fakturor på ett slutreglerat ärende blir öppningsbara på GH Pages. */
function shouldGenerateDoc(summary: Any): boolean {
  if (summary.invoiceType === "FINAL" || summary.invoiceType === "CREDIT") return true;
  if (invoiceBreakdown<unknown>(summary) != null) return true;
  return isRadgivningInvoice(summary);
}

/** Nedbrytningen (#878/#880) → mall-argumentet. Tidsraderna följer med så
 *  specifikationen kan renderas även när arbetet ligger på motpartens faktura. */
function breakdownOf(inv: Any): FakturaBreakdown | null {
  const b = invoiceBreakdown<Any>(inv);
  if (!b) return null;
  return { rows: b.rows ?? [], totalLabel: b.totalLabel, totalOre: b.totalOre, timeLines: b.timeLines ?? [] };
}

/** Uppslag som gäller hela byrån och därför hämtas EN gång, inte per faktura. */
interface DocLookups {
  /** invoiceId → billing-runs mottagare (KLIENT/FORSAKRING/RATTSHJALPSMYNDIGHET/DOMSTOL). */
  recipientByInvoice: Map<string, string>;
  /** matterId → klientens namn (ärendelistans KLIENT-include). */
  clientByMatter: Map<string, string>;
  /** matterId → klientens postadress — fönsteradressen på klientfakturor (#2255). */
  addressByMatter: Map<string, string>;
  /** Byråns namn, org.nr och logga (#1439) — samma på alla fakturor. */
  org: FakturaOrgMeta;
}

async function loadLookups(c: Any): Promise<DocLookups> {
  const [runsRes, mattersRes, org] = await Promise.all([c.billingRun.list({}), c.matter.list({ pageSize: 500 }), c.organization.getSettings()]);
  const runs: Any[] = runsRes?.runs ?? [];
  const matters: Any[] = mattersRes?.matters ?? [];
  return {
    recipientByInvoice: new Map(runs.filter((r) => r.invoiceId).map((r) => [String(r.invoiceId), String(r.recipient)])),
    clientByMatter: new Map(matters.map((m) => [String(m.id), clientNameOf(m)]).filter((e): e is [string, string] => !!e[1])),
    addressByMatter: new Map(matters.map((m) => [String(m.id), clientAddressOf(m)]).filter((e): e is [string, string] => !!e[1])),
    org: fakturaOrgMeta(org),
  };
}

function clientNameOf(matter: Any): string | undefined {
  const link = (matter.contacts ?? []).find((mc: Any) => mc.role === "KLIENT");
  return link?.contact?.name ?? undefined;
}

function clientAddressOf(matter: Any): string | undefined {
  const link = (matter.contacts ?? []).find((mc: Any) => mc.role === "KLIENT");
  return link?.contact?.address ?? undefined;
}

/** Klienten, och klientens adress när fakturan går till klienten (#2255). */
function clientMeta(inv: Any, l: DocLookups): { clientName?: string; recipientAddress?: string } {
  const matterId = String(inv.matter.id);
  const clientName = l.clientByMatter.get(matterId);
  const recipient = l.recipientByInvoice.get(String(inv.id));
  const address = !recipient || recipient === "KLIENT" ? l.addressByMatter.get(matterId) : undefined;
  return { ...(clientName ? { clientName } : {}), ...(address ? { recipientAddress: address } : {}) };
}

/**
 * Mottagar-etikett: härledd ur den billing-run som skapade fakturan (dess
 * `recipient`), så domstols-/försäkrings-/klientfakturor får rätt mottagare.
 * Klientfakturor (och fakturor utan run, t.ex. rådgivningstimmen) → klientens namn.
 */
function recipientOf(inv: Any, l: DocLookups): string {
  const recipient = l.recipientByInvoice.get(String(inv.id));
  if (recipient && recipient !== "KLIENT") return payerLabel(recipient);
  return l.clientByMatter.get(String(inv.matter.id)) ?? BILLING_RUN_RECIPIENT_LABELS.KLIENT;
}

function payerLabel(recipient: string): string {
  return BILLING_RUN_RECIPIENT_LABELS[recipient as keyof typeof BILLING_RUN_RECIPIENT_LABELS] ?? recipient;
}

/** Fakturans PDF via appens renderare — sammanställning först, specifikation efter. */
async function renderDoc(c: Any, inv: Any, l: DocLookups): Promise<Uint8Array> {
  const spec = await c.billingRun.invoiceSpecification({ matterId: inv.matter.id, invoiceId: inv.id });
  return renderFakturaPdf(buildFakturaView({
    invoice: {
      id: inv.id, amount: inv.amount, vatOre: inv.vatOre, invoiceNumber: inv.invoiceNumber,
      ocrReference: inv.ocrReference, invoiceDate: inv.invoiceDate, dueDate: inv.dueDate, invoiceType: inv.invoiceType,
      notes: inv.notes, purpose: inv.purpose,
    },
    recipient: recipientOf(inv, l),
    meta: { matterNumber: inv.matter.matterNumber, matterTitle: inv.matter.title, ...clientMeta(inv, l), ...l.org },
    spec, breakdown: breakdownOf(inv),
  }), undefined, fakturaPdfDate(inv.invoiceDate));
}

export async function populateInvoiceDocs(caller: GeneratorCaller, sink?: BinarySink, idFor?: InvoiceDocIdFn): Promise<number> {
  const c = caller as Any;
  // Kuvertform sedan #1014 — raderna bor under `items`.
  const { items: invoices } = (await c.invoice.list({})) as { items: Any[] };
  const lookups = await loadLookups(c);
  // Fakturadokumenten filas som allt annat (#985) — utan mapp hade 46 av demons
  // 121 dokument legat kvar i roten och trädet sett halvsorterat ut.
  const folders: FolderCache = new Map();
  let count = 0;
  for (const summary of invoices) {
    if (!shouldGenerateDoc(summary)) continue;
    const inv = await c.invoice.getById({ id: summary.id });
    const bytes = await renderDoc(c, inv, lookups);
    const id = idFor ? idFor(inv.id) : `invdoc-${inv.id}`;
    const storagePath = `documents/content/${id}.pdf`;
    const size = sink ? sink(storagePath, bytes) : bytes.byteLength;
    // Tydlig etikett per fakturatyp så den inte förväxlas i fil-listan (#870/#878)
    // — samma rubrik som mallen sätter i dokumentet.
    const label = fakturaHeading(inv);
    const folderId = await ensureFolderPath(c, String(inv.matter.id), INVOICE_FOLDER, folders);
    await c.document.register({
      id, matterId: inv.matter.id, invoiceId: inv.id, folderId,
      fileName: `${label} ${inv.matter.matterNumber}.pdf`,
      mimeType: "application/pdf", sizeBytes: size, storagePath,
      title: `${label} — ${inv.matter.matterNumber}`,
      kinds: ["FAKTURA"], analysisStatus: "DONE",
      createdAt: inv.invoiceDate ? new Date(inv.invoiceDate).toISOString() : undefined,
    });
    count++;
  }
  return count;
}
