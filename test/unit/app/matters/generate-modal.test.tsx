/**
 * Tester för `GenerateModal` (#27, #2409) — "Skapa nytt dokument" ur
 * dokumentmotorn: Word (förvalt) eller PDF, ett dokument per vald mottagare
 * (eller ett utan mottagare), registrerat med `document.register` och sparat
 * med `persistGeneratedDoc`. Mallen hämtas med `documentTemplate.getById` och
 * ritas på riktigt; bara sparandet i webbläsaren stubbas.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { GenerateModal } from "@/app/matters/[id]/_generate-modal";
import { arendedokument, stycke } from "@/lib/shared/documents/templates/arendedokument";
import { asId } from "@/lib/shared/schemas/ids";
import { zipText } from "../../../helpers/docx-zip";
import { fakeTrpcLink, invalidatedPaths, testQueryClient, TrpcTestProvider, type FakeTrpcLink } from "../../../helpers/trpc-fake";

interface Tpl { id: string; name: string; category: string | null; content: string; engineKey: string | null; markup: string | null }
let templatesData: Tpl[] | undefined;
let templatesLoading = false;
/** Svaret på `document.register`; ett löfte som aldrig löses håller skapandet igång. */
let registerAnswer: () => unknown = () => ({});
let matterData: unknown;
let orgData: unknown;
let officesData: unknown;
let userData: unknown;
interface Persisted { id: string; storagePath: string; fileName: string; mimeType: string; bytes: Uint8Array }
const persisted: Persisted[] = [];
vi.mock("@/lib/client/demo/persist-generated-doc", () => ({
  persistGeneratedDoc: (doc: Persisted): Promise<void> => { persisted.push(doc); return Promise.resolve(); },
}));

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = String.raw`\d{4}-\d{2}-\d{2}`;

const contacts: ComponentProps<typeof GenerateModal>["contacts"] = [
  { id: "mc1", role: "MOTPART", contact: { id: "c1", name: "Bob Motpart", email: "bob@x.se" } },
  { id: "mc2", role: "VITTNE", contact: { id: "c2", name: "Cilla Vittne" } },
];

const layoutTemplate = (id: string, name: string, kropp: string): Tpl =>
  ({ id, name, category: null, content: arendedokument(name, kropp), engineKey: null, markup: "LAYOUT" });

/** Mallistan; `templatesLoading` håller frågan öppen. */
function templatesAnswer(): unknown {
  return templatesLoading ? new Promise(() => {}) : templatesData?.map(({ content: _content, ...row }) => row);
}

function templateById(input: unknown): unknown {
  const id = typeof input === "object" && input !== null && "id" in input ? input.id : undefined;
  return templatesData?.find((t) => t.id === id);
}

/** Renderar dialogen mot en fejkad tRPC-länk och väntar tills ärendets data har hämtats. */
async function renderModal(props: Partial<ComponentProps<typeof GenerateModal>> = {}) {
  const fake = fakeTrpcLink({
    "documentTemplate.list": templatesAnswer,
    "documentTemplate.getById": templateById,
    "matter.getById": () => matterData,
    "organization.getSettings": () => orgData,
    "organization.listOffices": () => officesData,
    "user.current": () => userData,
    "document.register": () => registerAnswer(),
  });
  const queryClient = testQueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <TrpcTestProvider link={fake.link} queryClient={queryClient}>
      <GenerateModal matterId={asId<"MatterId">("m1")} contacts={contacts} onClose={() => {}} {...props} />
    </TrpcTestProvider>,
  );
  await waitFor(() => expect(queryClient.getQueryCache().getAll().filter((q) => q.state.status === "success")).toHaveLength(templatesLoading ? 4 : 5));
  return { fake, invalidate };
}

/** Indata till `document.register`, i anropsordning. */
function registered(fake: FakeTrpcLink): Array<Record<string, unknown>> {
  return fake.calls.filter((c) => c.path === "document.register").map((c) => (typeof c.input === "object" && c.input !== null ? { ...c.input } : {}));
}

function choose(templateId: string): void {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: templateId } });
  fireEvent.click(screen.getByRole("button", { name: "Skapa" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  persisted.length = 0;
  templatesLoading = false;
  registerAnswer = () => ({});
  templatesData = [
    layoutTemplate("t1", "Fullmakt", stycke("Ärende {{matter.matterNumber}} · {{organization.phone}} · {{klient.email}} · {{recipient.address}}")),
    { id: "t-html", name: "Brev", category: "Allmänt", content: "<h1>Brev</h1><p>Mål {{matter.matterNumber}}</p>", engineKey: null, markup: null },
    { id: "t-table", name: "Tabellmall", category: null, content: "<table><tr><td>x</td></tr></table>", engineKey: null, markup: null },
    layoutTemplate("t-fel", "Trasig", "<text><rule/></text>"),
    { id: "t-faktura", name: "Byråns faktura", category: null, content: "x", engineKey: "FAKTURA", markup: null },
  ];
  matterData = {
    id: "m1", matterNumber: "2026-0001", title: "Tvist mot motpart", matterType: "Brottmål",
    status: "ACTIVE", createdAt: "2026-01-10T09:00:00Z",
    contacts: [
      { contactId: "c0", role: "KLIENT", notes: null, contact: { name: "Anna Klient", email: "anna@klient.se" } },
      { contactId: "c1", role: "MOTPART", notes: null, contact: { name: "Bob Motpart", email: "bob@x.se", address: "Motpartsvägen 9" } },
      { contactId: "c2", role: "VITTNE", notes: null, contact: { name: "Cilla Vittne" } },
    ],
  };
  orgData = { name: "Byrå AB", orgNumber: "556677-8899", address: "Storgatan 1", email: "info@byra.se", phone: "08-555 00" };
  officesData = [];
  userData = { name: "Karin Advokat", title: "Advokat" };
  window.open = vi.fn();
});

describe("GenerateModal — vyer", () => {
  it("renderar rubrik + väljare", async () => {
    await renderModal();
    expect(screen.getByText("Skapa nytt dokument")).toBeInTheDocument();
    expect(screen.getByText("Mall")).toBeInTheDocument();
    expect(screen.getByText(/Mottagare \(0\)/)).toBeInTheDocument();
    expect(screen.getByText("Format")).toBeInTheDocument();
  });

  it("formaten är Word (förvalt) och PDF; inget HTML-val", async () => {
    await renderModal();
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Word" }).checked).toBe(true);
    const pdf = screen.getByRole<HTMLInputElement>("radio", { name: "PDF" });
    expect(pdf.checked).toBe(false);
    fireEvent.click(pdf);
    expect(pdf.checked).toBe(true);
    expect(screen.queryByText(/HTML-fil|via utskrift/)).not.toBeInTheDocument();
  });

  it("motormallarna (faktura, kostnadsräkning) står inte bland mallarna", async () => {
    await renderModal();
    expect(screen.getByRole("option", { name: "Fullmakt" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Byråns faktura" })).not.toBeInTheDocument();
  });

  it("en mall som fortfarande är HTML går inte att välja; raden under väljaren räknar dem (#2410)", async () => {
    await renderModal();
    expect(screen.queryByRole("option", { name: "Allmänt – Brev" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Tabellmall" })).not.toBeInTheDocument();
    expect(screen.getByText("2 mallar är skrivna i HTML och behöver skrivas om i Dokumentmallar.")).toBeInTheDocument();
  });

  it("en HTML-mall ger raden i singular", async () => {
    templatesData = (templatesData ?? []).filter((t) => t.id !== "t-table");
    await renderModal();
    expect(screen.getByText("1 mall är skriven i HTML och behöver skrivas om i Dokumentmallar.")).toBeInTheDocument();
  });

  it("utan HTML-mallar visas ingen rad", async () => {
    templatesData = (templatesData ?? []).filter((t) => t.markup === "LAYOUT" || t.engineKey);
    await renderModal();
    expect(screen.queryByText(/skrivna? i HTML/)).not.toBeInTheDocument();
  });

  it("visar laddtext medan mallar hämtas", async () => {
    templatesLoading = true;
    await renderModal();
    expect(screen.getByText("Laddar mallar…")).toBeInTheDocument();
  });

  it("tom mall-lista → länk till att skapa mall", async () => {
    templatesData = [];
    await renderModal();
    expect(screen.getByText(/Inga mallar skapade/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skapa en mall" })).toBeInTheDocument();
  });

  it("inga kontakter → tomtext i mottagar-pickern", async () => {
    await renderModal({ contacts: [] });
    expect(screen.getByText("Inga parter kopplade till ärendet.")).toBeInTheDocument();
  });
});

describe("GenerateModal — generering", () => {
  it("utan vald mottagare → ETT Word-dokument registreras och sparas med samma id och bytes, och dialogen stängs", async () => {
    const onClose = vi.fn();
    const { fake, invalidate } = await renderModal({ onClose });
    choose("t1");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [doc] = registered(fake);
    expect(registered(fake)).toHaveLength(1);
    expect(doc).toMatchObject({ matterId: "m1", mimeType: DOCX_MIME, fileName: expect.stringMatching(new RegExp(`^Fullmakt ${DAY}\\.docx$`)) });
    expect(String(doc?.id)).toMatch(UUID);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ id: doc?.id, storagePath: doc?.storagePath, fileName: doc?.fileName, mimeType: DOCX_MIME });
    expect(persisted[0]?.bytes.byteLength).toBe(doc?.sizeBytes);
    expect(zipText(persisted[0]?.bytes ?? new Uint8Array(), "word/document.xml")).toContain("Ärende 2026-0001");
    expect(window.open).not.toHaveBeenCalled();
    expect(invalidatedPaths(invalidate)).toEqual(["document.tree {\"matterId\":\"m1\"}"]);
  });

  it("två valda mottagare → ETT dokument per mottagare, med mottagarens namn i filnamnet", async () => {
    const { fake } = await renderModal();
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    expect(screen.getByText(/Mottagare \(2\)/)).toBeInTheDocument();
    choose("t1");
    await waitFor(() => expect(persisted).toHaveLength(2));
    expect(registered(fake).map((d) => d.fileName)).toEqual([
      expect.stringMatching(new RegExp(`^Fullmakt Bob Motpart ${DAY}\\.docx$`)),
      expect.stringMatching(new RegExp(`^Fullmakt Cilla Vittne ${DAY}\\.docx$`)),
    ]);
  });

  it("en vald mottagare: byråns telefon, klientens e-post och mottagarens adress finns i dokumentet (#2118)", async () => {
    await renderModal();
    fireEvent.click(screen.getByRole("checkbox", { name: /Bob Motpart/ }));
    choose("t1");
    await waitFor(() => expect(persisted).toHaveLength(1));
    expect(zipText(persisted[0]?.bytes ?? new Uint8Array(), "word/document.xml")).toContain("08-555 00 · anna@klient.se · Motpartsvägen 9");
  });

  it("PDF ger en riktig PDF med mime application/pdf", async () => {
    const { fake } = await renderModal();
    fireEvent.click(screen.getByRole("radio", { name: "PDF" }));
    choose("t1");
    await waitFor(() => expect(persisted).toHaveLength(1));
    expect(registered(fake)[0]).toMatchObject({ mimeType: "application/pdf", fileName: expect.stringMatching(/\.pdf$/), storagePath: expect.stringMatching(/\.pdf$/) });
    expect(new TextDecoder().decode(persisted[0]?.bytes.slice(0, 5))).toBe("%PDF-");
  });

  it("ett fel i mallen visas med rad och element; inget dokument skapas, inte heller för den första mottagaren", async () => {
    const { fake } = await renderModal();
    fireEvent.click(screen.getByRole("checkbox", { name: /Bob Motpart/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Cilla Vittne/ }));
    choose("t-fel");
    await screen.findByText(/^Rad \d+: <text> får bara innehålla text, <b>, <i>, <u> och <br\/>, inte <rule>\.$/);
    expect(registered(fake)).toEqual([]);
    expect(persisted).toEqual([]);
  });

  it("ärendet utan data → felmeddelande, inget skapas", async () => {
    matterData = null;
    const { fake } = await renderModal();
    choose("t1");
    await screen.findByText("Ärendedata kunde inte laddas.");
    expect(registered(fake)).toEqual([]);
  });

  it("av/på-toggle av mottagare uppdaterar antalet", async () => {
    await renderModal();
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    expect(screen.getByText(/Mottagare \(1\)/)).toBeInTheDocument();
    fireEvent.click(boxes[0]!);
    expect(screen.getByText(/Mottagare \(0\)/)).toBeInTheDocument();
  });

  it("knappen heter Skapar… och är avstängd medan dokumentet skapas (#2385)", async () => {
    registerAnswer = () => new Promise(() => {});
    await renderModal();
    choose("t1");
    const pending = await screen.findByRole("button", { name: "Skapar…" });
    expect(pending).toBeDisabled();
  });
});
