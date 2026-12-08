/**
 * `drawLayoutDocx` — dokumentmotorns andra utdata (ADR 0042, tillägget för
 * #2406): ett validerat layoutträd blir en .docx. Ren TS utan DOM och pdf-lib,
 * så den körs i webbläsaren (offline) och i bun.
 *
 * Word-dokumentet är en redigerbar start, inte en kopia av PDF:en: löptexten
 * blir stycken och tabeller, de fritt placerade delarna ramar på sina platser,
 * och Word bryter sidorna själv. Samma indata ger samma bytes: ZIP-posternas
 * tid är fast och `docProps/core.xml` dateras med dokumentets datum (#2313).
 */

import type { LayoutDocument } from "@/lib/shared/documents/layout-ast";
import type { LayoutImages } from "@/lib/shared/documents/layout-rules";
import { bandParts, hasTitlePage, type BandPart } from "./bands";
import type { DocxCtx } from "./context";
import { firstAscent, flowXml } from "./flow";
import { EMPTY_PARAGRAPH } from "./paragraphs";
import { DocxMedia, DocxRels, REL_TYPES } from "./rels";
import { twips } from "./units";
import { WORD_NAMESPACES, xmlText, XML_HEAD } from "./xml";
import { zipStore, type ZipFile } from "./zip";

const WORD_ML = "application/vnd.openxmlformats-officedocument.wordprocessingml";

/** Dokumentets skapare i metadatan, som PDF:ens tillverkare. */
const CREATOR = "AVA";

function contentTypes(parts: readonly BandPart[]): string {
  const overrides = [
    `<Override PartName="/word/document.xml" ContentType="${WORD_ML}.document.main+xml"/>`,
    ...parts.map((p) => `<Override PartName="/word/${p.name}" ContentType="${WORD_ML}.${p.kind}+xml"/>`),
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
  ];
  return `${XML_HEAD}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Default Extension="jpeg" ContentType="image/jpeg"/>
${overrides.join("\n")}
</Types>`;
}

function rootRels(): string {
  const rels = new DocxRels();
  rels.add(REL_TYPES.officeDocument, "word/document.xml");
  rels.add(REL_TYPES.coreProperties, "docProps/core.xml");
  return rels.xml();
}

/** W3CDTF utan millisekunder, som Word skriver. */
function w3cdtf(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function coreXml(layout: LayoutDocument, date: Date): string {
  const when = `xsi:type="dcterms:W3CDTF">${w3cdtf(date)}`;
  return `${XML_HEAD}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(layout.title)}</dc:title><dc:subject>${xmlText(layout.subject)}</dc:subject><dc:creator>${CREATOR}</dc:creator><dcterms:created ${when}</dcterms:created><dcterms:modified ${when}</dcterms:modified></cp:coreProperties>`;
}

/** `w:sectPr`: delarnas referenser, sidans mått och marginaler; överkanten så att första baslinjen hamnar som i PDF:en. */
function sectionXml(layout: LayoutDocument, refs: readonly string[]): string {
  const { margins } = layout;
  const top = Math.max(0, margins.top - firstAscent(layout.body));
  return [
    "<w:sectPr>", ...refs,
    `<w:pgSz w:w="${twips(layout.width)}" w:h="${twips(layout.height)}"/>`,
    `<w:pgMar w:top="${twips(top)}" w:right="${twips(margins.right)}" w:bottom="${twips(margins.bottom)}" w:left="${twips(margins.left)}" w:header="0" w:footer="0" w:gutter="0"/>`,
    hasTitlePage(layout) ? "<w:titlePg/>" : "",
    "</w:sectPr>",
  ].join("");
}

function partXml(root: "document" | "hdr" | "ftr", inner: string): string {
  return `${XML_HEAD}\n<w:${root} ${WORD_NAMESPACES}>${inner}</w:${root}>`;
}

/** En dels relationsfil, när delen har några. */
function relsFile(name: string, rels: DocxRels): ZipFile[] {
  return rels.empty ? [] : [{ name: `word/_rels/${name}.rels`, content: rels.xml() }];
}

/** Rita ett validerat layoutträd till .docx-bytes. Bilderna och datumet som för PDF:en. */
export function drawLayoutDocx(layout: LayoutDocument, images: LayoutImages, date: Date): Uint8Array {
  const media = new DocxMedia();
  const rels = new DocxRels();
  const width = layout.width - layout.margins.left - layout.margins.right;
  const ctx: DocxCtx = { family: layout.fontFamily, images, media, rels, place: "body", width, frame: undefined, spacing: { pending: 0 } };
  const body = flowXml(ctx, layout.body);
  const parts = bandParts({ ...ctx, place: "band" }, layout);
  const refs = parts.map((p) => `<w:${p.kind}Reference w:type="${p.type}" r:id="${rels.add(REL_TYPES[p.kind], p.name)}"/>`);
  const document = partXml("document", `<w:body>${body}${body.endsWith("</w:p>") ? "" : EMPTY_PARAGRAPH}${sectionXml(layout, refs)}</w:body>`);
  return zipStore([
    { name: "[Content_Types].xml", content: contentTypes(parts) },
    { name: "_rels/.rels", content: rootRels() },
    { name: "docProps/core.xml", content: coreXml(layout, date) },
    { name: "word/document.xml", content: document },
    { name: "word/_rels/document.xml.rels", content: rels.xml() },
    ...parts.flatMap((p) => [{ name: `word/${p.name}`, content: partXml(p.kind === "header" ? "hdr" : "ftr", p.body) }, ...relsFile(p.name, p.rels)]),
    ...media.list().map((m) => ({ name: `word/${m.path}`, content: m.bytes })),
  ]);
}
