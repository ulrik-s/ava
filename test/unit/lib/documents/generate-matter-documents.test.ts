/**
 * `generateMatterDocuments` (#2409): mallen kompileras inte strikt, byråns
 * logga och sigill följer med som bilder, och alla dokument ritas innan
 * något registreras eller sparas.
 */
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { generateMatterDocuments, type GenerateMatterDocumentsArgs } from "@/lib/client/documents/generate-matter-documents";
import { arendedokument, stycke } from "@/lib/shared/documents/templates/arendedokument";
import { asId } from "@/lib/shared/schemas/ids";
import { readZip, zipText } from "../../../helpers/docx-zip";
import { TINY_PNG } from "../../../helpers/tiny-images";

const persisted: Array<{ id: string; bytes: Uint8Array }> = [];
vi.mock("@/lib/client/demo/persist-generated-doc", () => ({
  persistGeneratedDoc: (doc: { id: string; bytes: Uint8Array }): Promise<void> => { persisted.push(doc); return Promise.resolve(); },
}));

const NOW = new Date("2026-06-15T10:00:00Z");
const registered: unknown[] = [];

function args(kropp: string, over: Partial<GenerateMatterDocumentsArgs> = {}): GenerateMatterDocumentsArgs {
  return {
    template: { name: "Brev", content: arendedokument("Brev", kropp), engineKey: null, markup: "LAYOUT" },
    format: "docx", recipientIds: [], matterId: asId<"MatterId">("m1"), now: NOW,
    register: { mutateAsync: (input) => { registered.push(input); return Promise.resolve(); } },
    data: {
      matter: {
        id: asId<"MatterId">("m1"), matterNumber: "2026-0001", title: "Tvist", matterType: "Tvistemål", status: "ACTIVE", createdAt: "2026-01-10",
        contacts: [
          { contactId: asId<"ContactId">("c1"), role: "MOTPART", contact: { name: "Bo Berg", address: "Lillgatan 2" } },
          { contactId: asId<"ContactId">("c2"), role: "VITTNE", contact: { name: "Cilla Vittne" } },
        ],
      },
      organization: { name: "Byrå AB", logo: TINY_PNG, footerSeal: TINY_PNG },
    },
    ...over,
  };
}

beforeEach(() => {
  persisted.length = 0;
  registered.length = 0;
});

describe("generateMatterDocuments", () => {
  it("kompilerar inte strikt: en uppgift som saknas blir tom text", async () => {
    await generateMatterDocuments(args(stycke("Till: [{{recipient.name}}] [{{klient.name}}]")));
    expect(zipText(persisted[0]?.bytes ?? new Uint8Array(), "word/document.xml")).toContain("Till: [] []");
  });

  it("byråns logga och sigill följer med som bilder; filnamnet har mottagaren och dagen", async () => {
    const count = await generateMatterDocuments(args(stycke("x"), { recipientIds: [asId<"ContactId">("c1")] }));
    expect(count).toBe(1);
    expect([...readZip(persisted[0]?.bytes ?? new Uint8Array()).keys()].filter((n) => n.startsWith("word/media/"))).not.toHaveLength(0);
    expect(registered).toEqual([expect.objectContaining({ fileName: "Brev Bo Berg 2026-06-15.docx" })]);
  });

  it("ritar alla dokument innan något sparas: ett fel för den andra mottagaren sparar inte heller den första", async () => {
    // Den första mottagaren har en adress och ritas; den andra saknar den och ger ett fel i mallen.
    const kropp = `{{#if recipient.address}}${stycke("ok")}{{else}}<text><rule/></text>{{/if}}`;
    const recipientIds = [asId<"ContactId">("c1"), asId<"ContactId">("c2")];
    await expect(generateMatterDocuments(args(kropp, { recipientIds }))).rejects.toThrow(/inte <rule>/);
    expect(registered).toEqual([]);
    expect(persisted).toEqual([]);
  });
});
