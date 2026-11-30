"use client";

/**
 * Är det en administratör mot en server? (#2344) Villkoret för adminens
 * serverdata: Enheter och synk (#1267) och felloggen (ADR 0043). I demon
 * (ingen server) frågas inte ens efter rollen.
 */

import { useQuery } from "@tanstack/react-query";
import { useCapabilities } from "@/lib/client/capabilities/use-capabilities";
import { useTRPC } from "@/lib/client/trpc";

/** Sant bara för ADMIN när AVA körs mot en server. */
export function useIsServerAdmin(): boolean {
  const { sync } = useCapabilities();
  const t = useTRPC();
  const me = useQuery(t.user.current.queryOptions(undefined, { enabled: sync }));
  return sync && me.data?.role === "ADMIN";
}
