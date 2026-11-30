"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTRPC } from "@/lib/client/trpc";
import type { MatterId } from "@/lib/shared/schemas/ids";
import { SuggestionRow, type SuggestionGroup } from "./_suggestion-row";

interface SuggestionsPanelProps {
  matterId: MatterId;
}

export function SuggestionsPanel({ matterId }: SuggestionsPanelProps) {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const groups = useQuery(t.document.pendingSuggestionsGrouped.queryOptions({ matterId }));
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const invalidateAll = () => {
    void queryClient.invalidateQueries(t.document.pendingSuggestionsGrouped.queryFilter({ matterId }));
    void queryClient.invalidateQueries(t.document.pendingSuggestions.queryFilter({ matterId }));
    void queryClient.invalidateQueries(t.matter.getById.queryFilter({ id: matterId }));
  };

  const acceptGroup = useMutation(t.document.acceptSuggestionGroup.mutationOptions({
    onSuccess: invalidateAll,
    onSettled: () => setBusyKey(null),
  }));
  const rejectGroup = useMutation(t.document.rejectSuggestionGroup.mutationOptions({
    onSuccess: invalidateAll,
    onSettled: () => setBusyKey(null),
  }));

  if (groups.isLoading) return null;
  const list = (groups.data ?? []) as SuggestionGroup[];
  // Panel-UI (#1213): en tom flik ska förklara sig, inte vara blank.
  if (list.length === 0) return <p className="p-2 text-sm text-gray-500">Inga föreslagna parter. AVA föreslår parter ur dokument som laddas upp.</p>;

  return (
    <div className="bg-amber-50">
      <div className="px-3 py-2 border-b border-amber-200">
        <h2 className="font-semibold text-amber-900 flex items-center gap-2">
          🧠 Föreslagna parter från dokumentanalys
          <span className="text-xs font-normal text-amber-700">({list.length})</span>
        </h2>
        <p className="text-xs text-amber-800 mt-1">
          AI har identifierat möjliga parter i uppladdade dokument. Samma person/entitet
          visas en gång även om hen förekommer i flera dokument eller roller.
        </p>
      </div>
      <div className="divide-y divide-amber-200">
        {list.map((g) => (
          <SuggestionRow
            key={g.key}
            group={g}
            isBusy={busyKey === g.key}
            onAccept={() => {
              setBusyKey(g.key);
              acceptGroup.mutate({ suggestionIds: g.suggestionIds });
            }}
            onReject={() => {
              setBusyKey(g.key);
              rejectGroup.mutate({ suggestionIds: g.suggestionIds });
            }}
          />
        ))}
      </div>
    </div>
  );
}
