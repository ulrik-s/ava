/**
 * Test för `AnalyzeDispatcherRegistrar` (#27). Den registrerade dispatchern
 * anropar document.updateMetadata och invaliderar document.tree, och unmount
 * avregistrerar. Körs mot en riktig QueryClient över `fakeTrpcLink`.
 */
import { render } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest-compat";

import { AnalyzeDispatcherRegistrar } from "@/components/documents/analyze-dispatcher-registrar";
import { dispatchAnalyze, setAnalyzeDispatcher } from "@/lib/client/jobs/analyze-dispatch";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, invalidatedPaths } from "../../helpers/trpc-fake";

afterEach(() => setAnalyzeDispatcher(null));

describe("AnalyzeDispatcherRegistrar", () => {
  it("registrerar dispatcher → document.updateMetadata + document.tree invalideras", async () => {
    const { wrapper, fake, queryClient } = fakeTrpcWrapper({ "document.updateMetadata": () => ({}) });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { unmount } = render(<AnalyzeDispatcherRegistrar />, { wrapper });
    await dispatchAnalyze({ documentId: asId<"DocumentId">("d1"), kind: "INVOICE", analyzedAt: "2026-01-01T00:00:00Z", analysisStatus: "DONE" });
    expect(callsTo(fake, "document.updateMetadata")).toEqual([{
      documentId: "d1",
      kinds: ["INVOICE"],
      analyzedAt: "2026-01-01T00:00:00Z",
      analysisStatus: "DONE",
    }]);
    expect(invalidatedPaths(invalidate)).toEqual(["document.tree"]);

    unmount();
    await expect(dispatchAnalyze({ documentId: asId<"DocumentId">("d2"), kind: "OTHER" }))
      .rejects.toThrow(/Ingen analyze-dispatcher/);
  });
});
