"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, FileText } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ListPage } from "@/components/layout/list-page";
import { DataTable, type Column } from "@/components/ui/data-table";
import { shellPath } from "@/lib/client/demo/entity-href";
import { EntityLink } from "@/lib/client/demo/entity-link";
import { useTRPC } from "@/lib/client/trpc";
import { templateMarkup } from "@/lib/shared/documents/template-source";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import type { TemplateMarkup } from "@/lib/shared/schemas/enums";
import { asId } from "@/lib/shared/schemas/ids";
import { HtmlTemplateNote } from "./_html-template-note";
import { newerStandardNote, StandardTemplatesSection, type EngineTemplateFields } from "./_standard-templates";

interface Template extends EngineTemplateFields {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
  markup?: TemplateMarkup | null;
  createdBy?: { name?: string | null } | null;
  updatedAt: string | Date;
}

/** Tabell-kolumner; `onDelete` öppnar bekräftelse-dialogen för rad-id:t. */
function templateColumns(onDelete: (id: string) => void): Column<Template>[] {
  return [
    { key: "name", label: "Namn", sortable: true, sortValue: (t) => t.name,
      render: (t) => <TemplateName template={t} /> },
    { key: "category", label: "Kategori", sortable: true,
      sortValue: (t) => t.category ?? "Okategoriserade",
      render: (t) => <span className="text-sm text-gray-700">{t.category || "Okategoriserade"}</span> },
    { key: "description", label: "Beskrivning", sortable: true,
      sortValue: (t) => t.description ?? "",
      render: (t) => <span className="text-sm text-gray-500">{t.description || "–"}</span> },
    { key: "createdBy", label: "Skapad av", sortable: true,
      sortValue: (t) => t.createdBy?.name ?? "",
      render: (t) => <span className="text-sm text-gray-500">{t.createdBy?.name ?? "—"}</span> },
    { key: "updatedAt", label: "Uppdaterad", sortable: true,
      sortValue: (t) => new Date(t.updatedAt),
      render: (t) => <span className="text-sm text-gray-400">{new Date(t.updatedAt).toLocaleDateString("sv-SE")}</span> },
    { key: "actions", label: "", sortable: false, align: "right", hideable: false,
      render: (t) => (
        <span className="flex items-center gap-1 justify-end" onClick={(e) => e.stopPropagation()}>
          <EntityLink route="templates" id={t.id} sub="edit"
            className="p-1.5 rounded hover:bg-gray-100 text-gray-500 hover:text-gray-700" title="Redigera">
            <Pencil size={14} />
          </EntityLink>
          <button onClick={() => onDelete(t.id)}
            className="p-1.5 rounded hover:bg-red-50 text-gray-500 hover:text-red-600" title="Ta bort">
            <Trash2 size={14} />
          </button>
        </span>
      ),
    },
  ];
}

/**
 * Mallens namn, och "Standard vN finns" när standarden är nyare än byråns kopia
 * (#2314), eller orsaken när mallen fortfarande är HTML (#2410).
 */
function TemplateName({ template }: { template: Template }) {
  const note = newerStandardNote(template);
  return (
    <span className="text-sm">
      <span className="font-medium text-gray-900">{template.name}</span>
      {note && <span className="block text-xs text-amber-700">{note}</span>}
      {templateMarkup(template) === "HTML" && <HtmlTemplateNote id={asId<"DocumentTemplateId">(template.id)} />}
    </span>
  );
}

function EmptyTemplates() {
  return (
    <div className="text-center py-16 border-2 border-dashed border-gray-200 rounded-xl">
      <FileText className="mx-auto text-gray-300 mb-3" size={40} />
      <p className="text-gray-500 font-medium">Inga mallar än</p>
      <p className="text-gray-400 text-sm mt-1">Skapa din första mall för att komma igång.</p>
      <Link
        href="/templates/new"
        className="inline-flex items-center gap-2 mt-4 px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
      >
        <Plus size={14} /> Ny mall
      </Link>
    </div>
  );
}

/** Borttagningsdialogen. `standardName` = standardmallen som gäller igen när byråns motormall tas bort (#2314). */
function DeleteTemplateDialog({ deleting, standardName, onCancel, onConfirm }: {
  deleting: boolean; standardName: string | null; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="bg-white rounded-xl shadow-xl p-6 max-w-sm w-full mx-4">
        <h3 className="font-semibold text-gray-900 mb-2">Ta bort mall?</h3>
        <p className="text-sm text-gray-500 mb-4">
          Åtgärden kan inte ångras. Mallen tas bort permanent.
          {standardName && ` Därefter gäller AVA:s standardmall för ${standardName} igen.`}
        </p>
        <div className="flex gap-2 justify-end">
          <button onClick={onCancel} className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50">
            Avbryt
          </button>
          <button
            onClick={onConfirm}
            disabled={deleting}
            className="px-3 py-1.5 text-sm bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
          >
            {deleting ? "Tar bort…" : "Ta bort"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Namnet på standardmallen som gäller igen när mallen `id` tas bort, eller `null` för en HTML-mall (#2314). */
function standardNameFor(templates: readonly Template[] | undefined, id: string): string | null {
  const key = templates?.find((tpl) => tpl.id === id)?.engineKey;
  return key ? STANDARD_TEMPLATES[key].name : null;
}

function TemplatesHeader() {
  return (
    <div className="flex items-center justify-between mb-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Dokumentmallar</h1>
        <p className="text-sm text-gray-500 mt-1">
          Skapa och hantera mallar för att generera dokument från ärendedata.
        </p>
      </div>
      <Link
        href="/templates/new"
        className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700"
      >
        <Plus size={16} /> Ny mall
      </Link>
    </div>
  );
}

/** Standardmallarna och byråns mallar, när listan har laddats. */
function TemplateLists({ templates, onDelete }: { templates: Template[]; onDelete: (id: string) => void }) {
  const router = useRouter();
  return (
    <>
      <StandardTemplatesSection templates={templates} />
      {templates.length === 0 ? <EmptyTemplates /> : (
        <DataTable
          prefKey="list.templates"
          columns={templateColumns(onDelete)}
          data={templates}
          rowKey={(t) => t.id}
          onRowClick={(t) => router.push(shellPath("templates", t.id, "edit"))}
          emptyMessage="Inga mallar."
        />
      )}
    </>
  );
}

export default function TemplatesPage() {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const templates = useQuery(t.documentTemplate.list.queryOptions());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // Som förut: listradens `updatedAt` kan vara null, Template förutsätter ett datum.
  const rows = templates.data as Template[] | undefined;

  const deleteTemplate = useMutation(t.documentTemplate.delete.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.documentTemplate.list.queryFilter());
      setConfirmDelete(null);
    },
  }));

  return (
    <ListPage header={<TemplatesHeader />}>
      {templates.isLoading && <p className="text-gray-500 text-sm">Laddar mallar…</p>}

      {rows && <TemplateLists templates={rows} onDelete={setConfirmDelete} />}

      {confirmDelete && (
        <DeleteTemplateDialog
          deleting={deleteTemplate.isPending}
          standardName={standardNameFor(rows, confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => deleteTemplate.mutate({ id: confirmDelete })}
        />
      )}
    </ListPage>
  );
}
