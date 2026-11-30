"use client";

import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "@/lib/client/trpc";
import type { MatterOption } from "./matter-combobox";

/** Ärendena som går att välja för en post: aktiva ärenden, samma lista som registreringen på /time. */
export function useActiveMatterOptions(): MatterOption[] {
  const t = useTRPC();
  const matters = useQuery(t.matter.list.queryOptions({ pageSize: 500, status: "ACTIVE" }));
  return matters.data?.matters ?? [];
}
