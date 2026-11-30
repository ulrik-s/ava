"use client";

/**
 * Fakturans dokument (PDF m.fl.) på fakturasidan: listan med typerna
 * (ADR 0038) och öppning i ny flik. Utbruten ur `_client.tsx` (filstorleken).
 */

import { SECTION_FILL_CLASS } from "@/components/ui/section-tone";
import { openStoredDocument } from "@/lib/client/firma/open-stored-document";
import { useTRPCClient } from "@/lib/client/trpc";
import { kindLabel } from "@/lib/shared/document-kind";
import { documentKinds, type KindsCarrier } from "@/lib/shared/document-kinds";
import type { DocumentId } from "@/lib/shared/schemas/ids";

/** Det listan behöver av ett fakturadokument. */
export interface InvoiceDocRow extends KindsCarrier {
  id: DocumentId;
  fileName: string;
  storagePath?: string | null | undefined;
}

export function InvoiceDocumentsCard({ documents }: { documents: InvoiceDocRow[] }) {
  const client = useTRPCClient();
  if (documents.length === 0) return null;
  return (
    <div className={`${SECTION_FILL_CLASS} p-2`}>
      <h2 className="font-semibold mb-2">Fakturadokument</h2>
      <ul className="text-sm divide-y divide-gray-100">
        {documents.map((d) => (
          <li key={d.id} className="py-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => void openStoredDocument(d, client)}
              className="text-blue-600 hover:underline text-left"
            >
              {d.fileName}
            </button>
            <InvoiceDocKinds doc={d} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Dokumentets typer (ADR 0038) som en liten etikett; inget om typ saknas. */
function InvoiceDocKinds({ doc }: { doc: KindsCarrier }) {
  const kinds = documentKinds(doc);
  if (kinds.length === 0) return null;
  return <span className="text-[10px] rounded-full bg-gray-100 text-gray-600 px-2 py-0.5">{kinds.map(kindLabel).join(" + ")}</span>;
}
