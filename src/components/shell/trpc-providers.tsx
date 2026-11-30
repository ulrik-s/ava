"use client";

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import type { TRPCClient } from "@trpc/client";
import type { ReactNode } from "react";
import { TRPCProvider } from "@/lib/client/trpc";
import type { AppRouter } from "@/lib/server/routers/_app";

/** Appens tRPC-klient och QueryClient. */
export interface TrpcProvidersProps {
  trpcClient: TRPCClient<AppRouter>;
  queryClient: QueryClient;
  children: ReactNode;
}

/**
 * tRPC-bindningen (ADR 0041): `TRPCProvider` under TanStack Querys
 * `QueryClientProvider`, med samma QueryClient, så att `useQueryClient()` och
 * `useTRPC()` delar cachen och invalideringarna.
 */
export function TrpcProviders({ trpcClient, queryClient, children }: TrpcProvidersProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        {children}
      </TRPCProvider>
    </QueryClientProvider>
  );
}
