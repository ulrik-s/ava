"use client";

/**
 * Filtren på felloggens sida: nivå och källa som val, och slaget när det är
 * valt (med en länk tillbaka till alla slag). Filtret bor i adressen, så att
 * en vy går att länka och ladda om.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ErrorLogFilter } from "@/lib/client/backend/error-log";
import { ERROR_LOG_SOURCES, ERROR_REPORT_LEVELS } from "@/lib/shared/observability/error-report";
import { ERROR_LEVEL_LABELS, errorKindLabel, errorLogHref } from "./error-log-kind";

const SELECT = "rounded border border-gray-300 px-2 py-1 text-sm";

export function ErrorLogFilters({ filter }: { filter: ErrorLogFilter }) {
  const router = useRouter();
  const set = (change: Partial<ErrorLogFilter>) => router.push(errorLogHref({ ...filter, ...change }));
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm" data-testid="error-log-filters">
      <label className="flex items-center gap-1">
        Nivå
        <select className={SELECT} value={filter.level ?? ""} onChange={(e) => set({ level: ERROR_REPORT_LEVELS.find((l) => l === e.target.value) })}>
          <option value="">Alla</option>
          {ERROR_REPORT_LEVELS.map((l) => <option key={l} value={l}>{ERROR_LEVEL_LABELS[l]}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">
        Källa
        <select className={SELECT} value={filter.source ?? ""} onChange={(e) => set({ source: ERROR_LOG_SOURCES.find((s) => s === e.target.value) })}>
          <option value="">Alla</option>
          {ERROR_LOG_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
      {filter.event && (
        <span>
          Slag: <span className="font-mono">{errorKindLabel({ event: filter.event, code: filter.code })}</span>{" "}
          <Link href={errorLogHref({ ...filter, event: undefined, code: undefined })} className="text-blue-700 underline">Alla slag</Link>
        </span>
      )}
    </div>
  );
}
