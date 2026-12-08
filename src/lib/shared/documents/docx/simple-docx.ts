/**
 * Seedens fasta DOCX (#970): rubrik, underrubrik och brödtext, med direkt
 * formatering (fet + storlek på körningarna) i stället för namngivna stilar.
 * Flyttad ur `tooling/scripts/docx.ts` (#2406) så att det finns en skrivare;
 * filen blir byte för byte densamma som förut.
 *
 * En .docx är en ZIP med tre delar: `[Content_Types].xml` (vad filerna
 * innehåller), `_rels/.rels` (var huvuddokumentet ligger) och
 * `word/document.xml` (innehållet).
 */

import { escapeXml, XML_HEAD } from "./xml";
import { zipStore } from "./zip";

const CONTENT_TYPES = `${XML_HEAD}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const ROOT_RELS = `${XML_HEAD}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

/** Ett stycke. `sizeHalfPoints`: Word mäter i halva punkter (28 = 14 pt). */
export interface DocxParagraph {
  text: string;
  bold?: boolean;
  /** Utelämnad → dokumentets standardstorlek. */
  sizeHalfPoints?: number;
}

function paragraphXml(p: DocxParagraph): string {
  const props = [
    p.bold === true ? "<w:b/>" : "",
    p.sizeHalfPoints === undefined ? "" : `<w:sz w:val="${p.sizeHalfPoints}"/><w:szCs w:val="${p.sizeHalfPoints}"/>`,
  ].join("");
  const rPr = props === "" ? "" : `<w:rPr>${props}</w:rPr>`;
  // `xml:space="preserve"` — annars äter Word inledande/avslutande blanksteg.
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(p.text)}</w:t></w:r></w:p>`;
}

/** `word/document.xml` för styckena. */
export function documentXml(paragraphs: readonly DocxParagraph[]): string {
  return `${XML_HEAD}
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${paragraphs.map(paragraphXml).join("")}<w:sectPr/></w:body>
</w:document>`;
}

/** Bygg en .docx av stycken. Returnerar filens bytes. */
export function buildDocx(paragraphs: readonly DocxParagraph[]): Uint8Array {
  return zipStore([
    { name: "[Content_Types].xml", content: CONTENT_TYPES },
    { name: "_rels/.rels", content: ROOT_RELS },
    { name: "word/document.xml", content: documentXml(paragraphs) },
  ]);
}

/** Seed-dokumentets standardform: rubrik, underrubrik, brödtext. */
export function buildSimpleDocx(a: { title: string; heading: string; body: string }): Uint8Array {
  return buildDocx([
    { text: a.title, bold: true, sizeHalfPoints: 36 },   // 18 pt
    { text: a.heading, bold: true, sizeHalfPoints: 24 }, // 12 pt
    { text: a.body },
  ]);
}
