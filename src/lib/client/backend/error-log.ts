"use client";

/**
 * Felloggen för admin (#2344, ADR 0043): gårdagens grupper med nattens text
 * (`errorLog.summary`) och de enskilda felen, filtrerade (`errorLog.list`).
 * Läses AV SERVERN och bara av ADMIN; i demon (ingen server) frågas inget.
 */

import { useQuery } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@/lib/server/routers/_app";
import type { ERROR_LOG_SOURCES, ERROR_REPORT_LEVELS } from "@/lib/shared/observability/error-report";
import { addDays, stockholmDay } from "@/lib/shared/stockholm-time";
import { useIsServerAdmin } from "./server-admin";
import { serverTrpcClient as server } from "./server-trpc-client";

type Outputs = inferRouterOutputs<AppRouter>["errorLog"];
/** Gårdagens grupper och nattens text. */
export type ErrorLogSummaryData = Outputs["summary"];
/** En sida enskilda fel. */
export type ErrorLogListData = Outputs["list"];
/** Ett enskilt fel. */
export type ErrorLogRow = ErrorLogListData["items"][number];
/** En grupp fel med samma slag, nivå och källa. */
export type ErrorLogGroupRow = ErrorLogSummaryData["groups"][number];

/** Så många dagar bakåt detaljsidan visar: felloggen sparar 30 dagar. */
export const ERROR_LOG_LIST_DAYS = 30;

/** Rader per sida på detaljsidan. */
export const ERROR_LOG_PAGE_SIZE = 50;

/** Filtret i adressen: slaget (händelsen och koden), nivån och källan, allt valfritt. */
export interface ErrorLogFilter {
  event?: string | undefined;
  code?: string | undefined;
  level?: (typeof ERROR_REPORT_LEVELS)[number] | undefined;
  source?: (typeof ERROR_LOG_SOURCES)[number] | undefined;
}

/** De senaste 30 dagarna fram till i dag, svensk tid. */
export function errorLogPeriod(now: Date): { from: string; to: string } {
  const to = stockholmDay(now);
  return { from: addDays(to, -ERROR_LOG_LIST_DAYS), to };
}

/** Gårdagens fel, grupperade, och nattens text; inget utan server eller för icke-admin. */
export function useErrorLogSummary() {
  const enabled = useIsServerAdmin();
  return useQuery({ queryKey: ["server", "errorLog.summary"], queryFn: () => server().errorLog.summary.query(), enabled });
}

/** De enskilda felen som filtret släpper igenom under de senaste 30 dagarna, nyast först. */
export function useErrorLogList(filter: ErrorLogFilter, page: number, now: Date) {
  const enabled = useIsServerAdmin();
  const input = { ...errorLogPeriod(now), ...filter, page, pageSize: ERROR_LOG_PAGE_SIZE };
  return useQuery({ queryKey: ["server", "errorLog.list", input], queryFn: () => server().errorLog.list.query(input), enabled });
}
