"use client";

/**
 * `KostnadsrakningModal` — stress-läget i rättssalen.
 *
 * Designprinciper:
 *   - **Ett enda flöde**: bekräfta start → "STOPPA NU" → "Generera".
 *   - **Stora knappar** för touch (iPad/iPhone/Android tablets).
 *   - **Live-preview** av totalbeloppet.
 *   - **Browser-print** istället för bundlad PDF-generator — fungerar
 *     identiskt på Mac, PC, iPad och Android utan extra deps.
 *   - **Auto-save** av HUF-starttid via debounced matter.update.
 *   - **Byråns mall** (#2315): PDF:en ritas i dokumentmotorn med byråns
 *     kostnadsräkningsmall (Dokumentmallar) och annars standardmallen. Går
 *     byråns mall inte att rita används standardmallen och dialogen säger det.
 *   - **Regelmotor-hook**: `kostnadsrakning.record`-mutation emittar
 *     `kostnadsrakning.generated`-event så byrå-regler kan trigga.
 */

import { useMutation } from "@tanstack/react-query";
import { Clock, FileText, X, AlertTriangle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import { persistGeneratedDoc } from "@/lib/client/demo/persist-generated-doc";
import { useHelper } from "@/lib/client/helper/use-helper";
import { renderAgencyKostnadsrakningPdf } from "@/lib/client/kostnadsrakning/render-pdf";
import { useTRPC } from "@/lib/client/trpc";
import type { TaxaLevel } from "@/lib/shared/billing/brottmalstaxa";
import { buildKostnadsrakningContext, hasHearingEntry, withDocumentFields, type KrDocumentFields } from "@/lib/shared/billing/kostnadsrakning";
import { formatDecimalHoursWithUnit, formatKr } from "@/lib/shared/kr-format";
import { omitUndefined } from "@/lib/shared/omit-undefined";
import { primitiveText } from "@/lib/shared/primitive-text";
import type { BillingRunId, MatterId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import {
  AvslutChoice, ErsattningSection, ForhorSection, forhorOf, forordnandeInputOf, krRunClaimOf, type KrRunClaim, useErsattning,
} from "./_ersattning-section";
import { defaultStart, effectiveHearing, toDatetimeLocalValue } from "./_hearing-time";
import { HelperStatusNote, ModalFooter, StatusMessages, type KrDone } from "./_kostnadsrakning-modal-footer";
import { maybeComposeMail, recordDocument } from "./_kostnadsrakning-record";
import { KrDateField, useKrDate, type KrDateInput } from "./_kr-date-field";
import { KrRecipientFields, useKrRecipient, type KrCourtChoice } from "./_kr-recipient-fields";
import { UnbilledPosts, type SelectedPostIds } from "./_post-selection";
import { useMatterKrPosts } from "./_use-kr-posts";

/** Dokumentfälten (#1218) — målnummer, titel och byråns sidfot — ärvs från KrDocumentFields. */
interface Props extends KrDocumentFields {
  matterId: MatterId;
  matterNumber: string;
  matterTitle: string;
  clientName: string;
  courtName?: string | undefined;
  defenderName: string;
  defenderEmail?: string | undefined;
  organizationName?: string | undefined;
  organizationOrgNumber?: string | undefined;
  organizationAddress?: string | undefined;
  expenses: ReadonlyArray<{
    id: string; date: string | Date; description: string;
    amount: number; vatRate?: number; vatIncluded?: boolean; billable?: boolean;
  }>;
  initialLevel?: TaxaLevel | undefined;
  initialHufStart?: string | Date | null | undefined;
  initialIsTaxe?: boolean | undefined;
  /** Rättshjälp (#383): klienten har betalat rådgivningstimmen separat →
   *  text-rad på kostnadsräkningen. */
  radgivningPaid?: boolean | undefined;
  /** Offentligt uppdrag (#1858): då kan förordnandetaxan väljas. */
  isOffentligtUppdrag?: boolean | undefined;
  onClose: () => void;
  /** Skickar in kostnadsräkningen (skapar körningen) och ger dess id. Anropas
   *  EN gång när PDF:en faktiskt renderats — inte när modalen stängs (Avbryt/
   *  Escape/X skapade förut en inskickad KR, #1121). Id:t länkar dokumentet till
   *  körningen så att "Ångra kostnadsräkning" kan ta bort det (#1230). Dialogens
   *  huvudförhandling, nivå och taxeval följer med: servern yrkar samma taxa som
   *  dokumentet (#1024). Urvalet ur postlistan (#1889), domstolen (#1891) och en
   *  kommande dag som kostnadsräkningens datum (#2374) följer också med. */
  createRun: (claim: KrRunClaim, posts: SelectedPostIds, court: KrCourtChoice, date: KrDateInput) => Promise<BillingRunId>;
}

/** Ärendet, försvararen, byrån och den valda domstolen (#1891) till räkningens underlag. */
function krPartiesOf(props: Props, courtName: string | undefined) {
  return {
    matter: { matterNumber: props.matterNumber, title: props.matterTitle, clientName: props.clientName, ...omitUndefined({ radgivningPaid: props.radgivningPaid }) },
    defender: {
      name: props.defenderName,
      ...omitUndefined({ email: props.defenderEmail }),
    },
    organization: omitUndefined({
      name: props.organizationName,
      orgNumber: props.organizationOrgNumber,
      address: props.organizationAddress,
    }),
    ...omitUndefined({ courtName }),
  };
}

type KostnContext = ReturnType<typeof buildKostnadsrakningContext>;

/** All state, auto-save, ctx-beräkning och generate-flödet för modalen. */
function useKostnadsrakningModal(props: Props) {
  const [hufStart, setHufStart] = useState<string>(() => defaultStart(props.initialHufStart));
  const [hufEnd, setHufEnd] = useState<string>(() => toDatetimeLocalValue(new Date()));
  // Yrkandedatumet (#980): när räkningen framställs — det är det som avgör vilket
  // års normer arbetet värderas på, inte när förhandlingen slutade. Låst när
  // modalen öppnas så att beloppen inte kryper medan man skriver, och skilt från
  // `hufEnd` som är ett riktigt klockslag i rättssalen. En kommande dag kan väljas (#2374).
  const date = useKrDate();
  const { yrkandeDate } = date;
  const [level, setLevel] = useState<TaxaLevel>(props.initialLevel ?? 1);
  // F-skatt antas alltid — alla advokater har F-skatt. Tidigare radio borttagen.
  const hasFTax = true;
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<KrDone | null>(null);
  const helper = useHelper();
  const recipient = useKrRecipient(props.courtName, props.courtCaseNumber);

  const trpc = useTRPC();
  const matterUpdate = useMutation(trpc.matter.update.mutationOptions());
  const utils = useBillingQueryUtils();
  const recordKostn = useMutation(trpc.kostnadsrakning.record.mutationOptions());
  // De valda posterna (#1889) ingår i kostnadsräkningen: i arvodet utanför taxa, annars bara
  // som specifikation (taxan styr beloppet). Dokumentet och servern får exakt samma poster.
  const posts = useMatterKrPosts(props.matterId, props.expenses);
  // Förhandlingsklockan bara när en vald post är "Deltagit i förhandling".
  // Annars: bara de valda posterna, utan klocka och taxa.
  const hearing = hasHearingEntry(posts.entries);
  const choice = useErsattning({ initialIsTaxe: props.initialIsTaxe, isOffentligtUppdrag: props.isOffentligtUppdrag ?? false, hearing });
  const { ersattning, avslut } = choice;
  const claim = effectiveHearing(hearing, hufStart, hufEnd, ersattning === "taxa");
  const showHuf = hearing && ersattning !== "forordnande";
  const runClaim = krRunClaimOf({ ersattning, avslut, hufStart, hufEnd: claim.hufEnd, taxaLevel: level, hasFTax });

  // Auto-spara HUF-start (debounced 600 ms)
  useEffect(() => {
    const t = setTimeout(() => {
      matterUpdate.mutate({ id: props.matterId, taxaHufStart: new Date(hufStart).toISOString() });
    }, 600);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hufStart]);

  const ctx = useMemo(() => buildKostnadsrakningContext(withDocumentFields({
    ...krPartiesOf(props, recipient.courtName),
    hufStart: new Date(hufStart),
    hufEnd: new Date(claim.hufEnd),
    yrkandeDate,
    taxaLevel: level,
    hasFTax,
    isTaxeArende: ersattning !== "lopande",
    // Förordnandemålet (#1858): förhören ur posterna i stället för klockan.
    ...forordnandeInputOf(ersattning, posts.entries, avslut),
    expenses: posts.expenses,
    // Låsta (redan fakturerade/redovisade) poster utelämnas av byggaren (#1205).
    timeEntries: posts.entries,
  }, { ...props, courtCaseNumber: recipient.courtCaseNumber })), [hufStart, claim.hufEnd, yrkandeDate, level, ersattning, avslut, hasFTax, props, posts.entries, posts.expenses, recipient.courtName, recipient.courtCaseNumber]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [props]);

  const stoppaNu = () => setHufEnd(toDatetimeLocalValue(new Date()));

  const generate = async () => {
    if (!runClaim) return;
    setError(null);
    setGenerating(true);
    try {
      const fileName = `Kostnadsräkning ${props.matterNumber} ${primitiveText(ctx.templateContext.today)}.pdf`; // räkningens svenska datum (#980, #1677)
      // uuid — servern lagrar bara uuid-nycklade rader (dataförlusten 2026-09-23).
      const docId = uuidv7();
      // Riktig PDF direkt (dokumentmotorn, client-side) med byråns mall (#2315),
      // daterad med yrkandet — öppnas inline i webbläsaren, ingen utskrift behövs.
      const agency = await utils.documentTemplate.forEngineKey.fetch({ key: "KOSTNADSRAKNING" });
      const { bytes, fallback } = await renderAgencyKostnadsrakningPdf({ result: ctx }, yrkandeDate, agency);
      const storagePath = `documents/content/${docId}.pdf`;
      const billingRunId = await props.createRun(runClaim, posts.selection.ids, recipient.court, date.input);
      // Innehåll: in-memory blob-cache (öppna nu) + FSA (self-hosted) + demo-slab
      // (överlever reload). Metadata-raden skapas separat av recordDocument.
      await persistGeneratedDoc({ id: docId, storagePath, fileName, mimeType: "application/pdf", bytes });
      await recordDocument({
        recordKostn, utils, docId, matterId: props.matterId, billingRunId, fileName, storagePath,
        bytes, totalInclVat: ctx.totalInclVat,
        huvudforhandlingMinutes: ctx.huvudforhandlingMinutes,
      });
      const mailOpened = await maybeComposeMail({
        helperAvailable: Boolean(helper.version),
        fileName, bytes,
        matterNumber: props.matterNumber, matterTitle: props.matterTitle,
        clientName: props.clientName,
        huvudforhandlingFormatted: showHuf ? primitiveText(ctx.templateContext.huvudforhandlingFormatted) : "Ingen förhandling",
        totalInclFormatted: primitiveText(ctx.templateContext.totalInclFormatted),
      });
      setDone({ filename: fileName, mailOpened, fallback });
      // Reserven (#2315) ska läsas: dialogen stängs då inte av sig själv.
      if (!fallback) setTimeout(() => props.onClose(), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

  return {
    hufStart, setHufStart, hufEnd, setHufEnd, level, setLevel,
    generating, error, done, helper, ctx, stoppaNu, generate,
    hearing, showHuf, entriesLoading: posts.loading, selection: posts.selection,
    ...choice, entries: posts.entries, recipient, date,
    // Utan förhandling är 0 min rätt — bara med förhandling krävs en tid. Datumet måste vara giltigt (#2374).
    blocked: posts.loading || runClaim === null || !date.valid || (showHuf && ctx.huvudforhandlingMinutes <= 0),
  };
}

export function KostnadsrakningModal(props: Props) {
  const k = useKostnadsrakningModal(props);
  const { ctx } = k;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex md:items-center md:justify-center md:p-4">
      <div className="bg-white w-full md:max-w-2xl md:rounded-xl flex flex-col h-full md:h-auto md:max-h-[95vh] overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-4 sm:px-6 py-3 sm:py-4 sticky top-0 bg-white">
          <h2 className="text-base sm:text-xl font-bold text-gray-900 flex items-center gap-2">
            <FileText size={20} className="text-indigo-600" />
            <span className="truncate">Kostnadsräkning · {props.matterNumber}</span>
          </h2>
          <button onClick={props.onClose} aria-label="Stäng"
            className="p-2 hover:bg-gray-100 rounded touch-manipulation">
            <X size={22} />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
          <KrRecipientFields recipient={k.recipient} />
          <KrDateField date={k.date} />
          <BasisSections k={k} />
          <UnbilledPosts selection={k.selection} loading={k.entriesLoading} />
          <TimeSpecSection ctx={ctx} isTaxe={k.ersattning !== "lopande"} />
          <PreviewSection ctx={ctx} />
          <HelperStatusNote helper={k.helper} />
          <StatusMessages error={k.error} done={k.done} />
        </div>

        <ModalFooter
          done={k.done !== null}
          generating={k.generating}
          blocked={k.blocked}
          helperVersion={k.helper.version}
          onClose={props.onClose}
          onGenerate={() => void k.generate()}
        />
      </div>
    </div>
  );
}

/**
 * Grunden: förordnandetaxan med avslut och förhör, förhandlingsklockan med
 * ersättningstypen, eller (utan förhandling) förklaringen — i ett offentligt
 * uppdrag med valet av ersättningstyp ovanför.
 */
function BasisSections({ k }: { k: ReturnType<typeof useKostnadsrakningModal> }) {
  const choice = <ErsattningSection options={k.options} ersattning={k.ersattning} onChange={k.onErsattning} level={k.level} setLevel={k.setLevel} />;
  if (k.ersattning === "forordnande") {
    return <>{choice}<AvslutChoice avslut={k.avslut} onChange={k.setAvslut} /><ForhorSection forhor={forhorOf(k.entries)} notes={k.ctx.document.notes} /></>;
  }
  if (k.hearing) {
    return (
      <>
        <HufSection
          hufStart={k.hufStart} setHufStart={k.setHufStart}
          hufEnd={k.hufEnd} setHufEnd={k.setHufEnd}
          onStoppaNu={k.stoppaNu}
          hufFormatted={k.ctx.templateContext.huvudforhandlingFormatted as string}
          hufMin={k.ctx.huvudforhandlingMinutes}
        />
        {choice}
      </>
    );
  }
  return <>{k.options.length > 1 && choice}<NoHearingNote loading={k.entriesLoading} /></>;
}

/** Ärendet har ingen förhandlingspost: förklara varför klockan saknas. */
function NoHearingNote({ loading }: { loading: boolean }) {
  if (loading) return <p className="text-sm text-gray-500">Läser in ärendets poster…</p>;
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700" role="note">
      <p className="font-semibold">Ingen förhandling</p>
      <p className="mt-1 text-gray-600">
        Ärendet har ingen post &quot;Deltagit i förhandling&quot;, så kostnadsräkningen tar bara med ärendets
        registrerade tid och utlägg, ersatt enligt timkostnadsnormen. Hade ärendet en förhandling: registrera
        en tidspost med kategorin &quot;Deltagit i förhandling&quot;, så visas förhandlingsklockan här.
      </p>
    </div>
  );
}

/** Huvudförhandling: start/slut + "STOPPA NU" + live längd. */
function HufSection({ hufStart, setHufStart, hufEnd, setHufEnd, onStoppaNu, hufFormatted, hufMin }: {
  hufStart: string; setHufStart: (v: string) => void;
  hufEnd: string; setHufEnd: (v: string) => void;
  onStoppaNu: () => void; hufFormatted: string; hufMin: number;
}) {
  return (
    <section>
      <h3 className="text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
        <Clock size={14} /> Huvudförhandling
      </h3>
      <div className="space-y-3">
        <label className="block">
          <span className="text-xs text-gray-600 mb-1 block">Start</span>
          <input
            type="datetime-local" value={hufStart}
            onChange={(e) => setHufStart(e.target.value)}
            className="w-full rounded border border-gray-300 px-3 py-2.5 text-base font-mono"
          />
          <span className="text-[10px] text-gray-400 mt-0.5 block">Sparas automatiskt</span>
        </label>

        <button
          type="button"
          onClick={onStoppaNu}
          className="w-full py-5 bg-red-600 text-white text-xl font-bold rounded-lg shadow-lg hover:bg-red-700 active:scale-[0.98] transition-transform touch-manipulation"
          title="Sätt sluttid = nu"
        >
          ⏱  STOPPA NU
        </button>

        <label className="block">
          <span className="text-xs text-gray-600 mb-1 block">Slut</span>
          <input
            type="datetime-local" value={hufEnd}
            onChange={(e) => setHufEnd(e.target.value)}
            className="w-full rounded border border-gray-300 px-3 py-2.5 text-base font-mono"
          />
        </label>

        <p className="text-center text-2xl sm:text-3xl font-bold text-indigo-700">
          {hufFormatted}
          <span className="text-xs text-gray-500 font-normal ml-2">({hufMin} min)</span>
        </p>
      </div>
    </section>
  );
}

/** Tidsspecifikation — bara när det finns billable rader. */
function TimeSpecSection({ ctx, isTaxe }: { ctx: KostnContext; isTaxe: boolean }) {
  if (ctx.timeLines.length === 0) return null;
  return (
    <section>
      <h3 className="text-sm font-semibold text-gray-700 mb-2">Tidsspecifikation</h3>
      <div className="text-xs text-gray-600 mb-2">
        {ctx.timeLines.length} billable {ctx.timeLines.length === 1 ? "rad" : "rader"} — tot{" "}
        <span className="font-mono">{formatDecimalHoursWithUnit(ctx.billableArbetsMinutes)}</span>{" + HUF "}
        <span className="font-mono">{formatDecimalHoursWithUnit(ctx.huvudforhandlingMinutes)}</span>{" = "}
        <span className="font-mono font-semibold">{formatDecimalHoursWithUnit(ctx.totalArbetsMinutes)}</span>
        {!isTaxe && " (grunden för icke-taxa-beräkningen)"}
      </div>
    </section>
  );
}

/** Belopps-förhandsvisning (arvode + utlägg + total). */
function PreviewSection({ ctx }: { ctx: KostnContext }) {
  return (
    <section className="bg-gray-50 border border-gray-200 rounded p-4">
      <h3 className="text-sm font-semibold text-gray-700 mb-2">Förhandsvisning</h3>
      {ctx.taxa.kind === "exceeds-max" && (
        <div className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded p-2 mb-2">
          <AlertTriangle size={12} className="inline mr-1" />
          Tid &gt; 3 tim 45 min. Ersättning räknas enligt timkostnadsnorm × faktisk tid.
        </div>
      )}
      <dl className="grid grid-cols-2 gap-y-1 text-sm">
        <dt className="text-gray-600">Arvode inkl moms</dt>
        <dd className="font-mono text-right">{formatKr(ctx.arvodeInclVat)}</dd>
        <dt className="text-gray-600">Utlägg inkl moms ({ctx.expenseLines.length} st)</dt>
        <dd className="font-mono text-right">{formatKr(ctx.expenseSummary.inclVat)}</dd>
        <dt className="text-gray-900 font-bold pt-1 border-t border-gray-200">Total</dt>
        <dd className="font-mono text-right font-bold text-gray-900 pt-1 border-t border-gray-200">{formatKr(ctx.totalInclVat)}</dd>
      </dl>
    </section>
  );
}
