import { createTRPCContext } from "@trpc/tanstack-react-query";
import type { AppRouter } from "@/lib/server/routers/_app";

/**
 * Webbappens React-bindning för tRPC (ADR 0041): `@trpc/tanstack-react-query`.
 * Den klassiska `createTRPCReact` ur `@trpc/react-query` togs bort när alla
 * filer flyttats (#1930).
 */
const context = createTRPCContext<AppRouter>();

/** Providern: får appens `trpcClient` och `queryClient` (`TrpcProviders`). */
export const TRPCProvider = context.TRPCProvider;

/**
 * Options-proxyn för TanStack Querys egna hooks:
 * `useQuery(trpc.x.y.queryOptions(input))`, `useMutation(trpc.x.y.mutationOptions())`
 * och `queryClient.invalidateQueries(trpc.x.y.queryFilter())` (ADR 0041).
 */
export const useTRPC = context.useTRPC;

/** Den råa tRPC-klienten (`client.x.y.query(input)`) ur `TRPCProvider`. */
export const useTRPCClient = context.useTRPCClient;
