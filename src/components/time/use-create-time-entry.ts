"use client";

import { useMutation } from "@tanstack/react-query";
import type { inferRouterInputs } from "@trpc/server";
import { useRef } from "react";
import { useTRPC } from "@/lib/client/trpc";
import type { AppRouter } from "@/lib/server/routers/_app";
import type { TravelCalls } from "@/lib/shared/travel-suggestion";

type Inputs = inferRouterInputs<AppRouter>;
/** Indata till `timeEntry.create`. */
export type TimeEntryCreateInput = Inputs["timeEntry"]["create"];
/** Indata till `expense.create`. */
export type ExpenseCreateInput = Inputs["expense"]["create"];

/** Arbetsposten och resförslagets anrop (#2295). */
export interface CreatePlan {
  entry: TimeEntryCreateInput;
  travel: TravelCalls;
}

/** Ett steg i sparandet. Nyckeln är stabil mellan försöken, så att ett gjort steg hoppas över. */
export type CreateStep =
  | { key: string; path: "timeEntry.create"; input: TimeEntryCreateInput }
  | { key: string; path: "expense.create"; input: ExpenseCreateInput };

/**
 * Stegen i ordning: arbetsposten, tidsspillan (utan timpris, så att servern
 * sätter tidsspillanpriset) och utläggen, alla i arbetspostens ärende.
 */
export function createSteps({ entry, travel }: CreatePlan): CreateStep[] {
  const { matterId } = entry;
  const steps: CreateStep[] = [{ key: "entry", path: "timeEntry.create", input: entry }];
  if (travel.spill) steps.push({ key: "spill", path: "timeEntry.create", input: { ...travel.spill, matterId } });
  for (const e of travel.expenses) steps.push({ key: e.key, path: "expense.create", input: { ...e.input, matterId } });
  return steps;
}

/** Vad anroparen gör när sparandet gått igenom, helt eller delvis. */
export interface CreateCallbacks {
  /** Läs om listorna; anropas när minst ett steg har sparats. */
  refresh: () => void;
  /** Allt är sparat: stäng och nollställ formuläret. */
  done: () => void;
}

/**
 * Spara en **ny** arbetspost med resförslagets rader (#2295): `timeEntry.create`
 * för arbetsposten, sedan tidsspillan och sist `expense.create` för varje utlägg.
 * Ett steg som har gått igenom körs inte igen när man trycker Spara efter ett
 * fel, så ingen debiterbar rad dubbleras. Förebild: `useSaveTimeEntry`.
 * Delas av ärendets Registrera tid och Tidregistrering.
 */
export function useCreateTimeEntry({ refresh, done }: CreateCallbacks) {
  // Ett sparande som misslyckas får aldrig vara tyst (#1170) — felet visas i
  // formuläret och loggas i konsolen.
  const t = useTRPC();
  const time = useMutation(t.timeEntry.create.mutationOptions({ onError: (e) => console.error("[timeEntry.create] misslyckades:", e) }));
  const expense = useMutation(t.expense.create.mutationOptions({ onError: (e) => console.error("[expense.create] misslyckades:", e) }));
  const saved = useRef(new Set<string>());

  async function runStep(step: CreateStep): Promise<void> {
    if (step.path === "timeEntry.create") await time.mutateAsync(step.input);
    else await expense.mutateAsync(step.input);
    saved.current.add(step.key);
  }

  async function run(steps: CreateStep[]): Promise<void> {
    const before = saved.current.size;
    try {
      for (const step of steps.filter((s) => !saved.current.has(s.key))) await runStep(step);
    } catch {
      // Felet ligger kvar på mutationen och visas; det som sparats står kvar.
      if (saved.current.size > before) refresh();
      return;
    }
    saved.current.clear();
    refresh();
    done();
  }

  /**
   * Formuläret stängs eller byts mot ett nytt: glöm vad som sparats och felet,
   * så att nästa arbetspost börjar från noll. Sant om något redan hade sparats,
   * så att anroparen också tömmer formuläret (det sparade står i listan).
   */
  function reset(): boolean {
    const partial = saved.current.size > 0;
    saved.current.clear();
    time.reset();
    expense.reset();
    return partial;
  }

  return {
    save: (plan: CreatePlan): void => { void run(createSteps(plan)); },
    reset,
    isPending: time.isPending || expense.isPending,
    error: time.error ?? expense.error,
  };
}
