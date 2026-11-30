"use client";

/**
 * Åtgärder på bevakningar (#1167) — bocka av och lägga till. Delas av
 * startsidans kort och sidan "Att bevaka" så båda uppdaterar samma listor.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTRPC } from "@/lib/client/trpc";
import { asId } from "@/lib/shared/schemas/ids";

function useInvalidateWatch(): () => void {
  const t = useTRPC();
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries(t.watchlist.list.queryFilter());
    void queryClient.invalidateQueries(t.task.listForMatter.queryFilter());
  };
}

/** Markera en bevakning (uppgift) som klar. */
export function useCompleteWatch(): (taskId: string) => void {
  const t = useTRPC();
  const complete = useMutation(t.task.complete.mutationOptions({ onSuccess: useInvalidateWatch() }));
  return (taskId) => complete.mutate({ id: asId<"TaskId">(taskId) });
}

/** Lägg till en bevakning utan ärende: titel + datum (lokal midnatt). */
export function useCreateWatch(onDone: () => void): { create: (title: string, ymd: string) => void; pending: boolean } {
  const invalidate = useInvalidateWatch();
  const t = useTRPC();
  const m = useMutation(t.task.create.mutationOptions({ onSuccess: () => { invalidate(); onDone(); } }));
  return {
    create: (title, ymd) => m.mutate({ title: title.trim(), dueAt: new Date(`${ymd}T00:00:00`) }),
    pending: m.isPending,
  };
}
