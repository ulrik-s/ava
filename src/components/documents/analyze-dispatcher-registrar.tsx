"use client";

/**
 * `AnalyzeDispatcherRegistrar` — registrerar en callback från
 * job-worker:n till tRPC:s document.updateMetadata. Mountas en gång
 * i DemoBootstrap-trädet under tRPC-providern.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { setAnalyzeDispatcher } from "@/lib/client/jobs/analyze-dispatch";
import { useTRPC } from "@/lib/client/trpc";

export function AnalyzeDispatcherRegistrar() {
  const t = useTRPC();
  const updateMetadata = useMutation(t.document.updateMetadata.mutationOptions());
  const queryClient = useQueryClient();

  useEffect(() => {
    setAnalyzeDispatcher(async ({ documentId, kind, analyzedAt, analysisStatus }) => {
      await updateMetadata.mutateAsync({
        documentId,
        // Automatisk gissning → skriver inte över typer en person satt (ADR 0038).
        kinds: [kind],
        analyzedAt,
        analysisStatus,
      });
      // Invalidera så document-tree i UI:n re-fetchar med uppdaterad metadata
      await queryClient.invalidateQueries(t.document.tree.queryFilter());
    });
    return () => setAnalyzeDispatcher(null);
  }, [updateMetadata, queryClient, t]);

  return null;
}
