"use client";

/**
 * Rutan i Att åtgärda för admin (#2344, ADR 0043): gårdagens fel grupperade
 * per slag, med nattens AI-text överst när den finns. Varje rad leder till
 * detaljsidan `/error-log` för slaget. Förebild: `StaleDevicesNotice`.
 */

import Link from "next/link";
import { useErrorLogSummary } from "@/lib/client/backend/error-log";
import { ERROR_LEVEL_LABELS, errorKindHref, errorKindLabel } from "./error-log-kind";

export function ErrorLogNotice() {
  const summary = useErrorLogSummary();
  const groups = [...(summary.data?.groups ?? [])].sort((a, b) => b.count - a.count);
  if (groups.length === 0) return null;
  return (
    <section data-testid="error-log-notice" aria-label="Gårdagens fel"
      className="mb-4 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <h2 className="font-semibold">Gårdagens fel</h2>
      {summary.data?.text && <p className="mt-1 whitespace-pre-line" data-testid="error-log-digest">{summary.data.text}</p>}
      <ul className="mt-2 space-y-1">
        {groups.map((g) => (
          <li key={`${g.event}|${g.code ?? ""}|${g.level}|${g.source}`}>
            <Link href={errorKindHref(g)} className="underline hover:text-amber-700">
              {errorKindLabel(g)}
            </Link>
            {" "}— {ERROR_LEVEL_LABELS[g.level]}, {g.count} st
          </li>
        ))}
      </ul>
    </section>
  );
}
