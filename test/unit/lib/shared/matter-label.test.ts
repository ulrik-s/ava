/** Ärendets rad `nummer — titel[ — typ]` (#2381). */

import { describe, expect, it } from "vitest-compat";
import { matterLabel } from "@/lib/shared/matter-label";

describe("matterLabel", () => {
  it("visar ärendetypen sist", () => {
    expect(matterLabel({ matterNumber: "2026-0012", title: "Klient A", matterType: "LVU" })).toBe("2026-0012 — Klient A — LVU");
  });

  it("utan ärendetyp: som rapporterna, utan avslutande tankstreck", () => {
    expect(matterLabel({ matterNumber: "2026-0001", title: "Bodelning" })).toBe("2026-0001 — Bodelning");
    expect(matterLabel({ matterNumber: "2026-0001", title: "Bodelning", matterType: null })).toBe("2026-0001 — Bodelning");
    expect(matterLabel({ matterNumber: "2026-0001", title: "Bodelning", matterType: "" })).toBe("2026-0001 — Bodelning");
  });

  it("skriver inte om ärendetypen", () => {
    expect(matterLabel({ matterNumber: "2026-0003", title: "Klient B", matterType: "försvarare – särskild" }))
      .toBe("2026-0003 — Klient B — försvarare – särskild");
  });
});
