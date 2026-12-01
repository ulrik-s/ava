"use client";

/**
 * `BillingPanel` — översikt + skapa-faktura-actions per ärende.
 *
 * Visar summa-kort (`BillingSummary`: Upparbetat ofakturerat / Yrkat i
 * kostnadsräkning / Fakturerat / Betalt),
 * lista över billing-runs (aconto, slutfaktura, kostnadsräkning) och en
 * "+ Skapa faktura"-knapp som öppnar rätt dialog beroende på matter:s
 * paymentMethod.
 *
 * Varje kostnadsräkning som väntar på dom har ett eget KR-kort (`_kr-cards.tsx`,
 * #2298) och avvecklas i TVÅ steg (`kostnadsrakning-flow.ts`): "Registrera beslut"
 * (dömt belopp + ev. prutning) → "Skapa faktura", som öppnar verdict-dialogen
 * (offentligt uppdrag) eller slutregleringen (rättshjälp) för kortets körning.
 * Servern läser prutningen ur beslutet; det finns ingen ett-stegs-knapp (#996).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { SECTION_FILL_CLASS, sectionHeaderClass } from "@/components/ui/section-tone";
import { invalidateBillingSideEffects, invalidateDocumentLists } from "@/lib/client/billing/invalidate-billing-side-effects";
import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import { useMatterInvariants } from "@/lib/client/diagnostics/use-matter-invariants";
import { fakturaOrgMeta, pickFakturaOrgMeta } from "@/lib/client/kostnadsrakning/faktura-org-meta";
import type { FakturaDocInvoice } from "@/lib/client/kostnadsrakning/faktura-template";
import { generateFakturaFromTemplate } from "@/lib/client/kostnadsrakning/generate-faktura-doc";
import { useTRPC } from "@/lib/client/trpc";
import { availableActions, type BillingAction, type BillingActionType, type FlowMatter } from "@/lib/shared/billing/billing-flow";
import { insurerPruningPending } from "@/lib/shared/billing/billing-todo";
import { omitUndefined } from "@/lib/shared/omit-undefined";
import { BILLING_RUN_RECIPIENT_LABELS } from "@/lib/shared/schemas/enums";
import type { BillingRunId, MatterId } from "@/lib/shared/schemas/ids";
import { BillingActions, useApplyBillingShortcut } from "./_billing-actions";
import { BillingDialog, type BillingMeta } from "./_billing-dialog";
import { runDateOf, RunsList, svDate, type BillingRunRow, type StandaloneInvoiceRow } from "./_billing-runs-list";
import { BillingSummary } from "./_billing-summary";
import { clientAddressOf, clientOf, KostnadsrakningEntry, type MatterContext } from "./_kostnadsrakning-entry";
import { KostnadsrakningCards } from "./_kr-cards";
import { RadgivningEntryWarning } from "./_radgivning-entry";
import { RecordBeslutDialog } from "./_record-beslut-dialog";
import { SettlementDialog } from "./_settlement-dialog";
import { SjalvriskAccontoHint } from "./_sjalvrisk-aconto-hint";
import { VerdictDialog } from "./_verdict-dialog";

interface Props {
  matterId: MatterId;
  matter: MatterContext;
  /** Begäran om att fakturera nu (#1853): panelen öppnar det flödet väljer. */
  shortcutRequested?: boolean | undefined;
  /** Fakturan begäran gäller (en omgjord faktura, #2260); utelämnad = flödet väljer. */
  shortcutPreferred?: BillingActionType | undefined;
  /** Anropas en gång när begäran hanterats, också när inget öppnas. */
  onShortcutDone?: (() => void) | undefined;
}

/** Fakturor som INTE är kopplade till en billing-run (t.ex. rådgivningstimmen). */
function standaloneInvoices(invoices: StandaloneInvoiceRow[] | undefined, rows: BillingRunRow[]): StandaloneInvoiceRow[] {
  const runInvoiceIds = new Set(rows.map((r) => String(r.invoiceId)).filter((id) => id !== "null" && id !== "undefined"));
  return (invoices ?? []).filter((i) => !runInvoiceIds.has(String(i.id)));
}

/** Fristående klientfakturor (#853) — t.ex. rådgivningstimmen (STANDARD, ingen
 *  billing-run). Egen hook så att kuvertets `?.items` (#1014) inte belastar
 *  `BillingPanel`:s komplexitetstak. */
function useStandaloneInvoices(matterId: MatterId, rows: BillingRunRow[]): StandaloneInvoiceRow[] {
  const invoices = useQuery(useTRPC().invoice.list.queryOptions({ matterId })).data;
  return standaloneInvoices(invoices?.items as StandaloneInvoiceRow[] | undefined, rows);
}

type DialogState = "NONE" | "ACCONTO" | "FINAL";

/** Serverns felmeddelande under panelen (t.ex. "kan inte ångras efter beslut"). */
function MutationErrorLine({ error }: { error: { message: string } | null }) {
  return error ? <p role="alert" className="mx-2 text-sm text-red-700">{error.message}</p> : null;
}

interface DialogsProps {
  matterId: MatterId; matter: MatterContext; rows: BillingRunRow[];
  dialog: DialogState; setDialog: (s: DialogState) => void;
  verdictRunId: BillingRunId | null; setVerdictRunId: (id: BillingRunId | null) => void;
  onRefetch: () => void;
}

function useBillingMeta(matter: MatterContext): BillingMeta {
  const settings = useQuery(useTRPC().organization.getSettings.queryOptions()).data;
  return {
    matterNumber: matter.matterNumber, matterTitle: matter.title,
    ...omitUndefined({
      clientName: clientOf(matter) || undefined, clientAddress: clientAddressOf(matter) || undefined,
      clientShareBips: matter.clientShareBips ?? undefined,
    }),
    // Byråns namn, org.nr och logga till fakturadokumenten (#1439).
    ...fakturaOrgMeta(settings),
  };
}

/** Vilken körning slutregleringen gäller; `{}` = menyns val, utan körning. */
type SettleState = { billingRunId?: BillingRunId } | null;

/** KR:ns föreslagna + dömda belopp till verdict-dialogen (faller tillbaka på
 *  föreslaget när dömt ännu saknas) — utbrutet så BillingDialogs håller sig ≤8. */
function verdictAmounts(pending: BillingRunRow | undefined): { workValueOre: number; awardedOre: number } {
  const workValueOre = pending?.amountOre ?? 0;
  return { workValueOre, awardedOre: pending?.awardedOre ?? workValueOre };
}

function BillingDialogs({ matterId, matter, rows, dialog, setDialog, verdictRunId, setVerdictRunId, onRefetch }: DialogsProps) {
  const amounts = verdictAmounts(rows.find((r) => r.id === verdictRunId));
  const meta = useBillingMeta(matter);
  return (
    <>
      {dialog !== "NONE" && (
        <BillingDialog matterId={matterId} type={dialog} meta={meta}
          existingAccontos={rows.filter((r) => r.type === "ACCONTO" && r.status === "SENT")}
          onClose={() => { setDialog("NONE"); onRefetch(); }} />
      )}
      {verdictRunId && (
        <VerdictDialog billingRunId={verdictRunId} workValueOre={amounts.workValueOre}
          awardedOre={amounts.awardedOre}
          matterId={matterId} matterNumber={matter.matterNumber} matterTitle={matter.title}
          clientName={clientOf(matter)} organization={pickFakturaOrgMeta(meta)}
          onClose={() => { setVerdictRunId(null); onRefetch(); }} />
      )}
    </>
  );
}

/** Beslutsdialogen för kortets körning (registrera eller rätta, #2359); ingen körning = ingen dialog. */
function BeslutDialogFor({ rows, runId, onClose, onDone }: { rows: readonly BillingRunRow[]; runId: BillingRunId | null; onClose: () => void; onDone: () => void }) {
  const run = rows.find((r) => r.id === runId);
  return run ? <RecordBeslutDialog run={run} onClose={onClose} onDone={onDone} /> : null;
}

export function BillingPanel({ matterId, matter, shortcutRequested, shortcutPreferred, onShortcutDone }: Props) {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const utils = useBillingQueryUtils();
  const runs = useQuery(t.billingRun.list.queryOptions({ matterId }));
  // Självupptäck inkonsistenser (t.ex. KR väntar på dom utan KR-dokument).
  useMatterInvariants({ matterId, matterNumber: matter.matterNumber });
  const [dialog, setDialog] = useState<DialogState>("NONE");
  const [showKr, setShowKr] = useState(false);
  const [settle, setSettle] = useState<SettleState>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [verdictRunId, setVerdictRunId] = useState<BillingRunId | null>(null);
  const [beslutRunId, setBeslutRunId] = useState<BillingRunId | null>(null);
  const rows = (runs.data?.runs ?? []) as BillingRunRow[];
  // Visas i faktura-listan utöver billing-runs.
  const standalone = useStandaloneInvoices(matterId, rows);
  // Flödesmodellen (#816) styr menyn + dom-bannern: fasen härleds ur runs+matter
  // och avgör vilka actions som erbjuds och vad domsknappen öppnar.
  const flowMatter: FlowMatter = { paymentMethod: matter.paymentMethod ?? "PENDING", rattsskyddNekadAt: matter.rattsskyddNekadAt };
  const actions = availableActions(flowMatter, rows);
  // Efter en fakturering ändras både körningarna OCH vad som är ofryst/ofakturerat
  // — invalidera "Upparbetat ofakturerat" (proposal) + fakturalistan, annars visar
  // panelen stale belopp tills sidan laddas om.
  const refetch = () => {
    void runs.refetch();
    void utils.billingRun.proposal.invalidate({ matterId });
    void queryClient.invalidateQueries(t.invoice.list.queryFilter());
    void queryClient.invalidateQueries(t.timeEntry.list.queryFilter({ matterId }));
    void queryClient.invalidateQueries(t.expense.list.queryFilter({ matterId }));
    invalidateBillingSideEffects(utils);
  };
  const appeal = useMutation(t.billingRun.appealKostnadsrakning.mutationOptions({ onSuccess: refetch }));
  // Ångrad KR tar bort sitt dokument (#1230) → dokumentlistorna hämtas om.
  const voidKr = useMutation(t.billingRun.voidKostnadsrakning.mutationOptions({ onSuccess: () => { refetch(); invalidateDocumentLists(utils); } }));
  // Routa action → dialog via descriptorns `dialog`-fält (panelen är "dum").
  const onPick = (a: BillingAction) => {
    if (a.dialog === "kostnadsrakning") setShowKr(true);
    else if (a.dialog === "settlement") setSettle({});
    else setDialog(a.type as DialogState);
  };
  useApplyBillingShortcut({ requested: shortcutRequested, preferred: shortcutPreferred, runs, matter: flowMatter, rows, onPick,
    openMenu: () => setMenuOpen(true), onDone: onShortcutDone });
  return (
    <div className={SECTION_FILL_CLASS}>
      <div className={sectionHeaderClass("green")}>
        <h2 className="font-semibold text-gray-900">Fakturering</h2>
        <BillingActions actions={actions} open={menuOpen} onOpenChange={setMenuOpen} onPick={onPick} />
      </div>
      <BillingSummary matterId={matterId} runs={rows} />
      <RadgivningBanner matterId={matterId} matter={matter} onRecorded={refetch} />
      <RadgivningEntryWarning matterId={matterId} paymentMethod={matter.paymentMethod} />
      <SjalvriskAccontoHint matterId={matterId} paymentMethod={matter.paymentMethod} clientShareBips={matter.clientShareBips}
        actions={actions} onOpen={() => setDialog("ACCONTO")} />
      <InsurerPruningBanner matterId={matterId} matter={matter} rows={rows} onRecorded={refetch} />
      <KostnadsrakningCards matterId={matterId} rows={rows} handlers={{
        onRegistreraBeslut: setBeslutRunId,
        onOverklaga: (id) => appeal.mutate({ billingRunId: id }),
        onSkapaFaktura: (id) => matter.paymentMethod === "RATTSHJALP" ? setSettle({ billingRunId: id }) : setVerdictRunId(id),
        onVoid: (id) => voidKr.mutate({ billingRunId: id }),
      }} />
      <MutationErrorLine error={voidKr.error} />
      <BeslutDialogFor rows={rows} runId={beslutRunId} onClose={() => setBeslutRunId(null)} onDone={refetch} />
      <RattshjalpRateSchedule matter={matter} rows={rows} />
      <RunsList matterId={matterId} rows={rows} standalone={standalone} loading={runs.isLoading} />
      <BillingDialogs matterId={matterId} matter={matter} rows={rows}
        dialog={dialog} setDialog={setDialog}
        verdictRunId={verdictRunId} setVerdictRunId={setVerdictRunId}
        onRefetch={refetch} />
      <KostnadsrakningEntry
        matterId={matterId} matter={matter}
        open={showKr}
        onClose={() => setShowKr(false)}
        onRecorded={refetch}
      />
      {settle && matter.paymentMethod && (
        <SettlementDialog matterId={matterId} paymentMethod={matter.paymentMethod} billingRunId={settle.billingRunId}
          onClose={() => { setSettle(null); refetch(); }} />
      )}
    </div>
  );
}

/** Rättshjälp (#383/#839): klientens rådgivningstimme (ärendets första timme)
 *  debiteras ALLTID klienten → skapas automatiskt som en separat klientfaktura
 *  när den saknas. Renderar inget utom ett fel (#1221). */
function RadgivningBanner({ matterId, matter, onRecorded }: { matterId: MatterId; matter: MatterContext; onRecorded: () => void }) {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const utils = useBillingQueryUtils();
  const register = useMutation(t.document.register.mutationOptions());
  const meta = useBillingMeta(matter);
  const fired = useRef(false);
  const isRattshjalp = matter.paymentMethod === "RATTSHJALP";
  const registered = !!matter.radgivningBetaldAt;
  const create = useMutation(t.invoice.createRadgivning.mutationOptions({
    onSuccess: async (res) => {
      // Stäng luckan (#845): ingen faktura utan dokument — generera fakturan direkt
      // (samma delade mall som övriga klientfakturor, #937) så den syns + går att öppna.
      try {
        const invoice = (res as { invoice: FakturaDocInvoice }).invoice;
        const spec = await queryClient.query(t.billingRun.invoiceSpecification.queryOptions({ matterId, invoiceId: invoice.id }));
        await generateFakturaFromTemplate({
          invoice, matterId, recipient: meta.clientName ?? BILLING_RUN_RECIPIENT_LABELS.KLIENT,
          meta, register, utils, spec,
        });
      } catch (e) { console.warn("[rådgivning] fakturadokument misslyckades:", e); }
      onRecorded();
    },
  }));
  useEffect(() => {
    // Auto-skapa en gång när den saknas (#839): rådgivningstimmen är obligatorisk
    // i rättshjälp, så användaren ska inte behöva trycka på en knapp. Alltid
    // F-skatt-normen (alla advokater har F-skatt) → ingen hasFTax skickas.
    if (!isRattshjalp || registered || fired.current || create.isPending) return;
    fired.current = true;
    create.mutate({ matterId });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRattshjalp, registered, matterId]);
  // Informationen ("fakturerad") står nu i ärendets Anteckningar (#1221) och
  // fakturan i listan nedan (#853). Bara ett misslyckande kräver något av juristen.
  if (!create.error) return null;
  return (
    <p role="alert" className="mx-2 mb-2 text-xs text-red-700">
      Rådgivningsfakturan kunde inte skapas: {create.error.message}
    </p>
  );
}

/**
 * Försäkrings-prutnings-banner (#905/#952, rättsskydd flöde B): efter slutregleringen
 * mot försäkringen kan bolaget PRUTA på arvodet. Byrån registrerar det prutade beloppet
 * → beloppet OMFÖRDELAS mellan klientens två fakturor (försäkringsfakturan ned,
 * klientfakturan upp). Ingen kreditfaktura till bolaget: fakturan är ställd till
 * klienten, så det gick aldrig ut någon faktura *till* bolaget att kreditera.
 *
 * Visas bara när det finns en FORSAKRING-slutfaktura och ingen prutning redan
 * registrerats (`prutningOre` på betalar-körningen).
 */
function InsurerPruningBanner({ matterId, matter, rows, onRecorded }: { matterId: MatterId; matter: MatterContext; rows: BillingRunRow[]; onRecorded: () => void }) {
  const [krStr, setKrStr] = useState("");
  const record = useMutation(useTRPC().billingRun.recordInsurerPruning.mutationOptions({ onSuccess: onRecorded }));
  if (!insurerPruningPending(matter.paymentMethod, rows)) return null;
  const netOre = Math.round(Number.parseFloat(krStr.replace(",", ".")) * 100);
  const valid = Number.isFinite(netOre) && netOre > 0;
  return (
    <div className="mx-2 mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <div className="mb-1.5">Har försäkringsbolaget <strong>prutat</strong> på fakturan? Registrera det prutade arvodet (exkl moms) — beloppet flyttas från försäkringsfakturan till klientens faktura. Totalen är oförändrad och ingen kreditfaktura skickas till bolaget (fakturan är ställd till klienten).</div>
      <div className="flex items-center gap-2">
        <input type="number" min={0} step={100} value={krStr} placeholder="Prutat belopp (kr, exkl moms)"
          onChange={(e) => setKrStr(e.target.value)}
          className="border border-amber-300 rounded px-2 py-1 w-56 focus:outline-none focus:ring-1 focus:ring-amber-500" />
        <button type="button" disabled={!valid || record.isPending}
          onClick={() => record.mutate({ matterId, prunedNetOre: netOre })}
          className="rounded bg-amber-600 text-white px-2 py-1 font-medium disabled:opacity-50">
          {record.isPending ? "Registrerar…" : "Registrera prutning"}
        </button>
        {record.error && <span className="text-red-600">{record.error.message}</span>}
      </div>
    </div>
  );
}

/** Rättshjälpsavgiften ÖVER TID (#878): satsen varierar (arbetslös/anställd) och
 *  ställs ut per aconto vid den då gällande satsen. Härleds ur ACCONTO-körningarna
 *  (sats + fakturadatum) — varje sats gäller från sitt datum till nästa acontos;
 *  matterns clientShareBips = myndighetens slutliga helhetsbeslut för hela ärendet. */
function RattshjalpRateSchedule({ matter, rows }: { matter: MatterContext; rows: BillingRunRow[] }) {
  if (matter.paymentMethod !== "RATTSHJALP") return null;
  const accontos = rows
    .filter((r) => r.type === "ACCONTO" && r.clientShareBips != null)
    .map((r) => ({ bips: r.clientShareBips as number, date: runDateOf(r) }))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (accontos.length === 0) return null;
  return (
    <div className="px-2 py-3 border-t border-gray-100">
      <h3 className="text-sm font-semibold text-gray-900 mb-2">Rättshjälpsavgift över tid</h3>
      <table className="min-w-full text-sm">
        <thead className="text-xs text-gray-500"><tr><th className="text-left py-1">Från</th><th className="text-left">Till</th><th className="text-right">Avgift</th></tr></thead>
        <tbody className="divide-y divide-gray-100">
          {accontos.map((a, i) => (
            <tr key={i} className="align-top">
              <td className="py-1.5 whitespace-nowrap text-gray-600">{svDate(a.date)}</td>
              <td className="whitespace-nowrap text-gray-600">{i + 1 < accontos.length ? svDate(accontos[i + 1]!.date) : "pågående"}</td>
              <td className="text-right font-mono">{a.bips / 100} %</td>
            </tr>
          ))}
          {matter.clientShareBips != null && (
            <tr className="border-t border-gray-300">
              <td className="py-1.5 font-medium text-gray-900" colSpan={2}>Slutligt myndighetsbeslut (hela ärendet)</td>
              <td className="text-right font-mono font-semibold">{matter.clientShareBips / 100} %</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

