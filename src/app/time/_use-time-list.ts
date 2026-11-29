"use client";

/**
 * Tidslistans tillstånd och fråga (#2096): dagen (startar alltid på idag),
 * perioden Från/Till och sidan, och `timeEntry.list` med gränserna ur
 * `listRange`. Varje ändring av dag eller period går till första sidan.
 * Den som inte ser allas tider får bara sina egna poster, och frågan väntar
 * tills tittaren är känd (#2114).
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { listRange } from "@/lib/client/time-filter";
import { useTRPC } from "@/lib/client/trpc";
import type { TimeViewer } from "@/lib/client/use-time-viewer";
import type { UserId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";

/** Listans storlek per sida. */
const PAGE_SIZE = 50;

/** Personen listan begränsas till: ingen för den som ser allas, annars en själv. */
function userFilter(viewer: TimeViewer): { userId?: UserId } {
  return viewer.status === "ready" && !viewer.seesAll ? { userId: viewer.selfId } : {};
}

/**
 * `timeEntry.list` för sidan och dagen eller perioden (perioden går före),
 * begränsad efter tittaren och avstängd tills tittaren är känd.
 */
function useListQuery(viewer: TimeViewer, page: number, day: string, from: string, to: string) {
  const t = useTRPC();
  return useQuery(t.timeEntry.list.queryOptions(
    { page, pageSize: PAGE_SIZE, ...listRange(day, from, to), ...userFilter(viewer) },
    { enabled: viewer.status === "ready" },
  ));
}

/** Tidslistans tillstånd, fråga och ändrare: det {@link useTimeList} ger. */
export interface TimeList {
  /** `timeEntry.list` för dagen eller perioden, på sidan `page`. */
  query: ReturnType<typeof useListQuery>;
  /** Sidan som visas (1-baserad). */
  page: number;
  setPage: (page: number) => void;
  /** Dagen som visas utan period, "YYYY-MM-DD" (startar på idag). */
  day: string;
  /** Periodens Från, "YYYY-MM-DD" eller tom. */
  from: string;
  /** Periodens Till, "YYYY-MM-DD" eller tom. */
  to: string;
  /** Byt dag och gå till sida 1. */
  onDay: (v: string) => void;
  /** Ändra Från och gå till sida 1. */
  onFrom: (v: string) => void;
  /** Ändra Till och gå till sida 1. */
  onTo: (v: string) => void;
  /** Töm Från/Till (dagen lämnas orörd) och gå till sida 1. */
  onClear: () => void;
}

/** Tidslistans tillstånd, fråga och ändrare, för `viewer` (`useTimeViewer`). */
export function useTimeList(viewer: TimeViewer): TimeList {
  const [page, setPage] = useState(1);
  const [day, setDay] = useState(() => stockholmDay(new Date()));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = useListQuery(viewer, page, day, from, to);
  return {
    query, page, setPage, day, from, to,
    onDay: (v: string) => { setDay(v); setPage(1); },
    onFrom: (v: string) => { setFrom(v); setPage(1); },
    onTo: (v: string) => { setTo(v); setPage(1); },
    onClear: () => { setFrom(""); setTo(""); setPage(1); },
  };
}
