"use client";

/**
 * Felloggen (#2344, ADR 0043): byråns fel under de senaste 30 dagarna, med
 * filter på nivå, källa och slag i adressen (`?level=…&source=…&event=…&code=…`).
 * Bara för admin mot en server. Förebild: Enheter och synk (`@/app/sync-devices/page`).
 */

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ErrorLogFilters } from "@/components/sync/error-log-filters";
import { errorFilterFromParams, errorLogHref } from "@/components/sync/error-log-kind";
import { ErrorLogSection } from "@/components/sync/error-log-section";
import { useIsServerAdmin } from "@/lib/client/backend/server-admin";

function ErrorLogContent() {
  const canSee = useIsServerAdmin();
  const filter = errorFilterFromParams(useSearchParams());
  if (!canSee) return <p className="text-sm text-gray-500">Felloggen finns för administratörer när AVA körs mot en server.</p>;
  return (
    <>
      <ErrorLogFilters filter={filter} />
      <ErrorLogSection key={errorLogHref(filter)} filter={filter} />
    </>
  );
}

export default function ErrorLogPage() {
  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-semibold mb-2">Felloggen</h1>
      <p className="text-sm text-gray-600 mb-4">
        Felen och varningarna under de senaste 30 dagarna, nyast först. Klicka på ett slag för att se bara det. Meddelandena är maskerade.
      </p>
      <Suspense fallback={<p className="text-gray-500">Laddar...</p>}>
        <ErrorLogContent />
      </Suspense>
    </div>
  );
}
