/**
 * useTimeChartView (#2111) — personens förvalda vy i rutan Stapeldiagram:
 * läses ur `prefs` under `chart.time`, byts lokalt direkt och sparas.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest-compat";
import { useTimeChartView } from "@/components/time/use-time-chart-view";
import { callsTo, settled } from "../../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, invalidatedPaths, never, type TrpcHandlers } from "../../../helpers/trpc-fake";

/** Kör hooken under den nya bindningen; `prefs.get` svarar med `stored`. */
function renderView(get: TrpcHandlers[string] = never) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper({ "prefs.get": get, "prefs.save": () => ({}) });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  return { ...renderHook(() => useTimeChartView(), { wrapper }), fake, invalidate, queryClient };
}

describe("useTimeChartView", () => {
  it("visar Vecka till dess inställningen lästs, under nyckeln chart.time", async () => {
    const { result, fake } = renderView();
    expect(result.current[0]).toBe("week");
    await waitFor(() => expect(callsTo(fake, "prefs.get")).toEqual([{ key: "chart.time" }]));
  });

  it("läser personens sparade vy, inte byråns", async () => {
    const { result } = renderView(() => ({ user: { view: "month" }, org: { view: "year" } }));
    await waitFor(() => expect(result.current[0]).toBe("month"));
  });

  it("ett ogiltigt värde ger Vecka", async () => {
    const view = renderView(() => ({ user: { view: "decade" }, org: null }));
    await waitFor(() => expect(callsTo(view.fake, "prefs.get")).toHaveLength(1));
    await settled(view);
    const { result } = view;
    expect(result.current[0]).toBe("week");
  });

  it("ett byte syns direkt, sparas och läser om nyckeln", async () => {
    const { result, fake, invalidate } = renderView();
    act(() => result.current[1]("year"));
    expect(result.current[0]).toBe("year");
    await waitFor(() => expect(callsTo(fake, "prefs.save")).toEqual([{ key: "chart.time", prefs: { view: "year" } }]));
    await waitFor(() => expect(invalidatedPaths(invalidate)).toEqual(['prefs.get {"key":"chart.time"}']));
  });
});
