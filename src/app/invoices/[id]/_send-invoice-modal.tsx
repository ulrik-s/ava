"use client";

/**
 * Manuellt fakturautskick (#179) — utan servermjukvara. Advokaten skickar
 * fakturan som PDF via sin EGEN mailklient (helper `compose-mail`) eller laddar
 * ner PDF:en och bifogar själv. AVA registrerar utskicket i git-db:n (#178)
 * först när advokaten BEKRÄFTAR att hen skickat — undviker falska positiv
 * (att öppna mailklienten ≠ skickat). Ingen backend kan verifiera leverans här.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Mail, Download, X } from "lucide-react";
import { useState } from "react";

import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import type { AgencyPdf, AgencyTemplate } from "@/lib/client/documents/agency-template";
import { downloadBytes } from "@/lib/client/download-text";
import { useHelper, composeMailViaHelper } from "@/lib/client/helper/use-helper";
import { fakturaOrgMeta, type FakturaOrgMeta, type FakturaOrgSettings } from "@/lib/client/kostnadsrakning/faktura-org-meta";
import type { FakturaBreakdown, InvoiceSpecification } from "@/lib/client/kostnadsrakning/faktura-template";
import { useTRPC } from "@/lib/client/trpc";
import { bytesToBase64 } from "@/lib/shared/content-address";
import { formatKr } from "@/lib/shared/kr-format";
import type { AmountRounding, InvoicePurpose, InvoiceType } from "@/lib/shared/schemas/enums";
import type { InvoiceId, MatterId } from "@/lib/shared/schemas/ids";

export interface SendInvoiceModalProps {
  invoiceId: InvoiceId;
  /** Behövs för att hämta fakturaspecifikationen till bilagan (#938). */
  matterId: MatterId;
  invoiceNumber?: string | null | undefined;
  amount: number;
  /** Momsbelopp (öre) — utan spec/nedbrytning blir det netto/moms-raderna. */
  vatOre?: number | null | undefined;
  ocrReference?: string | null | undefined;
  invoiceDate?: string | Date | null | undefined;
  /** Förfallodagen — på fakturans uppgiftsblock (#2255). */
  dueDate?: string | Date | null | undefined;
  invoiceType?: InvoiceType | null | undefined;
  /** Typmarkören (#1933) — bilagans rubrik och fotnot för rådgivningsfakturan. */
  purpose?: InvoicePurpose | null | undefined;
  notes?: string | null | undefined;
  /** Fakturans radavrundning (#1438) — bilagan räknas som fakturan skapades. */
  amountRounding?: AmountRounding | null | undefined;
  /** Persisterad nedbrytning (#878) → uppdelningen klient/betalare i bilagan. */
  settlementBreakdown?: FakturaBreakdown | null | undefined;
  matterNumber: string;
  matterTitle: string;
  onClose: () => void;
  onRecorded: () => void;
}

function mailBody(p: SendInvoiceModalProps): string {
  const lines = [
    `Faktura ${p.invoiceNumber ?? ""}`.trim(),
    `Belopp: ${formatKr(p.amount)}`,
  ];
  if (p.ocrReference) lines.push(`OCR-referens: ${p.ocrReference}`);
  lines.push("", "Fakturan bifogas som PDF.");
  return lines.join("\n");
}

function pdfFileName(p: SendInvoiceModalProps): string {
  return `Faktura ${p.invoiceNumber ?? p.matterNumber}.pdf`;
}

/** Fakturaspecifikationen (#856) — tomt vid fel, bilagan faller då tillbaka på
 *  netto/moms-raderna i st.f. att utskicket stoppas. */
type SpecFetcher = (a: { matterId: MatterId; invoiceId: InvoiceId }) => Promise<InvoiceSpecification>;

/** Byråns inställningar (namn, org.nr, logga) till bilagans sidhuvud (#1439). */
type OrgFetcher = () => Promise<FakturaOrgSettings | null | undefined>;

/** Byråns fakturamall (#2313); `null` = standardmallen. */
type TemplateFetcher = () => Promise<AgencyTemplate>;

/** Underlaget bilagan hämtar när den byggs. */
interface PdfSources { spec: SpecFetcher; org: OrgFetcher; template: TemplateFetcher }

/** Meningen i utskicket när standardmallen fick ersätta byråns mall (#2313). */
const FALLBACK_NOTE = "Byråns fakturamall kunde inte användas, så fakturan ritades med standardmallen.";

/** Byråfälten — utan dem (fel/offline) blir bilagan bara utan logga. */
async function fetchOrgMeta(fetcher: OrgFetcher): Promise<FakturaOrgMeta> {
  try {
    return fakturaOrgMeta(await fetcher());
  } catch { return {}; }
}

async function fetchSpec(fetcher: SpecFetcher, p: SendInvoiceModalProps): Promise<InvoiceSpecification | null> {
  try {
    return await fetcher({ matterId: p.matterId, invoiceId: p.invoiceId });
  } catch { return null; }
}

/**
 * Bilagan renderas ur SAMMA vy-modell och samma mall som det arkiverade
 * fakturadokumentet (#938, #2313) → sammanställning på sida 1, specifikation
 * därefter. `fallback` = byråns mall gick inte att rita, standardmallen användes.
 */
async function buildPdf(p: SendInvoiceModalProps, recipient: string, sources: PdfSources): Promise<AgencyPdf> {
  const { buildFakturaView } = await import("@/lib/client/kostnadsrakning/faktura-template");
  const { fakturaPdfDate, renderAgencyFakturaPdf } = await import("@/lib/client/documents/faktura-pdf");
  const [spec, org, agency] = await Promise.all([fetchSpec(sources.spec, p), fetchOrgMeta(sources.org), sources.template()]);
  const view = buildFakturaView({
    invoice: {
      id: p.invoiceId, amount: p.amount, vatOre: p.vatOre,
      invoiceNumber: p.invoiceNumber, ocrReference: p.ocrReference, invoiceDate: p.invoiceDate, dueDate: p.dueDate,
      invoiceType: p.invoiceType, notes: p.notes, purpose: p.purpose, amountRounding: p.amountRounding,
    },
    recipient: recipient || p.matterTitle,
    meta: { matterNumber: p.matterNumber, matterTitle: p.matterTitle, ...org },
    spec, breakdown: p.settlementBreakdown,
  });
  return renderAgencyFakturaPdf(view, fakturaPdfDate(p.invoiceDate), agency);
}

/** Utskickets besked, med reserven först när standardmallen användes. */
function withFallback(pdf: AgencyPdf, message: string): string {
  return pdf.fallback ? `${FALLBACK_NOTE} ${message}` : message;
}

interface SendInvoiceState {
  recipient: string;
  setRecipient: (v: string) => void;
  prepared: boolean;
  busy: boolean;
  note: string | null;
  error: string | null;
  isPending: boolean;
  queuePending: boolean;
  onEmail: () => void;
  onDownload: () => void;
  onQueue: () => void;
  confirmSent: () => void;
}

/** Logiken bakom utskicket (PDF → helper/nedladdning → bekräfta → dispatch). */
function useSendInvoice(props: SendInvoiceModalProps): SendInvoiceState {
  const [recipient, setRecipient] = useState("");
  const [prepared, setPrepared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const helper = useHelper();
  const t = useTRPC(), queryClient = useQueryClient(), billing = useBillingQueryUtils();
  const sources: PdfSources = {
    spec: (a) => queryClient.query(t.billingRun.invoiceSpecification.queryOptions(a)),
    org: () => queryClient.query(t.organization.getSettings.queryOptions()),
    // Samma läsning som fakturadokumentet (`billingQueryUtils`, utan cache).
    template: () => billing.documentTemplate.forEngineKey.fetch({ key: "FAKTURA" }),
  };

  const record = useMutation(t.invoiceDispatch.recordManual.mutationOptions({
    onSuccess: () => { props.onRecorded(); props.onClose(); },
    onError: (e) => setError(e.message),
  }));
  // Automatiskt utskick (#392): köa → server-runtime-workern skickar via SMTP.
  const queue = useMutation(t.invoiceDispatch.queue.mutationOptions({
    onSuccess: () => { props.onRecorded(); props.onClose(); },
    onError: (e) => setError(e.message),
  }));

  const onQueue = (): void => {
    const trimmed = recipient.trim();
    if (!trimmed.includes("@")) { setError("Ange mottagarens e-post för automatiskt utskick."); return; }
    setError(null);
    queue.mutate({ invoiceId: props.invoiceId, channel: "email", recipient: trimmed });
  };

  const run = async (fn: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setNote(await fn());
      setPrepared(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onEmail = () => void run(async () => {
    const pdf = await buildPdf(props, recipient, sources);
    const { bytes } = pdf;
    const opened = Boolean(helper.version) && await composeMailViaHelper({
      ...(recipient ? { to: recipient } : {}),
      fileName: pdfFileName(props),
      contentBase64: bytesToBase64(bytes),
      mimeType: "application/pdf",
      subject: `Faktura ${props.invoiceNumber ?? props.matterNumber}`,
      body: mailBody(props),
    });
    if (opened) return withFallback(pdf, "Mailklienten öppnades med fakturan bifogad. Tryck skicka där.");
    downloadBytes(pdfFileName(props), new Uint8Array(bytes), "application/pdf");
    return withFallback(pdf, "Ingen helper hittades — PDF:en laddades ner. Bifoga den själv i din mailklient.");
  });

  const onDownload = () => void run(async () => {
    const pdf = await buildPdf(props, recipient, sources);
    downloadBytes(pdfFileName(props), new Uint8Array(pdf.bytes), "application/pdf");
    return withFallback(pdf, "PDF:en laddades ner.");
  });

  const confirmSent = () => {
    const trimmed = recipient.trim();
    record.mutate({
      invoiceId: props.invoiceId,
      channel: trimmed.includes("@") ? "email" : "manual",
      recipient: trimmed || "Manuellt utskick",
    });
  };

  return {
    recipient, setRecipient, prepared, busy, note, error,
    isPending: record.isPending, queuePending: queue.isPending,
    onEmail, onDownload, onQueue, confirmSent,
  };
}

export function SendInvoiceModal(props: SendInvoiceModalProps) {
  const s = useSendInvoice(props);
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex md:items-center md:justify-center md:p-4">
      <div className="bg-white w-full md:max-w-lg md:rounded-xl flex flex-col h-full md:h-auto overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="text-base sm:text-lg font-bold text-gray-900 flex items-center gap-2">
            <Mail size={18} className="text-blue-600" />
            Skicka faktura {props.invoiceNumber ?? ""}
          </h2>
          <button onClick={props.onClose} aria-label="Stäng" className="p-2 hover:bg-gray-100 rounded">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <label className="block text-sm">
            <span className="text-gray-700">Mottagarens e-post (valfritt)</span>
            <input
              type="email"
              value={s.recipient}
              onChange={(e) => s.setRecipient(e.target.value)}
              placeholder="klient@example.se"
              className="mt-1 w-full rounded border border-gray-300 px-3 py-1.5 text-sm"
            />
            <span className="mt-1 block text-xs text-gray-400">
              Används för både automatiskt och manuellt utskick.
            </span>
          </label>

          <AutoSendSection s={s} />
          <ManualSendSection s={s} />

          {s.note && <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded p-2">{s.note}</p>}
          {s.error && <p className="text-sm text-red-600">{s.error}</p>}

          <ConfirmSentBlock s={s} />
        </div>
      </div>
    </div>
  );
}

/** Automatiskt utskick: köa → server-runtime skickar via SMTP (#392). */
function AutoSendSection({ s }: { s: SendInvoiceState }) {
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
      <p className="text-sm font-medium text-blue-900 mb-1">Automatiskt utskick</p>
      <p className="text-xs text-blue-800 mb-2">
        Köa fakturan — servern skickar den via e-post (kräver konfigurerad SMTP).
      </p>
      <button
        onClick={s.onQueue}
        disabled={s.busy || s.queuePending || s.isPending}
        className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
      >
        <Mail size={15} /> {s.queuePending ? "Köar…" : "Köa för automatiskt utskick"}
      </button>
    </div>
  );
}

/** Manuellt utskick: advokaten skickar via egen mailklient (helper) / nedladdning. */
function ManualSendSection({ s }: { s: SendInvoiceState }) {
  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <p className="text-sm font-medium text-gray-900 mb-1">Manuellt utskick</p>
      <p className="text-xs text-gray-500 mb-2">
        Skicka från din egen e-post via helper-appen, eller ladda ner PDF:en och bifoga själv.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          onClick={s.onEmail}
          disabled={s.busy || s.isPending}
          className="px-3 py-1.5 text-sm bg-gray-800 text-white rounded hover:bg-gray-900 disabled:opacity-50 flex items-center gap-1.5"
        >
          <Mail size={15} /> Öppna i mailklient
        </button>
        <button
          onClick={s.onDownload}
          disabled={s.busy || s.isPending}
          className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1.5"
        >
          <Download size={15} /> Ladda ner PDF
        </button>
      </div>
    </div>
  );
}

/** "Markera som skickad" efter att man förberett ett manuellt utskick. */
function ConfirmSentBlock({ s }: { s: SendInvoiceState }) {
  if (!s.prepared) return null;
  return (
    <div className="border-t pt-3">
      <p className="text-sm text-gray-700 mb-2">
        Har du skickat fakturan? Markera den som skickad så registreras utskicket i AVA.
      </p>
      <button
        onClick={s.confirmSent}
        disabled={s.isPending}
        className="px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50"
      >
        {s.isPending ? "Registrerar…" : "Markera som skickad"}
      </button>
    </div>
  );
}
