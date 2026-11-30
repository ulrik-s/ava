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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest-compat";
import { DocumentBrowser } from "@/components/documents/document-browser";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo, DATA_TABLE_HANDLERS, renderWithFakeTrpc, settled, type FakeTrpcRender } from "../../helpers/trpc-both-fake";
import type { TrpcHandlers } from "../../helpers/trpc-fake";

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

/** Lagrets rader: det `document.tree` svarar med när trädet läses om. */
let stored: Doc[] = [];

/** Lagrets rad för ett registrerat dokument. */
function storedRow(input: unknown): Doc {
  return {
    ...(typeof input === "object" && input !== null ? input : {}),
    version: 1, uploadedById: "u1", uploadedBy: { name: "Lena Lawyer" }, createdAt: new Date("2026-11-27"),
    title: null, documentType: null, summary: null, analyzedAt: null, analysisError: null,
  };
}

/** Svaren: trädet ur lagret, register väntar på grinden och lägger raden i lagret. */
const HANDLERS: TrpcHandlers = {
  ...DATA_TABLE_HANDLERS,
  "document.tree": () => ({ folders: [], documents: stored }),
  "document.partsByMatter": () => [],
  "organization.getSettings": () => ({ documentKinds: [] }),
  "document.register": async (input) => {
    await registerGate.promise;
    stored = [storedRow(input)];
    return {};
  },
};

/** Renderar dokumentvyn och väntar tills trädet hämtats första gången. */
async function renderBrowser(): Promise<FakeTrpcRender> {
  const view = renderWithFakeTrpc(<DocumentBrowser matterId={asId<"MatterId">("m1")} />, HANDLERS);
  await settled(view);
  return view;
}

/** Anropen till `document.register`. */
const registers = (view: FakeTrpcRender): unknown[] => callsTo(view.fake, "document.register");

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([["list"], ["tree"]])("en uppladdad fil, en rad (#2249) — %s", (viewMode) => {
  beforeEach(() => { window.localStorage.setItem("ava.documents.viewMode", viewMode); });

  it("placeholder → id-byte → registrering → omläst träd → bytes: alltid en rad", async () => {
    const view = await renderBrowser();
    upload();

    // Placeholdern, och id-bytet: register får dokumentets riktiga id.
    await waitFor(() => expect(registers(view)).toHaveLength(1));
    expect(oneRow()).toMatchObject({ uploading: true });

    // Lagret har raden och trädet läses om medan register pågår: placeholdern
    // (samma id) står kvar bredvid lagrets rad. Här blev det två rader.
    stored = [storedRow(registers(view)[0])];
    await act(() => view.queryClient.invalidateQueries());
    await waitFor(() => expect(oneRow().text).toContain("2026-11-27")); // lagrets rad, inte placeholderns dagens datum
    expect(oneRow()).toMatchObject({ uploading: true });

    // Registreringen klar och trädet omläst; bytes:en laddas fortfarande upp.
    await act(() => { registerGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(saveDocumentContent).toHaveBeenCalledTimes(1));
    expect(oneRow()).toMatchObject({ uploading: true });

    // Bytes:en uppe: raden är klar.
    await act(() => { bytesGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(oneRow().uploading).toBe(false));
    expect(registers(view)).toHaveLength(1);
  });

  it("fel vid bytes:en: markeringen tas bort och raden står kvar en gång", async () => {
    const view = await renderBrowser();
    upload();
    await waitFor(() => expect(registers(view)).toHaveLength(1));
    await act(() => { registerGate.open(); return Promise.resolve(); });
    await waitFor(() => expect(saveDocumentContent).toHaveBeenCalledTimes(1));
    await act(() => { bytesGate.fail(new Error("nätet borta")); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByText(/brev\.pdf: nätet borta/)).toBeInTheDocument());
    expect(oneRow()).toMatchObject({ uploading: false });
  });

  it("fel vid registreringen: ingen rad blir kvar", async () => {
    const view = await renderBrowser();
    upload();
    await waitFor(() => expect(registers(view)).toHaveLength(1));
    await act(() => { registerGate.fail(new Error("för stor")); return Promise.resolve(); });
    await waitFor(() => expect(screen.getByText(/brev\.pdf: för stor/)).toBeInTheDocument());
    expect(rowsFor(FILE)).toHaveLength(0);
    expect(saveDocumentContent).not.toHaveBeenCalled();
  });
});
