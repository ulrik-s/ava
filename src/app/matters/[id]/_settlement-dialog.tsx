"use client";

/**
 * `SettlementDialog` (#801) — slutreglera ett rättsskydds-/rättshjälpsärende när
 * betalaren svarat:
 *   - Rättshjälp: domen anger beviljat belopp → byrån bär ev. prutning, klientens
 *     självrisk räknas på det beviljade.
 *   - Rättsskydd: försäkringsbrevet anger prutning → klienten tar mellanskillnaden.
 *
 * Arbetet värderas om på det då gällande timarvodet (server: coverageSplit).
 * Skapar klient- + betalar-faktura och bokar ev. byrå-förlust.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { useState } from "react";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Modal } from "@/components/ui/modal";
import { useBillingQueryUtils } from "@/lib/client/billing/use-billing-query-utils";
import { fakturaOrgMeta } from "@/lib/client/kostnadsrakning/faktura-org-meta";
import type { FakturaDocMeta } from "@/lib/client/kostnadsrakning/faktura-template";
import { generateFakturaFromTemplate, type FakturaDocUtils, type RegisterMut } from "@/lib/client/kostnadsrakning/generate-faktura-doc";
import { useTRPC } from "@/lib/client/trpc";
import { useVatDisplay } from "@/lib/client/vat/vat-display-context";
import type { AppRouter } from "@/lib/server/routers/_app";
import { arvodeInclVatOre } from "@/lib/shared/billing/invoice-calc";
import type { SettlementView } from "@/lib/shared/billing/settlement-view";
import { formatKr } from "@/lib/shared/kr-format";
import type { PaymentMethod } from "@/lib/shared/schemas/enums";
import type { BillingRunId, MatterId } from "@/lib/shared/schemas/ids";

interface SplitData {
  /** Klientens och betalarens del, netto och brutto — exakt som fakturorna (#1438). */
  clientOre: number;
  clientGrossOre: number;
  payerOre: number;
  payerGrossOre: number;
  firmLossOre: number;
  firmLossGrossOre: number;
  totalOre: number;
  /** Utlägg netto + brutto — separat eftersom utlägg har BLANDADE momssatser och
   *  bruttot inte kan räknas ur nettot med en platt 25 %-sats (#850). */
  expensesNetOre: number;
  expensesGrossOre: number;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="block text-xs text-gray-500 mb-1">{label}</label>{children}</div>;
}

/** Rad som visar EXAKT netto/brutto (ej platt sats) och följer den globala
 *  incl/excl-växlingen (#841/#850) — krävs då utlägg kan ha olika momssatser. */
function Row({ label, netOre, grossOre, dim }: { label: string; netOre: number; grossOre: number; dim?: boolean }) {
  const { mode, toggle } = useVatDisplay();
  const shown = mode === "incl" ? grossOre : netOre;
  return (
    <div className={`flex justify-between text-sm ${dim ? "text-amber-700" : "text-gray-700"}`}>
      <span>{label}</span>
      <button type="button" onClick={toggle} title={`Visar ${mode === "incl" ? "inkl." : "exkl."} moms — klicka för att växla`}
        className="font-mono underline decoration-dotted decoration-gray-300 underline-offset-2 hover:decoration-gray-500">
        {formatKr(shown)}
      </button>
    </div>
  );
}

/** Förhandsvisning av uppdelningen — följer den globala momsväxlingen (#841).
 *  Arvodesrader har enhetlig 25 % (arvodeInclVatOre); utläggen exakt brutto (#850). */
function SplitPreview({ data, payerLabel }: { data: SplitData; payerLabel: string }) {
  return (
    <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 space-y-1">
      <Row label="Upparbetat (aktuellt timarvode)" netOre={data.totalOre} grossOre={arvodeInclVatOre(data.totalOre)} />
      {data.expensesNetOre > 0 && <Row label="Utlägg" netOre={data.expensesNetOre} grossOre={data.expensesGrossOre} />}
      {/* Klienten får sin andel av totalen inkl moms, betalaren resten — arvode och utlägg (#1438). */}
      <Row label="Klientens del" netOre={data.clientOre} grossOre={data.clientGrossOre} />
      <Row label={payerLabel} netOre={data.payerOre} grossOre={data.payerGrossOre} />
      {data.firmLossOre > 0 && <Row label="Byrån bär (prutning)" netOre={data.firmLossOre} grossOre={data.firmLossGrossOre} dim />}
      <p className="text-[11px] text-gray-400 pt-1">Klicka på ett belopp för att växla inkl./exkl. moms.</p>
    </div>
  );
}

type SettleResult = inferRouterOutputs<AppRouter>["billingRun"]["settleCoverage"];
type MatterDetail = inferRouterOutputs<AppRouter>["matter"]["getById"];
type OrgSettings = inferRouterOutputs<AppRouter>["organization"]["getSettings"];

/** Generera faktura-dokument (template-motorn) för klient- + betalar-fakturan
 *  efter slutreglering (#852). Utbrutet så dialogen håller sig ≤8 i komplexitet. */
function settlementMeta(matter: MatterDetail | undefined, org: OrgSettings | undefined): FakturaDocMeta {
  // Byråns namn, org.nr, logga och sidfot (#1439/#2255) — samma mappning som övriga fakturaflöden.
  const clientName = clientContactOf(matter)?.name;
  return { matterNumber: matter?.matterNumber ?? "", matterTitle: matter?.title ?? "", ...(clientName ? { clientName } : {}), ...fakturaOrgMeta(org) };
}

function clientContactOf(matter: MatterDetail | undefined) {
  return matter?.contacts?.find((c) => c.role === "KLIENT")?.contact;
}

function clientNameOf(matter: MatterDetail | undefined): string {
  return clientContactOf(matter)?.name ?? "Klient";
}

/** Klientfakturans fönsteradress: klientens postadress, när den finns (#2255). */
function clientAddressMeta(matter: MatterDetail | undefined): Pick<FakturaDocMeta, "recipientAddress"> {
  const address = clientContactOf(matter)?.address;
  return address ? { recipientAddress: address } : {};
}

type FakturaViewArgs = Pick<Parameters<typeof generateFakturaFromTemplate>[0], "spec" | "breakdown">;

/** Persisterad slutregleringsvy (#876) → faktura-mallens argument. Servern äger nu
 *  raderna (buildClientView/buildPayerView) och sparar dem på fakturan → EN källa
 *  för både dokumentet och Slutfaktura-sidan. `timeLines` bärs av nedbrytningen
 *  (#880) → mallen bygger specifikationen med den kanoniska `buildInvoiceSpecification`,
 *  så sammanställningens summor härleds ur raderna i st.f. nollor (#1200);
 *  `rows` ger beloppstrappan (spec-summeringen undertrycks när breakdown finns). */
function viewToFakturaArgs(view: SettlementView | null | undefined): FakturaViewArgs {
  if (!view) return {};
  return { breakdown: { rows: view.rows, totalLabel: view.totalLabel, totalOre: view.totalOre, timeLines: view.timeLines } };
}

async function generateSettlementDocs(res: SettleResult, opts: {
  matterId: MatterId; matter: MatterDetail | undefined; org: OrgSettings | undefined;
  payerLabel: string; register: RegisterMut; utils: FakturaDocUtils;
}): Promise<void> {
  const { matterId, matter, org, payerLabel, register, utils } = opts;
  const meta = settlementMeta(matter, org);
  // Båda fakturorna renderas ur den PERSISTERADE vyn (#876) — exakt samma rader som
  // Slutfaktura-sidan visar, så dokument och detaljsida aldrig glider isär.
  await generateFakturaFromTemplate({ invoice: res.payerInvoice, matterId, recipient: payerLabel, meta, register, utils, ...viewToFakturaArgs(res.payerInvoice.settlementBreakdown) });
  await generateFakturaFromTemplate({
    invoice: res.clientInvoice, matterId, recipient: clientNameOf(matter), meta: { ...meta, ...clientAddressMeta(matter) },
    register, utils, ...viewToFakturaArgs(res.clientInvoice.settlementBreakdown),
  });
}

/** Härleder alla metod-beroende texter/argument (håller komponenten ≤8). Kostnadsräkningen
 *  (`billingRunId`, #2298) följer med i båda anropen, bara när den är vald. */
function settlementConfig(isRattshjalp: boolean, matterId: MatterId, ore: number | undefined, billingRunId: BillingRunId | undefined) {
  // Rättshjälp: slutfakturan går till DOMSTOL (#856), inte rättshjälpsmyndigheten.
  const payerRecipient = isRattshjalp ? ("DOMSTOL" as const) : ("FORSAKRING" as const);
  const run = billingRunId ? { billingRunId } : {};
  return {
    payerRecipient,
    fieldLabel: isRattshjalp ? "Dömt belopp (kr)" : "Försäkringens prutning (kr)",
    payerLabel: isRattshjalp ? "Domstolen betalar" : "Försäkringen betalar",
    help: isRattshjalp
      ? "Ange beloppet domen beviljade. Byrån bär eventuell prutning; klientens självrisk räknas på det beviljade beloppet."
      : "Ange försäkringsbolagets prutning ur beskedet. Klienten tar mellanskillnaden (självrisk + prutning).",
    splitArg: isRattshjalp ? { matterId, awardedOre: ore, ...run } : { matterId, insurerPrutningOre: ore, ...run },
    settleArg: isRattshjalp ? { matterId, payerRecipient, awardedOre: ore, ...run } : { matterId, payerRecipient, insurerPrutningOre: ore, ...run },
  };
}

interface SettlementDialogProps {
  matterId: MatterId; paymentMethod: PaymentMethod; onClose: () => void;
  /** Kostnadsräkningen som slutregleras (kortets körning); utelämnad = servern väljer. */
  billingRunId?: BillingRunId | undefined;
}

/** Serverns besked (förhandsvisning eller bokning) i dialogen. */
function ErrorLine({ error }: { error: { message: string } | null }) {
  return error ? <p className="text-sm text-red-700">{error.message}</p> : null;
}

export function SettlementDialog({ matterId, paymentMethod, onClose, billingRunId }: SettlementDialogProps) {
  const [kr, setKr] = useState<number | null>(null);
  const ore = kr != null ? Math.round(kr * 100) : undefined;
  const cfg = settlementConfig(paymentMethod === "RATTSHJALP", matterId, ore, billingRunId);
  const t = useTRPC();
  const queryClient = useQueryClient();
  const utils = useBillingQueryUtils();
  const split = useQuery(t.billingRun.coverageSplit.queryOptions(cfg.splitArg));
  const matterQ = useQuery(t.matter.getById.queryOptions({ id: matterId }));
  const orgQ = useQuery(t.organization.getSettings.queryOptions());
  const register = useMutation(t.document.register.mutationOptions());
  const settle = useMutation(t.billingRun.settleCoverage.mutationOptions({
    onSuccess: async (res) => {
      // Generera faktura-DOKUMENT (via template-motorn, #852) för båda fakturorna
      // → syns i fil-listan + länkas från faktura-objektet. Best-effort.
      try {
        await generateSettlementDocs(res, {
          matterId, matter: matterQ.data, org: orgQ.data, payerLabel: cfg.payerLabel, register, utils,
        });
      } catch (e) { console.warn("[settlement] fakturadokument misslyckades:", e); }
      void queryClient.invalidateQueries(t.billingRun.list.queryFilter({ matterId }));
      void queryClient.invalidateQueries(t.invoice.list.queryFilter());
      onClose();
    },
  }));
  return (
    <Modal open title="Slutreglera ärende" onClose={onClose} widthClass="max-w-md">
      <form onSubmit={(e) => { e.preventDefault(); settle.mutate(cfg.settleArg); }} className="space-y-3">
        <p className="text-sm text-gray-600">{cfg.help}</p>
        <Field label={cfg.fieldLabel}>
          <DecimalInput value={kr} onChange={setKr} placeholder="Skriv in belopp"
            className="w-full rounded border border-gray-300 px-3 py-1.5 text-sm" />
        </Field>
        {split.data && <SplitPreview data={split.data} payerLabel={cfg.payerLabel} />}
        <ErrorLine error={split.error} />
        <ErrorLine error={settle.error} />
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50">Avbryt</button>
          <button type="submit" disabled={settle.isPending}
            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
            {settle.isPending ? "Skapar…" : "Skapa fakturor"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
