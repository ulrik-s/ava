"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { TemplateEditor } from "@/components/settings/template-editor";
import { useTRPC } from "@/lib/client/trpc";
import { NY_ARENDEDOKUMENTMALL } from "@/lib/shared/documents/templates/arendedokument";

export default function NewTemplatePage() {
  const router = useRouter();
  const t = useTRPC();
  const queryClient = useQueryClient();

  const create = useMutation(t.documentTemplate.create.mutationOptions({
    onSuccess: () => {
      void queryClient.invalidateQueries(t.documentTemplate.list.queryFilter());
      router.push("/templates");
    },
  }));

  return (
    <div className="p-6 flex flex-col h-full">
      <h1 className="text-xl font-bold text-gray-900 mb-4">Ny dokumentmall</h1>
      <div className="flex-1 min-h-0">
        <TemplateEditor
          initialContent={NY_ARENDEDOKUMENTMALL}
          onSave={(data) => create.mutate({ ...data, markup: "LAYOUT" })}
          onCancel={() => router.push("/templates")}
          saving={create.isPending}
        />
      </div>
      {create.error && (
        <p className="mt-2 text-sm text-red-600">{create.error.message}</p>
      )}
    </div>
  );
}
