/**
 * Gemensam rendering av `/time` (`TimePage`) för sidans tester (#1928): svar på
 * alla procedurer sidan och dess barn läser, ur ett tillstånd som testet
 * ändrar före renderingen. Sidan och barnen (formuläret, flytten, sparandet)
 * monteras under appens egna tRPC-providers (`renderWithFakeTrpc`).
 * Förebild: `test/unit/app/matters/time-section-fixture.tsx`.
 */

import { act } from "@testing-library/react";
import { expect } from "vitest-compat";
import TimePage from "@/app/time/page";
import { DATA_TABLE_HANDLERS, renderWithFakeTrpc, settled, type FakeTrpcRender } from "../../../helpers/trpc-both-fake";
import { invalidatedPaths, never, type TrpcHandlers } from "../../../helpers/trpc-fake";

/** Svaret på `timeEntry.list`. */
export interface TimeData {
  entries: Array<Record<string, unknown>>;
  total: number;
  pages: number;
  totalMinutes: number;
}

/** Ändringarna som kan hållas eller fela. */
type MutationPath = "timeEntry.create" | "timeEntry.update" | "timeEntry.moveToMatter" | "timeEntry.delete" | "expense.create";

/** Tillståndet svaren läses ur; återställs av `resetTimePage`. */
export const page: {
  timeData: TimeData;
  matters: Array<Record<string, unknown>>;
  /** Den inloggade (`user.current`); `undefined` = har inte svarat än. */
  currentUser: { id: string; role: string; mileageRate?: number } | undefined;
  /** Byråns reseplatser (#2295); tomt = inget resförslag. */
  travelPlaces: Array<Record<string, unknown>>;
  /** Spärrar: ändringen svarar först när spärren släpps. */
  gates: Partial<Record<MutationPath, Promise<void>>>;
  /** Serverfel per ändring. */
  errors: Partial<Record<MutationPath, string>>;
} = { timeData: emptyTime(), matters: [], currentUser: undefined, travelPlaces: [], gates: {}, errors: {} };

function emptyTime(): TimeData {
  return { entries: [], total: 0, pages: 0, totalMinutes: 0 };
}

/** Tillbaka till en tom lista, inga ärenden och en inloggad Advokat. */
export function resetTimePage(): void {
  page.timeData = emptyTime();
  page.matters = [];
  page.currentUser = { id: "u1", role: "LAWYER" };
  page.travelPlaces = [];
  page.gates = {};
  page.errors = {};
}

function mutation(path: MutationPath, result: unknown): (input: unknown) => Promise<unknown> {
  return async () => {
    await page.gates[path];
    const error = page.errors[path];
    if (error) throw new Error(error);
    return result;
  };
}

const HANDLERS: TrpcHandlers = {
  ...DATA_TABLE_HANDLERS,
  "user.current": () => page.currentUser ?? never(),
  "timeEntry.list": () => page.timeData,
  "matter.list": () => ({ matters: page.matters }),
  // Byråns standardåtgärder (#956) läses av ändra-formuläret. Tom → ingen väljare.
  "organization.getSettings": () => ({ standardAtgarder: [], travelPlaces: page.travelPlaces }),
  "timeEntry.create": mutation("timeEntry.create", { id: "t-ny" }),
  "timeEntry.update": mutation("timeEntry.update", { id: "t1" }),
  "timeEntry.moveToMatter": mutation("timeEntry.moveToMatter", { moved: 1 }),
  "timeEntry.delete": mutation("timeEntry.delete", { id: "t1" }),
  "expense.create": mutation("expense.create", { id: "e-ny" }),
};

/** Renderar sidan och väntar (när den inloggade är känd) tills första hämtningen är klar. */
export async function renderTimePage(): Promise<FakeTrpcRender> {
  const view = renderWithFakeTrpc(<TimePage />, HANDLERS);
  if (page.currentUser) await settled(view);
  else await act(async () => { await Promise.resolve(); });
  return view;
}

/** Håller ändringen tills den returnerade funktionen anropas. */
export function hold(path: MutationPath): () => void {
  let release: () => void = () => {};
  page.gates[path] = new Promise<void>((resolve) => { release = resolve; });
  return () => release();
}

/** Ett objekts fält, eller inga. */
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};
}

/** Indata till listan som sidan visar nu (frågan med observatörer), och om den är påslagen. */
export function shownList(view: FakeTrpcRender): { input: Record<string, unknown>; enabled: boolean } | undefined {
  const query = view.queryClient.getQueryCache().findAll({ queryKey: [["timeEntry", "list"]] })
    .find((q) => q.getObserversCount() > 0);
  if (!query) return undefined;
  const meta = query.queryKey[1];
  const input: unknown = typeof meta === "object" && meta !== null && "input" in meta ? meta.input : undefined;
  return { input: recordOf(input), enabled: query.isActive() };
}

/** Indata till listan som visas nu. */
export function shownInput(view: FakeTrpcRender): Record<string, unknown> | undefined {
  return shownList(view)?.input;
}

/** Tidslistan och alla ärendens fakturaförslag (#2201) hämtas om. */
export const REFRESHED = ["billingRun.proposal", "timeEntry.list"];

/** Har listan och alla ärendens förslag invaliderats? */
export function expectRefreshed(view: FakeTrpcRender): void {
  expect(invalidatedPaths(view.invalidate)).toEqual(expect.arrayContaining(REFRESHED));
}

/** Inget förslag har hämtats om än. */
export function expectNotRefreshed(view: FakeTrpcRender): void {
  expect(invalidatedPaths(view.invalidate)).not.toContain("billingRun.proposal");
}
