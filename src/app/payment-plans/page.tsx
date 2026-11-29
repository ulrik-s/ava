"use client";

/**
 * `/payment-plans` — listning av alla avbetalningsplaner i organisationen.
 * Status-flikar + sortbar/justerbar kolumnvy via DataTable.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Wallet, Search, BellRing } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OverdueMark } from "@/components/billing/overdue-mark";
import { ListPage } from "@/components/layout/list-page";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { shellPath } from "@/lib/client/demo/entity-href";
import { labelForPaymentPlanStatus } from "@/lib/client/labels";
import { useTRPC } from "@/lib/client/trpc";
import { computeInvoiceLedger } from "@/lib/shared/billing/write-off-calc";
import { paymentPlanOverdue } from "@/lib/shared/payment-plan-overdue";
import type { PaymentPlanStatus } from "@/lib/shared/schemas/enums";

/** Filterknapparna: vilka planer som visas (plural). */
const STATUS_LABEL: Record<PaymentPlanStatus, string> = {
  ACTIVE: "Aktiva",
  COMPLETED: "Slutförda",
  CANCELLED: "Avbrutna",
};
/** Filterknapparnas alternativ, i samma ordning som {@link STATUS_LABEL}. */
const STATUS_OPTIONS = [
  { value: "ACTIVE", label: STATUS_LABEL.ACTIVE },
  { value: "COMPLETED", label: STATUS_LABEL.COMPLETED },
  { value: "CANCELLED", label: STATUS_LABEL.CANCELLED },
] as const satisfies readonly SegmentedOption<PaymentPlanStatus>[];
const STATUS_PILL: Record<PaymentPlanStatus, string> = {
  ACTIVE: "bg-green-100 text-green-800",
  COMPLETED: "bg-gray-200 text-gray-700",
  CANCELLED: "bg-red-100 text-red-800",
};

interface PlanRow {
  id: string;
  status: PaymentPlanStatus;
  monthlyAmount: number;
  dayOfMonth: number;
  startDate: Date | string;
  invoice?: {
    amount?: number;
    payments?: Array<{ amount: number }>;
    writeOffs?: Array<{ amount: number }>;
    matter?: {
      matterNumber?: string;
      title?: string;
      contacts?: Array<{ contact?: { id: string; name: string } }>;
    };
  };
}

function paidOf(p: PlanRow): number {
  return (p.invoice?.payments ?? []).reduce((s, x) => s + x.amount, 0);
}

function totalOf(p: PlanRow): number {
  return p.invoice?.amount ?? 0;
}

/** Utestående via ledgern (ADR 0007): total − inbetalt − avskrivet. */
function outstandingOf(p: PlanRow): number {
  const writtenOff = (p.invoice?.writeOffs ?? []).reduce((s, w) => s + w.amount, 0);
  return computeInvoiceLedger(totalOf(p), paidOf(p), 0, writtenOff).outstanding;
}

/** Resultatet av en `scanDueReminders`-körning (#71). */
export interface ScanResult {
  scanned: number;
  planned: number;
  due: number;
  overdue: number;
}

/** Mänsklig sammanfattning av en påminnelse-skanning. Ren → unit-testbar. */
export function formatScanResult(r: ScanResult): string {
  if (r.planned === 0) return `Inga nya påminnelser (skannade ${r.scanned} aktiva planer).`;
  return `${r.planned} påminnelser registrerade — ${r.due} förfaller, ${r.overdue} försenade (av ${r.scanned} planer).`;
}

/** Planens statusmärke, och "Förfallen N dagar" när klienten ligger efter (#2136). */
function PlanStatus({ plan }: { plan: PlanRow }) {
  const overdue = paymentPlanOverdue(plan, new Date());
  return (
    <>
      <span className={`text-[10px] uppercase font-medium rounded px-1.5 py-0.5 ${STATUS_PILL[plan.status]}`}>
        {labelForPaymentPlanStatus(plan.status)}
      </span>
      {overdue && <OverdueMark days={overdue.overdueDays} />}
    </>
  );
}

const planColumns: Column<PlanRow>[] = [
  { key: "matterNumber", label: "Ärendenr", sortable: true,
    sortValue: (p) => p.invoice?.matter?.matterNumber ?? "",
    render: (p) => <span className="text-sm font-medium text-gray-900">{p.invoice?.matter?.matterNumber ?? "—"}</span> },
  { key: "title", label: "Titel", sortable: true,
    sortValue: (p) => p.invoice?.matter?.title ?? "",
    render: (p) => <span className="text-sm text-gray-700">{p.invoice?.matter?.title ?? "—"}</span> },
  { key: "klient", label: "Klient", sortable: true,
    sortValue: (p) => p.invoice?.matter?.contacts?.[0]?.contact?.name ?? "",
    render: (p) => <span className="text-sm text-gray-500">{p.invoice?.matter?.contacts?.[0]?.contact?.name ?? "—"}</span> },
  { key: "status", label: "Status", sortable: true, sortValue: (p) => labelForPaymentPlanStatus(p.status),
    render: (p) => <PlanStatus plan={p} />,
  },
  { key: "monthlyAmount", label: "Per månad", sortable: true, align: "right",
    sortValue: (p) => p.monthlyAmount,
    render: (p) => <Money ore={p.monthlyAmount} basis="gross" className="font-mono text-sm" /> },
  { key: "paid", label: "Inbetalt", sortable: true, align: "right",
    sortValue: (p) => paidOf(p),
    render: (p) => <Money ore={paidOf(p)} basis="gross" className="font-mono text-sm" /> },
  { key: "total", label: "Totalt", sortable: true, align: "right",
    sortValue: (p) => totalOf(p),
    render: (p) => <Money ore={totalOf(p)} basis="gross" className="font-mono text-sm" /> },
  { key: "outstanding", label: "Utestående", sortable: true, align: "right",
    sortValue: (p) => outstandingOf(p),
    render: (p) => <Money ore={outstandingOf(p)} basis="gross" className="font-mono text-sm" /> },
  { key: "pct", label: "Andel", sortable: true, align: "right",
    sortValue: (p) => totalOf(p) > 0 ? paidOf(p) / totalOf(p) : 0,
    render: (p) => {
      const total = totalOf(p);
      const pct = total > 0 ? Math.min(100, Math.round((paidOf(p) / total) * 100)) : 0;
      return <span className="text-sm text-gray-700">{pct}%</span>;
    },
  },
];

export default function PaymentPlansPage() {
  const router = useRouter();
  const t = useTRPC();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PaymentPlanStatus>("ACTIVE");
  const [search, setSearch] = useState("");
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const list = useQuery(t.paymentPlan.list.queryOptions({ status, search: search || undefined }));

  // #71: manuell väg att köra scanDueReminders (förfallo-/försenings-
  // påminnelser). Knappen registrerar bara påminnelserna i planens logg;
  // AVA skickar ingenting till klienten (#2135).
  const scan = useMutation(t.paymentPlan.scanDueReminders.mutationOptions({
    onSuccess: (r) => {
      setScanMsg(formatScanResult(r));
      void queryClient.invalidateQueries(t.paymentPlan.list.queryFilter());
    },
  }));

  return (
    <ListPage
      header={(
        <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <Wallet size={22} /> Avbetalningsplaner
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Alla planer i organisationen. Klicka för detaljer + påminnelse-historik.
        </p>
      </div>
        </>
      )}
    >

      <div className="flex items-center gap-3 mb-3">
        <button
          type="button"
          data-testid="send-reminders"
          onClick={() => scan.mutate({})}
          disabled={scan.isPending}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <BellRing size={14} />
          {scan.isPending ? "Registrerar…" : "Registrera påminnelser"}
        </button>
        {scanMsg && (
          <span data-testid="scan-result" className="text-sm text-gray-600">
            {scanMsg}
          </span>
        )}
        {scan.error && (
          <span className="text-sm text-red-600">Kunde inte registrera: {scan.error.message}</span>
        )}
      </div>

      <div className="flex items-center justify-between mb-3 gap-3">
        <SegmentedControl options={STATUS_OPTIONS} value={status} onChange={setStatus} ariaLabel="Status" />
        <div className="relative">
          <Search className="absolute left-2.5 top-2 text-gray-400" size={14} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Sök på klient eller ärendenr…"
            className="pl-7 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg w-72"
          />
        </div>
      </div>

      {list.isLoading ? (
        <p className="text-sm text-gray-500">Laddar…</p>
      ) : (
        <DataTable
          prefKey="list.payment-plans"
          columns={planColumns}
          data={(list.data?.items ?? []) as PlanRow[]}
          rowKey={(p) => p.id}
          emptyMessage={`Inga ${STATUS_LABEL[status].toLowerCase()} planer.`}
          onRowClick={(p) => router.push(shellPath("payment-plans", p.id))}
        />
      )}
    </ListPage>
  );
}
