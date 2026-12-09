"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { TemplateEditor } from "@/components/settings/template-editor";
import { useRouteId } from "@/lib/client/demo/use-route-id";
import { useTRPC } from "@/lib/client/trpc";
import { storedTemplateAsLayout, type StoredTemplate } from "@/lib/shared/documents/html-template-to-layout";
import { templateKind } from "@/lib/shared/documents/template-source";

/**
 * Redigerarens startläge för en sparad mall (#2410): en HTML-mall öppnas omgjord
 * till layoutspråket, annars som den är med orsaken. Ett ärendedokument sparas
 * alltid i layoutspråket (`markup`); en motormall är det redan.
 */
function editorStart(t: StoredTemplate & { description?: string | null | undefined; category?: string | null | undefined }) {
  const layout = storedTemplateAsLayout(t);
  const kind = templateKind(t);
  const markup: { markup?: "LAYOUT" } = kind === "ARENDEDOKUMENT" ? { markup: "LAYOUT" } : {};
  return {
    initialName: t.name,
    initialDescription: t.description ?? "",
    initialCategory: t.category ?? "",
    initialContent: layout.ok ? layout.markup : t.content,
    kind,
    conversionError: layout.ok ? null : layout.reason,
    markup,
  };
}

export default function EditTemplateClient({ id: paramId }: { id: string }) {
  // Static export serverar __shell__ för okända id:n → läs riktiga id:t
  // ur URL:en (faller tillbaka till build-time-param i server-mode).
  // offsetFromEnd=1 eftersom path är /templates/<id>/edit (id näst sist).
  const id = useRouteId(1) ?? paramId;
  const router = useRouter();
  const t = useTRPC();
  const queryClient = useQueryClient();

  const template = useQuery(t.documentTemplate.getById.queryOptions({ id }));

  const update = useMutation(t.documentTemplate.update.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.documentTemplate.list.queryFilter());
      void queryClient.invalidateQueries(t.documentTemplate.getById.queryFilter({ id }));
      router.push("/templates");
    },
  }));

  if (template.isLoading) {
    return <div className="p-6 text-sm text-gray-500">Laddar…</div>;
  }
  if (!template.data) {
    return <div className="p-6 text-sm text-red-500">Mallen hittades inte.</div>;
  }

  const { markup, ...start } = editorStart(template.data);

  return (
    <div className="p-6 flex flex-col h-full">
      <h1 className="text-xl font-bold text-gray-900 mb-4">Redigera mall</h1>
      <div className="flex-1 min-h-0">
        <TemplateEditor
          {...start}
          onSave={(data) => update.mutate({ id, ...data, ...markup })}
          onCancel={() => router.push("/templates")}
          saving={update.isPending}
        />
      </div>
      {update.error && (
        <p className="mt-2 text-sm text-red-600">{update.error.message}</p>
      )}
    </div>
  );
}
