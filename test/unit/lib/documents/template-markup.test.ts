/** Mallens språk (#2407): motormallar och `markup = LAYOUT` är layoutspråket, allt annat HTML. */
import { describe, it, expect } from "vitest-compat";
import { templateMarkup } from "@/lib/shared/documents/template-source";

describe("templateMarkup", () => {
  it.each([
    [{ engineKey: "FAKTURA" as const }, "LAYOUT"],
    [{ engineKey: "KOSTNADSRAKNING" as const, markup: null }, "LAYOUT"],
    [{ engineKey: null, markup: "LAYOUT" as const }, "LAYOUT"],
    [{ engineKey: null, markup: null }, "HTML"],
    [{ markup: "HTML" as const }, "HTML"],
    [{}, "HTML"],
  ])("%o → %s", (t, expected) => {
    expect(templateMarkup(t)).toBe(expected);
  });
});
