/**
 * Ett uppladdat dokument visas EN gång i dokumentvyn (#2249), i listvyn och
 * trädvyn, genom hela uppladdningen: placeholder, id-byte, registrering,
 * omläsning av trädet och bytes:en.
 *
 * Keep-both-E2E:t (`mail-document.spec.ts`) föll 2026-11-27 med två rader för
 * samma fil, båda "Laddar upp": lagrets rad (uppladdarens namn) och
 * placeholdern (stubbvärdena, "—"), med samma id (kandidat 1). Stegen nedan
 * fäller om `withPendingUploads` tas bort ur vyn.
 */

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { DocumentBrowser } from "@/components/documents/document-browser";
import { asId } from "@/lib/shared/schemas/ids";
import { NEW_TRPC_BINDING, renderWithNewTrpc } from "../../helpers/trpc-classic-mock";

vi.mock("@/components/documents/use-office365-configured", () => ({ useOffice365Configured: () => false }));
vi.mock("@/lib/client/fsa/handle-store", () => ({
  loadHandle: vi.fn(() => Promise.resolve(null)),
  isFsaSupported: vi.fn(() => false),
}));
vi.mock("@/lib/client/jobs/job-queue", () => ({ jobQueue: { enqueue: vi.fn() } }));
vi.mock("@/lib/client/jobs/enqueue-text-extraction", () => ({ enqueueTextExtraction: vi.fn(async () => {}) }));
vi.mock("@/lib/client/backend/suggest-from-bytes", () => ({ suggestFromBytes: vi.fn(async () => {}) }));

/** Ett löfte som testet själv släpper, för att stega genom uppladdningen. */
interface Gate { promise: Promise<void>; open: () => void; fail: (err: Error) => void }
function gate(): Gate {
  let open = (): void => {};
  let fail = (_err: Error): void => {};
  const promise = new Promise<void>((resolve, reject) => { open = () => resolve(); fail = reject; });
  return { promise, open, fail };
}

let registerGate = gate();
let bytesGate = gate();
const saveDocumentContent = vi.fn(() => bytesGate.promise.then(() => "sha"));
vi.mock("@/lib/client/backend/save-document-content", () => ({ saveDocumentContent }));

type Doc = Record<string, unknown>;

/** `document.tree` som ett litet lager: en ändring renderar om vyn, som React Query. */
const tree = {
  data: { folders: [] as Doc[], documents: [] as Doc[] },
  listeners: new Set<() => void>(),
  set(documents: Doc[]): void {
    tree.data = { folders: [], documents };
    for (const l of tree.listeners) l();
  },
};
const subscribe = (l: () => void): (() => void) => { tree.listeners.add(l); return () => { tree.listeners.delete(l); }; };
function useTree() {
  return { data: useSyncExternalStore(subscribe, () => tree.data), isLoading: false };
}

/** Lagrets rad för det registrerade dokumentet (efter omläsningen av trädet). */
let stored: Doc[] = [];
const register = {
  mutateAsync: vi.fn(async (input: Doc) => {
    await registerGate.promise;
    stored = [{
      ...input, version: 1, uploadedById: "u1", uploadedBy: { name: "Lena Lawyer" }, createdAt: new Date("2026-11-27"),
      title: null, documentType: null, summary: null, analyzedAt: null, analysisError: null,
    }];
  }),
  mutate: vi.fn(),
  isPending: false,
};
/** Omläsningen: trädet hämtas om och visar lagrets rader. */
const treeInvalidate = vi.fn(() => { tree.set(stored); return Promise.resolve(); });

const stub = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
vi.mock("@/lib/client/trpc", () => ({
  ...NEW_TRPC_BINDING,
  trpc: {
    useUtils: () => ({
      client: { document: { uploadContent: { mutate: vi.fn() } } },
      document: { tree: { invalidate: treeInvalidate }, partsByMatter: { invalidate: vi.fn() } },
    }),
    document: {
      tree: { useQuery: useTree },
      partsByMatter: { useQuery: () => ({ data: [] }) },
      setPartKind: { useMutation: stub },
      createFolder: { useMutation: stub },
      renameFolder: { useMutation: stub },
      deleteFolder: { useMutation: stub },
      moveDocument: { useMutation: stub },
      moveFolder: { useMutation: stub },
      delete: { useMutation: stub },
      analyze: { useMutation: stub },
      register: { useMutation: () => register },
      takeoverLease: { useMutation: stub },
    },
    organization: { getSettings: { useQuery: () => ({ data: { documentKinds: [] } }) } },
    prefs: {
      get: { useQuery: () => ({ data: undefined, isLoading: false }) },
      save: { useMutation: stub },
      clear: { useMutation: stub },
      setOrgDefault: { useMutation: stub },
      clearOrgDefault: { useMutation: stub },
    },
    user: { current: { useQuery: () => ({ data: { id: "u1", role: "LAWYER" } }) } },
  },
}));

const FILE = "brev.pdf";

/** Raderna (`<tr>`) som visar filen. */
const rowsFor = (name: string): HTMLElement[] =>
  screen.queryAllByRole("row").filter((r) => r.textContent.includes(name));

/** Exakt en rad för filen; svarar med om den är markerad "Laddar upp". */
function oneRow(): { uploading: boolean; text: string } {
  const rows = rowsFor(FILE);
  expect(rows.map((r) => r.textContent)).toHaveLength(1);
  const text = rows[0]?.textContent ?? "";
  return { uploading: text.includes("Laddar upp"), text };
}

/** Välj filen med **+ Ladda upp** och tryck **Spara** i namnrutan. */
function upload(): void {
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  if (!input) throw new Error("filväljaren saknas");
  Object.defineProperty(input, "files", { value: [new File(["%PDF"], FILE, { type: "application/pdf" })], configurable: true });
  fireEvent.change(input);
  fireEvent.click(screen.getByRole("button", { name: "Spara" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("ingen AVA Helper i testet"))));
  registerGate = gate();
  bytesGate = gate();
  stored = [];
  tree.set([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([["list"], ["tree"]])("en uppladdad fil, en rad (#2249) — %s", (viewMode) => {
  beforeEach(() => { window.localStorage.setItem("ava.documents.viewMode", viewMode); });

  it("placeholder → id-byte → registrering → omläst träd → bytes: alltid en rad", async () => {
    renderWithNewTrpc(<DocumentBrowser matterId={asId<"MatterId">("m1")} />);
    upload();

    // Placeholdern, och id-bytet: register får dokumentets riktiga id.
    await waitFor(() => expect(register.mutateAsync).toHaveBeenCalledTimes(1));
    expect(oneRow()).toMatchObject({ uploading: true });

    // Lagret har raden och trädet läses om medan register pågår: placeholdern
    // (samma id) står kvar bredvid lagrets rad. Här blev det två rader.
    act(() => {
      const input = register.mutateAsync.mock.calls[0]?.[0];
      stored = [{ ...input, uploadedById: "u1", uploadedBy: { name: "Lena Lawyer" }, createdAt: new Date("2026-11-27") }];
      tree.set(stored);
    });
    expect(oneRow()).toMatchObject({ uploading: true });
    expect(oneRow().text).toContain("2026-11-27"); // lagrets rad, inte placeholderns dagens datum

    // Registreringen klar och trädet omläst; bytes:en laddas fortfarande upp.
    await act(() => { registerGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(saveDocumentContent).toHaveBeenCalledTimes(1));
    expect(oneRow()).toMatchObject({ uploading: true });

    // Bytes:en uppe: raden är klar.
    await act(() => { bytesGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(oneRow().uploading).toBe(false));
    expect(register.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("fel vid bytes:en: markeringen tas bort och raden står kvar en gång", async () => {
    renderWithNewTrpc(<DocumentBrowser matterId={asId<"MatterId">("m1")} />);
    upload();
    await waitFor(() => expect(register.mutateAsync).toHaveBeenCalledTimes(1));
    await act(() => { registerGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(saveDocumentContent).toHaveBeenCalledTimes(1));
    await act(() => { bytesGate.fail(new Error("nätet borta")); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByText(/brev\.pdf: nätet borta/)).toBeInTheDocument());
    expect(oneRow()).toMatchObject({ uploading: false });
  });

  it("fel vid registreringen: ingen rad blir kvar", async () => {
    renderWithNewTrpc(<DocumentBrowser matterId={asId<"MatterId">("m1")} />);
    upload();
    await waitFor(() => expect(register.mutateAsync).toHaveBeenCalledTimes(1));
    await act(() => { registerGate.fail(new Error("för stor")); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByText(/brev\.pdf: för stor/)).toBeInTheDocument());
    expect(rowsFor(FILE)).toHaveLength(0);
    expect(saveDocumentContent).not.toHaveBeenCalled();
  });
});
