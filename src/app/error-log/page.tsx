"use client";

/**
 * Felloggen (#2344, ADR 0043): de enskilda felen av slaget i adressen
 * (`?event=…&code=…`) under de senaste 30 dagarna. Bara för admin mot en
 * server. Förebild: Enheter och synk (`@/app/sync-devices/page`).
 */

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { errorKindFromParams, errorKindLabel } from "@/components/sync/error-log-kind";
import { ErrorLogSection } from "@/components/sync/error-log-section";
import { useIsServerAdmin } from "@/lib/client/backend/server-admin";

function ErrorLogContent() {
  const canSee = useIsServerAdmin();
  const kind = errorKindFromParams(useSearchParams());
  if (!canSee) return <p className="text-sm text-gray-500">Felloggen finns för administratörer när AVA körs mot en server.</p>;
  if (!kind) return <p className="text-sm text-gray-500">Välj ett slag av fel under Att åtgärda.</p>;
  return (
    <>
      <p className="text-sm text-gray-600 mb-4">Slag: <span className="font-mono">{errorKindLabel(kind)}</span></p>
      <ErrorLogSection key={errorKindLabel(kind)} kind={kind} />
    </>
  );
}

export default function ErrorLogPage() {
  return (
    <div className="max-w-5xl">
      <h1 className="text-xl font-semibold mb-2">Felloggen</h1>
      <p className="text-sm text-gray-600 mb-4">
        De enskilda felen av ett slag under de senaste 30 dagarna, nyast först. Meddelandena är maskerade.
      </p>
      <Suspense fallback={<p className="text-gray-500">Laddar...</p>}>
        <ErrorLogContent />
      </Suspense>
    </div>
  );
}
