"use client";

/**
 * Standardmallarna i Dokumentmallar (#2314, ADR 0042 med tillägget
 * 2026-11-29): en rad per mall i `STANDARD_TEMPLATES`, med version och om
 * byrån har en egen. Admin (#1370) kopierar standardmallen till byråns mall
 * (`documentTemplate.create` med `engineKey` och `basedOnVersion`) och hamnar
 * i redigeraren. Kopian skrivs aldrig över: blir standarden nyare står
 * "Standard vN finns" på byråns mall (`newerStandardNote`).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { shellPath } from "@/lib/client/demo/entity-href";
import { useTRPC } from "@/lib/client/trpc";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";

/** Det en mall i listan säger om sin sort. */
export interface EngineTemplateFields {
  engineKey?: DocumentEngineKey | null;
  basedOnVersion?: number | null;
}

/** Standardmallarnas sorter, i registrets ordning. */
// Object.keys tappar nyckeltypen; registret är uttömmande över DocumentEngineKey (Record-typen).
const STANDARD_KEYS = Object.keys(STANDARD_TEMPLATES) as DocumentEngineKey[];

/** "Standard vN finns (byråns mall bygger på vM)" när standarden är nyare än byråns kopia, annars `null`. */
export function newerStandardNote(t: EngineTemplateFields): string | null {
  if (!t.engineKey) return null;
  const { version } = STANDARD_TEMPLATES[t.engineKey];
  const based = t.basedOnVersion ?? 0;
  return version > based ? `Standard v${version} finns (byråns mall bygger på v${based})` : null;
}

/** Indata till `documentTemplate.create` för en kopia av standardmallen: bara huvudmallen, delarna följer AVA. */
export function standardCopyInput(key: DocumentEngineKey): { name: string; content: string; engineKey: DocumentEngineKey; basedOnVersion: number } {
  const standard = STANDARD_TEMPLATES[key];
  return { name: standard.name, content: standard.source.template, engineKey: key, basedOnVersion: standard.version };
}

function StandardTemplateRow({ engineKey, own, canCopy, copying, onCopy }: {
  engineKey: DocumentEngineKey; own: boolean; canCopy: boolean; copying: boolean; onCopy: () => void;
}) {
  const standard = STANDARD_TEMPLATES[engineKey];
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
      <span className="font-medium text-gray-900">{standard.name}</span>
      <span className="text-gray-500">Version {standard.version}</span>
      <span className={own ? "text-gray-500" : "text-green-700"}>{own ? "Byrån har en egen" : "Används"}</span>
      <span className="flex-1" />
      {canCopy && (
        <button onClick={onCopy} disabled={copying}
          className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50">
          <Copy size={14} /> Kopiera till byråns mall
        </button>
      )}
    </li>
  );
}

/** Sektionen Standardmallar överst i Dokumentmallar. `templates` = byråns mallar. */
export function StandardTemplatesSection({ templates }: { templates: readonly EngineTemplateFields[] }) {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const router = useRouter();
  const isAdmin = useQuery(t.user.current.queryOptions()).data?.role === "ADMIN";
  const copy = useMutation(t.documentTemplate.create.mutationOptions({
    onSuccess: (created) => {
      void queryClient.invalidateQueries(t.documentTemplate.list.queryFilter());
      router.push(shellPath("templates", created.id, "edit"));
    },
  }));

  return (
    <section aria-labelledby="standard-templates" className="mb-6">
      <h2 id="standard-templates" className="text-sm font-semibold text-gray-900 mb-1">Standardmallar</h2>
      <p className="text-xs text-gray-500 mb-2">
        AVA:s mallar för dokumenten som AVA ritar. Byrån kan kopiera en och ändra den.
      </p>
      <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100 bg-white">
        {STANDARD_KEYS.map((key) => {
          const own = templates.some((tpl) => tpl.engineKey === key);
          return (
            <StandardTemplateRow key={key} engineKey={key} own={own} canCopy={isAdmin && !own}
              copying={copy.isPending} onCopy={() => copy.mutate(standardCopyInput(key))} />
          );
        })}
      </ul>
      {copy.error && <p className="mt-2 text-sm text-red-600">{copy.error.message}</p>}
    </section>
  );
}
