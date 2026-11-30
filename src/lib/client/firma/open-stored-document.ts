"use client";

/**
 * `openStoredDocument` (#2319) — öppna ett sparat dokument (faktura-PDF,
 * kostnadsräkningens dokument) i en ny flik. EN plats för `openDocument`-
 * anropet som fakturasidan och ärendets faktureringslista delar.
 *
 *   - demo: RUNTIME-tier (`isDemoTier()`), inte NEXT_PUBLIC_DEMO_BUILD, som är
 *     sann även i den lokala self-hosted-builden → GH Pages = 404 (#844).
 *   - server-first (#518/#839): bytes från servern (+ klient-cache) via
 *     `loadDocumentBlob`, före FSA-vägen.
 *
 * Ingen helper-väg (till skillnad från [[open-matter-document]]).
 */

import type { DownloadClient } from "@/lib/client/backend/load-document-blob";
import { DEMO_REPO, isDemoTier } from "@/lib/client/firma/firma-config";
import type { DocumentId } from "@/lib/shared/schemas/ids";

/** Det som behövs för att öppna ett sparat dokument. */
export interface StoredDoc {
  id: DocumentId;
  fileName: string;
  storagePath?: string | null | undefined;
}

/** Öppna dokumentet i en ny flik; fel visas med `alert`. */
export async function openStoredDocument(doc: StoredDoc, client: DownloadClient): Promise<void> {
  const { openDocument } = await import("./open-document");
  const { loadHandle } = await import("@/lib/client/fsa/handle-store");
  const { readFromFsa } = await import("@/lib/client/fsa/read-from-fsa");
  const { loadDocumentBlob } = await import("@/lib/client/backend/load-document-blob");
  const storagePath = doc.storagePath ?? null;
  await openDocument({
    doc: { id: doc.id, ...(storagePath !== null ? { storagePath } : {}), fileName: doc.fileName },
    isDemo: isDemoTier(),
    demoRepo: DEMO_REPO,
    loadHandle: () => loadHandle("repo-root"),
    readFromHandle: readFromFsa,
    fetchBlob: () => loadDocumentBlob(client, { id: doc.id, storagePath, fileName: doc.fileName }),
    openUrl: (u) => window.open(u, "_blank", "noopener,noreferrer"),
    notifyError: (m) => alert(m),
  });
}
