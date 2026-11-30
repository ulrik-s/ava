/**
 * `openStoredDocument` (#2319) — det delade `openDocument`-anropet för
 * fakturadokument och kostnadsräkningens dokument.
 */

import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import type { DownloadClient } from "@/lib/client/backend/load-document-blob";
import type { OpenDocumentDeps } from "@/lib/client/firma/open-document";
import { openStoredDocument } from "@/lib/client/firma/open-stored-document";
import { asId } from "@/lib/shared/schemas/ids";

let demo = true;
const openDocumentSpy = vi.fn((_deps: OpenDocumentDeps) => Promise.resolve("opened"));
const loadHandleSpy = vi.fn((_key: string) => Promise.resolve(null));
const readFromFsaSpy = vi.fn(() => Promise.resolve(null));
const loadDocumentBlobSpy = vi.fn((_c: unknown, _d: unknown) => Promise.resolve(new Blob(["x"])));

vi.mock("@/lib/client/firma/firma-config", () => ({ DEMO_REPO: "byra/demo", isDemoTier: () => demo }));
vi.mock("@/lib/client/firma/open-document", () => ({ openDocument: openDocumentSpy }));
vi.mock("@/lib/client/fsa/handle-store", () => ({ loadHandle: loadHandleSpy }));
vi.mock("@/lib/client/fsa/read-from-fsa", () => ({ readFromFsa: readFromFsaSpy }));
vi.mock("@/lib/client/backend/load-document-blob", () => ({ loadDocumentBlob: loadDocumentBlobSpy }));

const CLIENT: DownloadClient = { document: { downloadContent: { query: () => Promise.resolve({ contentBase64: "", mimeType: "application/pdf" }) } } };
const ID = asId<"DocumentId">("d1");

function lastDeps(): OpenDocumentDeps {
  const deps = openDocumentSpy.mock.calls.at(-1)?.[0];
  if (!deps) throw new Error("openDocument anropades inte");
  return deps;
}

describe("openStoredDocument (#2319)", () => {
  beforeEach(() => {
    openDocumentSpy.mockClear(); loadHandleSpy.mockClear(); loadDocumentBlobSpy.mockClear();
    demo = true;
  });

  it("skickar dokumentet med storagePath, runtime-tier och DEMO_REPO", async () => {
    await openStoredDocument({ id: ID, fileName: "f.pdf", storagePath: "documents/f.pdf" }, CLIENT);
    const deps = lastDeps();
    expect(deps.doc).toEqual({ id: "d1", storagePath: "documents/f.pdf", fileName: "f.pdf" });
    expect(deps.isDemo).toBe(true);
    expect(deps.demoRepo).toBe("byra/demo");
    expect(deps.readFromHandle).toBe(readFromFsaSpy);
  });

  it("self-hosted → isDemo=false", async () => {
    demo = false;
    await openStoredDocument({ id: ID, fileName: "f.pdf" }, CLIENT);
    expect(lastDeps().isDemo).toBe(false);
  });

  it("utan storagePath (null eller saknas) utelämnas den ur doc och blir null mot servern", async () => {
    for (const storagePath of [null, undefined]) {
      await openStoredDocument({ id: ID, fileName: "f.pdf", storagePath }, CLIENT);
      const deps = lastDeps();
      expect(deps.doc).toEqual({ id: "d1", fileName: "f.pdf" });
      await deps.fetchBlob?.();
      expect(loadDocumentBlobSpy.mock.calls.at(-1)).toEqual([CLIENT, { id: "d1", storagePath: null, fileName: "f.pdf" }]);
    }
  });

  it("loadHandle läser repo-roten", async () => {
    await openStoredDocument({ id: ID, fileName: "f.pdf" }, CLIENT);
    await lastDeps().loadHandle();
    expect(loadHandleSpy).toHaveBeenCalledWith("repo-root");
  });

  it("openUrl öppnar en ny flik och notifyError visar en alert", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    try {
      await openStoredDocument({ id: ID, fileName: "f.pdf" }, CLIENT);
      const deps = lastDeps();
      deps.openUrl("blob:x");
      deps.notifyError("fel");
      expect(openSpy).toHaveBeenCalledWith("blob:x", "_blank", "noopener,noreferrer");
      expect(alertSpy).toHaveBeenCalledWith("fel");
    } finally {
      openSpy.mockRestore();
      alertSpy.mockRestore();
    }
  });
});
