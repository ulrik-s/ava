"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, UserX, UserRound } from "lucide-react";
import Link from "next/link";
import { formatKrPerHour } from "@/components/billing/hourly-rates-fields";
import { ListPage } from "@/components/layout/list-page";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useCapabilities } from "@/lib/client/capabilities/use-capabilities";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { patchFirmaConfig } from "@/lib/client/firma/firma-config";
import { labelForUserRole } from "@/lib/client/labels";
import { useTRPC } from "@/lib/client/trpc";
import { formatKr } from "@/lib/shared/kr-format";
import { mileageRateOrePerMil } from "@/lib/shared/mileage-rate";
import type { UserRole } from "@/lib/shared/schemas/enums";
import type { HourlyRates } from "@/lib/shared/schemas/hourly-rates";

interface UserRow {
  id: string;
  name: string;
  title?: string | null;
  email: string;
  role: UserRole;
  /** Juristens egna timpriser (öre/h, #1206). */
  hourlyRates?: HourlyRates | undefined;
  mileageRate?: number | null;
}

/** Logga in som en annan användare ("Bli X"). Admin-only — använder samma
 *  patch som /login. Reloadar sidan så demo-bootstrap initierar
 *  trpcClient med nytt principal-id. */
export function becomeUser(u: Pick<UserRow, "id" | "name" | "email">): void {
  if (typeof window === "undefined") return;
  patchFirmaConfig({ principalId: u.id, authorName: u.name, authorEmail: u.email });
  const basePath = process.env.NEXT_PUBLIC_DEMO_BASE_PATH ?? "";
  window.location.replace(`${basePath}/`);
}

function BecomeButton({ user, onClick }: { user: UserRow; onClick: (u: UserRow) => void }) {
  return (
    <button
      type="button"
      onClick={() => onClick(user)}
      className="text-xs text-gray-400 hover:text-blue-600 inline-flex items-center gap-1"
      title={`Logga in som ${user.name}`}
    >
      <UserRound size={12} /> Bli denna
    </button>
  );
}

/** Juristens eget timarvode, eller att hen följer byråns. */
function userRateLabel(rates: HourlyRates | undefined): string {
  const own = rates?.ARBETE;
  return own != null ? formatKrPerHour(own) : "byråns";
}

function buildUserColumns(opts: {
  isAdmin: boolean;
  /** Byta principal i klienten — bara meningsfullt i demon; under OIDC är
   *  principalen serverns `X-Auth-Request-Email` (#1109). */
  canImpersonate: boolean;
  meId?: string | undefined;
  onDeactivate: (id: string, name: string) => void;
  onBecome: (u: UserRow) => void;
}): Column<UserRow>[] {
  const base: Column<UserRow>[] = [
    { key: "name", label: "Namn", sortable: true, sortValue: (u) => u.name,
      render: (u) => <EntityLink route="users" id={u.id} className="text-sm font-medium text-blue-600 hover:underline">{u.name}</EntityLink> },
    { key: "title", label: "Titel", sortable: true, sortValue: (u) => u.title ?? "",
      render: (u) => <span className="text-sm text-gray-500">{u.title || "—"}</span> },
    { key: "email", label: "E-post", sortable: true, sortValue: (u) => u.email,
      render: (u) => <span className="text-sm text-gray-500">{u.email}</span> },
    { key: "role", label: "Roll", sortable: true, sortValue: (u) => labelForUserRole(u.role),
      render: (u) => <span className="text-sm text-gray-500">{labelForUserRole(u.role)}</span> },
    { key: "hourlyRate", label: "Timarvode", sortable: true, align: "right",
      sortValue: (u) => u.hourlyRates?.ARBETE ?? -1,
      render: (u) => <span className="text-sm text-gray-500">{userRateLabel(u.hourlyRates)}</span> },
    { key: "mileageRate", label: "Milersättning", sortable: true, align: "right",
      sortValue: (u) => u.mileageRate ?? -1,
      render: (u) => <span className="text-sm text-gray-500">{u.mileageRate != null ? `${formatKr(mileageRateOrePerMil(u.mileageRate))}/mil` : "—"}</span> },
  ];
  if (!opts.isAdmin) return base;
  return [
    ...base,
    { key: "actions", label: "", sortable: false, align: "right", hideable: false,
      render: (u) => (
        u.id !== opts.meId ? (
          <span className="inline-flex items-center gap-3">
            {opts.canImpersonate && <BecomeButton user={u} onClick={opts.onBecome} />}
            <button
              type="button"
              onClick={() => opts.onDeactivate(u.id, u.name)}
              className="text-xs text-gray-400 hover:text-red-600 inline-flex items-center gap-1"
              title="Inaktivera"
            >
              <UserX size={12} /> Inaktivera
            </button>
          </span>
        ) : null
      ),
    },
  ];
}

function confirmDeactivate(id: string, name: string, run: (args: { id: string }) => void): void {
  if (confirm(`Inaktivera ${name}? Användaren kan inte längre logga in men historik bevaras.`)) {
    run({ id });
  }
}

function UsersHeader({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex items-center justify-between mb-6">
      <h1 className="text-2xl font-bold text-gray-900">Användare</h1>
      {isAdmin && (
        <Link
          href="/users/new"
          className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700"
        >
          + Ny användare
        </Link>
      )}
    </div>
  );
}

function UsersNotice({ isAdmin }: { isAdmin: boolean }) {
  if (isAdmin) return null;
  return (
    <div className="mb-4 bg-amber-50 border border-amber-200 rounded p-3 text-sm text-amber-900 flex items-center gap-2">
      <ShieldAlert size={16} /> Endast administratörer kan skapa eller inaktivera användare.
    </div>
  );
}

/** Ladd-/fel-rader under tabellen. Utbruten så dess tre `&&`-grenar inte
 *  räknas in i UsersPage-komponentens komplexitet (#199). */
function UsersStatus({ isLoading, listError, deactivateError }: {
  isLoading: boolean; listError?: string; deactivateError?: string;
}) {
  return (
    <>
      {isLoading && <p className="mt-4 text-sm text-gray-500">Laddar...</p>}
      {listError && <p className="mt-4 text-sm text-red-600">Fel: {listError}</p>}
      {deactivateError && <p className="mt-4 text-sm text-red-600">{deactivateError}</p>}
    </>
  );
}

export default function UsersPage() {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const me = useQuery(t.user.current.queryOptions());
  const users = useQuery(t.user.list.queryOptions());
  const deactivate = useMutation(t.user.deactivate.mutationOptions({
    onSuccess: () => queryClient.invalidateQueries(t.user.list.queryFilter()),
  }));

  const isAdmin = me.data?.role === "ADMIN";
  const { oidc } = useCapabilities();
  const columns = buildUserColumns({
    isAdmin,
    canImpersonate: !oidc,
    meId: me.data?.id,
    onDeactivate: (id, name) => confirmDeactivate(id, name, deactivate.mutate),
    onBecome: (u) => { if (confirm(`Logga in som ${u.name}?`)) becomeUser(u); },
  });

  return (
    <ListPage
      header={(
        <>
      <UsersHeader isAdmin={isAdmin} />
      <UsersNotice isAdmin={isAdmin} />
        </>
      )}
    >

      <DataTable
        prefKey="list.users"
        columns={columns}
        data={(users.data?.users ?? [])}
        rowKey={(u) => u.id}
        emptyMessage="Inga användare."
      />

      <UsersStatus
        isLoading={users.isLoading}
        {...(users.error ? { listError: users.error.message } : {})}
        {...(deactivate.error ? { deactivateError: deactivate.error.message } : {})}
      />
    </ListPage>
  );
}
