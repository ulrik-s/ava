"use client";

/**
 * Felloggens tabell (#2344): de enskilda felen som filtret släpper igenom under
 * de senaste 30 dagarna, nyast först och sidindelade. Tid i svensk tid och det
 * maskerade meddelandet; slaget länkar till felen av samma slag.
 */

import Link from "next/link";
import { useState } from "react";
import { Pager } from "@/components/ui/pager";
import { ERROR_LOG_PAGE_SIZE, type ErrorLogFilter, type ErrorLogRow, useErrorLogList } from "@/lib/client/backend/error-log";
import { stockholmDay, stockholmTime } from "@/lib/shared/stockholm-time";
import { ERROR_LEVEL_LABELS, errorKindHref, errorKindLabel } from "./error-log-kind";

const when = (ts: Date): string => `${stockholmDay(ts)} ${stockholmTime(ts)}`;

function ErrorRow({ row }: { row: ErrorLogRow }) {
  return (
    <tr className="align-top border-t border-gray-100" data-testid="error-log-row">
      <td className="py-2 pr-3 whitespace-nowrap">{when(row.ts)}</td>
      <td className="py-2 pr-3"><Link href={errorKindHref(row)} className="underline hover:text-blue-700">{errorKindLabel(row)}</Link></td>
      <td className="py-2 pr-3">{ERROR_LEVEL_LABELS[row.level]}</td>
      <td className="py-2 pr-3">{row.source}</td>
      <td className="py-2 pr-3 text-gray-600">{row.location ?? "—"}</td>
      <td className="py-2 text-gray-700 break-words">{row.message ?? "—"}</td>
    </tr>
  );
}

/** Tabellen; tom (null) innan svaret kommit. */
export function ErrorLogSection({ filter, now }: { filter: ErrorLogFilter; now?: Date }) {
  const [openedAt] = useState(() => new Date());
  const [page, setPage] = useState(1);
  const list = useErrorLogList(filter, page, now ?? openedAt);
  if (!list.data) return null;
  if (list.data.items.length === 0) return <p className="text-sm text-gray-500">Inga fel med det här filtret de senaste 30 dagarna.</p>;
  const pages = Math.ceil(list.data.total / ERROR_LOG_PAGE_SIZE);
  return (
    <>
      <table className="w-full text-sm" data-testid="error-log">
        <thead className="text-left text-xs text-gray-500">
          <tr><th className="pb-1">Tid</th><th className="pb-1">Slag</th><th className="pb-1">Nivå</th><th className="pb-1">Källa</th><th className="pb-1">Plats</th><th className="pb-1">Meddelande</th></tr>
        </thead>
        <tbody>
          {list.data.items.map((row) => <ErrorRow key={row.id} row={row} />)}
        </tbody>
      </table>
      <Pager data={{ pages, total: list.data.total }} page={page} onPage={setPage} showTotal />
    </>
  );
}
