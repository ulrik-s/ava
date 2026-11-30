/**
 * `renderWithNewTrpc` (ADR 0041, #1927): rendera med `TRPCProvider` över
 * `fakeTrpcLink`, med `DataTable`s svar förifyllda och en valfri `seed` av
 * cachen. Den klassiska bindningen och mockarna av den är borttagna (#1930).
 */

import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { render, type RenderOptions, type RenderResult } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { TRPCProvider } from "@/lib/client/trpc";
import { DATA_TABLE_HANDLERS } from "./trpc-both-fake";
import { fakeTrpcClient, fakeTrpcLink, type FakeTrpcLink, type TrpcHandlers } from "./trpc-fake";
import { seededQueryClient, type TrpcProxy } from "./trpc-seeded";

/** Det en rendering ger: renderingen och länkens anropslogg. */
export interface NewTrpcRender extends RenderResult {
  fake: FakeTrpcLink;
}

/** Svaren till de flyttade barnen, och det som redan ska finnas i cachen. */
export interface NewTrpcOptions extends Omit<RenderOptions, "wrapper"> {
  /** Utöver `DataTable`s svar (inga sparade val, ingen admin). */
  handlers?: TrpcHandlers;
  /** Frågor som ska ha svar redan vid första ritningen (som den gamla mocken gav). */
  seed?: (t: TrpcProxy, qc: QueryClient) => void;
}

/**
 * `render` där flyttade barn får svar ur `handlers`. Providern är en
 * `wrapper`, så `rerender` behåller den.
 */
export function renderWithNewTrpc(ui: ReactElement, options: NewTrpcOptions = {}): NewTrpcRender {
  const { handlers, seed, ...renderOptions } = options;
  const fake = fakeTrpcLink({ ...DATA_TABLE_HANDLERS, ...handlers });
  const queryClient = seededQueryClient(fake, seed ?? (() => {}));
  const trpcClient = fakeTrpcClient(fake.link);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>{children}</TRPCProvider>
    </QueryClientProvider>
  );
  return { ...render(ui, { ...renderOptions, wrapper }), fake };
}
