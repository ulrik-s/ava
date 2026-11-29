"use client";

/**
 * Kundfordrings-sammanställning (ADR 0007), livstid: brygga (waterfall) +
 * åldersanalys. Konsumerar `reports.arSummary` (WriteOff-baserad konstaterad
 * kundförlust). Fristående komponent så reports/page.tsx hålls hanterbar.
 */

import { useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SECTION_FILL_CLASS } from "@/components/ui/section-tone";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { useTRPC } from "@/lib/client/trpc";
import type { AppRouter } from "@/lib/server/routers/_app";
import { formatKr } from "@/lib/shared/kr-format";
import { asId, type MatterId, type UserId } from "@/lib/shared/schemas/ids";

function Row({ label, value, kind = "normal" }: { label: string; value: number; kind?: "normal" | "subtotal" | "result" | "sub" }) {
  const cls =
    kind === "result" ? "font-semibold text-gray-900 border-t-2 border-gray-300"
    : kind === "subtotal" ? "font-medium text-gray-800 border-t border-gray-200"
    : kind === "sub" ? "text-gray-500 text-sm"
    : "text-gray-700";
  return (
    <div className={`flex items-center justify-between py-1.5 ${cls}`}>
      <span className={kind === "sub" ? "pl-4" : ""}>{label}</span>
      <span className="tabular-nums">{formatKr(value)}</span>
    </div>
  );
}

type ArData = NonNullable<inferRouterOutputs<AppRouter>["reports"]["arSummary"]>;

export function ArSummarySection({ from, to, userId, lawyerName }: { from: string; to: string; userId?: UserId; lawyerName?: string }) {
  const t = useTRPC();
  const q = useQuery(t.reports.arSummary.queryOptions({ from, to, ...(userId ? { userId } : {}) }));
  const suffix = userId && lawyerName ? ` — andel för ${lawyerName}` : "";

  return (
    <section className={`${SECTION_FILL_CLASS} p-2`}>
      <h2 className="font-semibold text-gray-900 mb-1">Kundfordringar</h2>
      <p className="text-sm text-gray-500 mb-2">
        Fakturor utställda i perioden{suffix} — fakturerat, inbetalt och konstaterad kundförlust.
      </p>

      {q.isLoading && <p className="text-sm text-gray-500">Laddar…</p>}
      {q.data && <ArSummaryBody data={q.data} />}
    </section>
  );
}

function ArSummaryBody({ data }: { data: ArData }) {
  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Kundfordrings-brygga */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-2">Brygga</h3>
          <Row label="Fakturerat (brutto)" value={data.bridge.fakturerat} />
          <Row label="− Krediterat / nedsatt" value={-data.bridge.krediterat} />
          <Row label="= Justerat fakturerat" value={data.bridge.justerat} kind="subtotal" />
          <Row label="− Inbetalt" value={-data.bridge.inbetalt} />
          <Row label="− Konstaterad kundförlust" value={-data.bridge.konstateradKundforlust} />
          <Row label="= Utestående fordran" value={data.bridge.utestaende} kind="subtotal" />
          <Row label="varav ej förfallet" value={data.bridge.ejForfallet} kind="sub" />
          <Row label="varav förfallet" value={data.bridge.forfallet} kind="sub" />
          <Row label="Netto realiserat" value={data.bridge.nettoRealiserat} kind="result" />
        </div>

        {/* Åldersanalys */}
        <div>
          <h3 className="text-sm font-medium text-gray-600 mb-2">Åldersanalys (förfallna fakturor)</h3>
          {data.aging.every((b) => b.amount === 0) ? (
            <p className="text-sm text-gray-500">Inga förfallna fakturor.</p>
          ) : (
            data.aging.map((b) => (
              <div key={b.label} className="flex items-center justify-between py-1.5 text-gray-700">
                <span>{b.label}</span>
                <span className="tabular-nums">{formatKr(b.amount)}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {data.rows.length > 0 && (
        <ArInvoiceTable rows={data.rows.map((r) => ({ ...r, matterId: asId<"MatterId">(r.matterId) }))} />
      )}
    </>
  );
}

interface ArRow { id: string; invoiceNumber: string; invoiceDate: string; matterId: MatterId; matterNumber: string; title: string; fakturerat: number; inbetalt: number; avskrivet: number; utestaende: number }

const arDate = (r: ArRow): string => new Date(r.invoiceDate).toLocaleDateString("sv-SE");

/** Ärende-cellen — länk när ärendet finns kvar. */
function ArMatterCell({ r }: { r: ArRow }) {
  const matterLabel = `${r.matterNumber}${r.title ? ` — ${r.title}` : ""}`;
  return r.matterId
    ? <EntityLink route="matters" id={r.matterId} className="text-gray-700 hover:underline">{matterLabel}</EntityLink>
    : <span className="text-gray-700">{matterLabel}</span>;
}

const AR_COLUMNS: Column<ArRow>[] = [
  { key: "invoiceNumber", label: "Fakturanr", sortable: true, sortValue: (r) => r.invoiceNumber,
    render: (r) => (
      <EntityLink route="invoices" id={r.id} className="font-mono text-xs text-blue-600 hover:underline">
        {r.invoiceNumber || arDate(r)}
      </EntityLink>
    ) },
  { key: "invoiceDate", label: "Fakturadatum", sortable: true, sortValue: (r) => new Date(r.invoiceDate).getTime(),
    render: (r) => <span className="font-mono text-xs text-gray-500">{arDate(r)}</span> },
  { key: "matter", label: "Ärende", sortable: true, sortValue: (r) => r.matterNumber, wrap: true, render: (r) => <ArMatterCell r={r} /> },
  { key: "fakturerat", label: "Fakturerat", sortable: true, sortValue: (r) => r.fakturerat, align: "right",
    render: (r) => <span className="font-mono">{formatKr(r.fakturerat)}</span> },
  { key: "inbetalt", label: "Inbetalt", sortable: true, sortValue: (r) => r.inbetalt, align: "right",
    render: (r) => <span className="font-mono text-gray-600">{formatKr(r.inbetalt)}</span> },
  { key: "avskrivet", label: "Avskrivet", sortable: true, sortValue: (r) => r.avskrivet, align: "right",
    render: (r) => <span className="font-mono text-red-700">{r.avskrivet > 0 ? `−${formatKr(r.avskrivet)}` : "—"}</span> },
  { key: "utestaende", label: "Utestående", sortable: true, sortValue: (r) => r.utestaende, align: "right",
    render: (r) => <span className="font-mono font-medium">{formatKr(r.utestaende)}</span> },
];

function ArInvoiceTable({ rows }: { rows: readonly ArRow[] }) {
  return (
    <div className="mt-2">
      <h3 className="text-sm font-medium text-gray-600 mb-2">Per faktura</h3>
      <DataTable prefKey="list.report-ar-invoices" columns={AR_COLUMNS} data={[...rows]} rowKey={(r) => r.id} />
    </div>
  );
}
