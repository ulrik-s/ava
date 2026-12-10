"use client";

/**
 * "Skapa nytt dokument" ur dokumentmotorn (#2409, ADR 0042, beslut 4): ett
 * ärendedokument i Word eller PDF per vald mottagare (ett utan mottagare om
 * ingen är vald), med byråns brevhuvud och sidfot. Samma väg som
 * kostnadsräkningen (`generate-kr-doc.ts`): motor → bytes → `uuidv7` →
 * `document.register` → `persistGeneratedDoc`, så att innehållet når servern
 * genom uppladdningskön.
 *
 * Alla dokument ritas innan något sparas: ett fel i mallen (`LayoutError` med
 * rad och element) skapar inget dokument. Mallen är i layoutspråket: en mall
 * som fortfarande är HTML går inte att välja i dialogen (#2410).
 */

import type { RegisterMut } from "@/lib/client/kostnadsrakning/generate-faktura-doc";
import type { BuildTemplateContextInput } from "@/lib/client/templates/build-template-context";
import { buildMatterDocumentView, type MatterDocumentView } from "@/lib/client/templates/matter-document-view";
import { asId, type ContactId, type MatterId } from "@/lib/shared/schemas/ids";
import type { DocumentTemplate } from "@/lib/shared/schemas/misc";
import { uuidv7 } from "@/lib/shared/uuid";
import { arendedokumentInput } from "./arendedokument-input";
import { renderDocumentPdf, type RenderDocumentInput } from "./render-document";
import { renderDocumentDocx } from "./render-document-docx";

/** Formaten dialogen erbjuder: Word (förvalt) och PDF. */
export type MatterDocumentFormat = "docx" | "pdf";

interface FormatSpec {
  mimeType: string;
  render: (input: RenderDocumentInput) => Promise<Uint8Array>;
}

const FORMATS: Readonly<Record<MatterDocumentFormat, FormatSpec>> = {
  docx: { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", render: (input) => Promise.resolve(renderDocumentDocx(input)) },
  pdf: { mimeType: "application/pdf", render: renderDocumentPdf },
};

/** Mallen dokumenten skapas ur (`documentTemplate.getById`). */
export type MatterDocumentTemplate = Pick<DocumentTemplate, "name" | "content">;

/** Det dokumenten skapas ur. */
export interface GenerateMatterDocumentsArgs {
  template: MatterDocumentTemplate;
  format: MatterDocumentFormat;
  recipientIds: readonly ContactId[];
  /** Ärendets, byråns och användarens data, som för HTML-mallarna. */
  data: Omit<BuildTemplateContextInput, "recipientId" | "now">;
  matterId: MatterId;
  register: RegisterMut;
  /** Dokumentens datum; nu om det utelämnas. */
  now?: Date;
}

/** `<mall> <mottagare> <datum>.<format>`, utan mottagare `<mall> <datum>.<format>`. */
function fileNameOf(template: MatterDocumentTemplate, view: MatterDocumentView, format: MatterDocumentFormat): string {
  const recipient = view.recipient ? ` ${view.recipient.name}` : "";
  return `${template.name}${recipient} ${view.today}.${format}`;
}

interface RenderedDocument {
  fileName: string;
  bytes: Uint8Array;
}

/** Skapa ärendets dokument ur mallen. Kastar (och sparar inget) om något dokument inte går att rita. Returnerar antalet. */
export async function generateMatterDocuments(args: GenerateMatterDocumentsArgs): Promise<number> {
  const { template, format, matterId, register } = args;
  const now = args.now ?? new Date();
  const spec = FORMATS[format];
  const recipients: Array<ContactId | null> = args.recipientIds.length > 0 ? [...args.recipientIds] : [null];
  const rendered: RenderedDocument[] = [];
  for (const recipientId of recipients) {
    const view = buildMatterDocumentView({ ...args.data, recipientId, now });
    rendered.push({ fileName: fileNameOf(template, view, format), bytes: await spec.render(arendedokumentInput(template.content, view, now, false)) });
  }
  const { persistGeneratedDoc } = await import("@/lib/client/demo/persist-generated-doc");
  for (const { fileName, bytes } of rendered) {
    // uuid — servern lagrar bara uuid-nycklade rader (dataförlusten 2026-09-23).
    const id = uuidv7(now.getTime());
    const storagePath = `documents/content/${id}.${format}`;
    await register.mutateAsync({ id: asId<"DocumentId">(id), matterId, fileName, mimeType: spec.mimeType, sizeBytes: bytes.byteLength, storagePath });
    await persistGeneratedDoc({ id, storagePath, fileName, mimeType: spec.mimeType, bytes });
  }
  return rendered.length;
}
