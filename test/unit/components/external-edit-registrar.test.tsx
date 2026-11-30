/**
 * Test för `ExternalEditRegistrar` (#2263): en commit från trackern skickas
 * till `document.markExternallyEdited`, och trädet hämtas om. Trackern
 * mockas så att testet når `onCommit` direkt; själva avkänningen av sparningar
 * testas i trackerns egna tester.
 */

import { render, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { ExternalEditRegistrar } from "@/components/documents/external-edit-registrar";
import type { CommitPayload, TrackerOpts } from "@/lib/client/fsa/external-edit-tracker";
import { callsTo } from "../../helpers/trpc-both-fake";
import { fakeTrpcWrapper, invalidatedPaths, type TrpcHandlers } from "../../helpers/trpc-fake";

/** Trackerns options från den senaste monteringen, och den registrerade trackern. */
let lastOpts: TrackerOpts | null = null;
let registered: unknown = null;
const dispose = vi.fn();

vi.mock("@/lib/client/fsa/external-edit-tracker", () => ({
  ExternalEditTracker: class {
    constructor(opts: TrackerOpts) { lastOpts = opts; }
    dispose(): void { dispose(); }
  },
  setExternalEditTracker: (t: unknown) => { registered = t; },
}));

const PAYLOAD: CommitPayload = {
  docId: "d1",
  path: "Inlagor/stamning.docx",
  bytes: new ArrayBuffer(42),
  saves: 3,
  sessionStartedAt: Date.UTC(2026, 10, 30, 9, 0, 0),
};

/** Monterar registraren under den nya bindningen, med spion på invalideringarna. */
function mount(handlers: TrpcHandlers) {
  const { wrapper, fake, queryClient } = fakeTrpcWrapper(handlers);
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  return { ...render(<ExternalEditRegistrar />, { wrapper }), fake, invalidate };
}

/** Anropar trackerns `onCommit` som den gör när debounce-tiden gått ut. */
async function commit(): Promise<void> {
  if (!lastOpts) throw new Error("ingen tracker monterad");
  await lastOpts.onCommit(PAYLOAD);
}

beforeEach(() => {
  lastOpts = null;
  registered = null;
  dispose.mockClear();
});

describe("ExternalEditRegistrar", () => {
  it("mount registrerar trackern; unmount stänger och avregistrerar den", () => {
    const { unmount } = mount({});
    expect(registered).not.toBeNull();
    expect(lastOpts).toMatchObject({ pollIntervalMs: 2000, debounceMs: 90_000 });
    unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(registered).toBeNull();
  });

  it("en commit skickas till markExternallyEdited och trädet hämtas om", async () => {
    const view = mount({ "document.markExternallyEdited": () => ({}) });
    await commit();
    expect(callsTo(view.fake, "document.markExternallyEdited")).toEqual([{
      id: "d1",
      saves: 3,
      sessionStartedAt: "2026-11-30T09:00:00.000Z",
      sizeBytes: 42,
    }]);
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual(["document.tree"]));
  });

  it("ett fel loggas och trädet hämtas inte om", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = mount({ "document.markExternallyEdited": () => { throw new Error("offline"); } });
    await commit();
    expect(error).toHaveBeenCalledWith("[external-edit] commit misslyckades", PAYLOAD.path, expect.anything());
    expect(invalidatedPaths(view.invalidate)).toEqual([]);
    error.mockRestore();
  });
});
