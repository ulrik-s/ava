"use client";

/**
 * `ExternalEditRegistrar` — mountar singleton-tracker:n vid app-boot.
 * Routar commit-callbacks till `document.markExternallyEdited` så bytes
 * versionerar via git.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ExternalEditTracker, setExternalEditTracker, type CommitPayload } from "@/lib/client/fsa/external-edit-tracker";
import { useTRPC, useTRPCClient } from "@/lib/client/trpc";

export function ExternalEditRegistrar(): null {
  const t = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();

  useEffect(() => {
    const tracker = new ExternalEditTracker({
      pollIntervalMs: 2000,
      debounceMs: 90_000,
      onCommit: async (p: CommitPayload) => {
        try {
          await client.document.markExternallyEdited.mutate({
            id: p.docId,
            saves: p.saves,
            sessionStartedAt: new Date(p.sessionStartedAt).toISOString(),
            sizeBytes: p.bytes.byteLength,
          });
          await queryClient.invalidateQueries(t.document.tree.queryFilter());
        } catch (err) {
          console.error("[external-edit] commit misslyckades", p.path, err);
        }
      },
    });
    setExternalEditTracker(tracker);
    return () => {
      tracker.dispose();
      setExternalEditTracker(null);
    };
  }, [client, queryClient, t]);

  return null;
}
