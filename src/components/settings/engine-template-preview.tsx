"use client";

/**
 * Förhandsgranskningen av en motormall (#2314, ADR 0042): mallen ritas till
 * PDF ur dokumentets exempel (`renderTemplateExample`) i webbläsaren, offline
 * och i demon (ADR 0016). Ett fel i mallen (`LayoutError`, med rad och
 * element) visas för mallförfattaren, och redigeraren stänger av Spara.
 */

import { useEffect, useState } from "react";
import { renderTemplateExample } from "@/lib/client/documents/template-examples";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";

/** Förhandsgranskningens läge: ritas, ritad (PDF:en som blob-URL) eller fel i mallen. */
export type EnginePreview =
  | { kind: "pending" }
  | { kind: "ok"; url: string }
  | { kind: "error"; message: string };

/** Väntetiden efter sista tangenttrycket innan mallen ritas om. */
export const PREVIEW_DEBOUNCE_MS = 250;

const PENDING: EnginePreview = { kind: "pending" };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pdfUrl(bytes: Uint8Array): string {
  // Kopian ger en ArrayBuffer-backad vy, som Blob kräver.
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
}

/**
 * Rita mallen `content` ur exemplet för `engineKey`, en kort stund efter
 * senaste ändringen. Utan `engineKey` (en HTML-mall) ritas inget. Ett
 * resultat gäller bara den mall det ritades ur; blob-URL:en släpps när mallen
 * ändras eller redigeraren stängs.
 */
export function useEnginePreview(engineKey: DocumentEngineKey | null, content: string): EnginePreview {
  const [result, setResult] = useState<{ engineKey: DocumentEngineKey; content: string; preview: EnginePreview } | null>(null);
  useEffect(() => {
    if (!engineKey) return;
    let cancelled = false;
    let url: string | null = null;
    const done = (preview: EnginePreview) => setResult({ engineKey, content, preview });
    const timer = setTimeout(() => {
      renderTemplateExample(engineKey, content).then(
        (bytes) => { if (cancelled) return; url = pdfUrl(bytes); done({ kind: "ok", url }); },
        (error: unknown) => { if (!cancelled) done({ kind: "error", message: errorMessage(error) }); },
      );
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [engineKey, content]);
  const current = result?.engineKey === engineKey && result.content === content;
  return current ? result.preview : PENDING;
}

/** Förhandsgranskningsfliken för en motormall: PDF:en, eller vad som händer. */
export function EnginePdfPreview({ preview }: { preview: EnginePreview }) {
  if (preview.kind === "error") {
    return <p className="flex-1 p-4 text-sm text-gray-500">Mallen går inte att rita. Rätta felet nedan.</p>;
  }
  if (preview.kind === "pending") return <p className="flex-1 p-4 text-sm text-gray-500">Ritar förhandsgranskningen…</p>;
  return <object data={preview.url} type="application/pdf" className="flex-1 bg-white" title="Förhandsgranskning" />;
}

/** Felet i mallen, med rad och element, så länge mallen inte går att rita. */
export function EngineTemplateError({ preview }: { preview: EnginePreview }) {
  if (preview.kind !== "error") return null;
  return (
    <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <span className="font-medium">Fel i mallen:</span> {preview.message}
    </div>
  );
}
