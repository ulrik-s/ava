/**
 * Körningar (`w:r`) och styckets egenskaper (`w:pPr`) i WordprocessingML
 * (#2406). Texten skrivs med full Unicode och escapas för XML. Sidnumrens
 * platshållare blir fälten `PAGE` och `NUMPAGES` i sidhuvud och sidfot, och är
 * ett fel i huvudflödet (som i PDF:en).
 */

import type { FontFamily, LayoutAlign, TextMarks, TextStyle } from "@/lib/shared/documents/layout-ast";
import { assertBodyText } from "@/lib/shared/documents/layout-rules";
import { PAGE_COUNT_TOKEN, PAGE_NUMBER_TOKEN } from "@/lib/shared/documents/template-source";
import type { DocxFrame, TextPlace } from "./context";
import { halfPoints, hexColor, twips } from "./units";
import { xmlText } from "./xml";

/** Teckensnittet i Word per familj; `sans` är Arial också i ett Times-dokument. */
const FONT_NAMES: Readonly<Record<FontFamily, string>> = { times: "Times New Roman", helvetica: "Arial" };
const SANS_FONT = "Arial";

/** Fälten sidnumrens platshållare blir. */
const FIELDS = new Map<string, string>([[PAGE_NUMBER_TOKEN, "PAGE"], [PAGE_COUNT_TOKEN, "NUMPAGES"]]);
/** Delar texten i sidnummer, radbrytningar (`<br/>`, #2408) och text. */
const RUN_SPLIT = new RegExp(`(${PAGE_NUMBER_TOKEN}|${PAGE_COUNT_TOKEN}|\n)`);

/** Ingen markering: en cell, eller en text utan `<b>`, `<i>` och `<u>`. */
export const NO_MARKS: TextMarks = { underline: false, bold: false, italic: false };

/** Körningens egenskaper (`w:rPr`): teckensnitt, fet/kursiv (stilen eller delen), färg, storlek och understrykning. */
export function runProps(family: FontFamily, style: TextStyle, marks: TextMarks): string {
  const font = style.font === "sans" ? SANS_FONT : FONT_NAMES[family];
  const size = halfPoints(style.size);
  return [
    "<w:rPr>",
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/>`,
    style.font === "bold" || marks.bold ? "<w:b/><w:bCs/>" : "",
    style.font === "italic" || marks.italic ? "<w:i/><w:iCs/>" : "",
    `<w:color w:val="${hexColor(style.color)}"/>`,
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    marks.underline ? '<w:u w:val="single"/>' : "",
    "</w:rPr>",
  ].join("");
}

function runXml(part: string, rPr: string): string {
  if (part === "\n") return `<w:r>${rPr}<w:br/></w:r>`;
  const field = FIELDS.get(part);
  // Fältet visar "1" tills Word räknar om det (vid öppning och utskrift).
  if (field) return `<w:fldSimple w:instr=" ${field} "><w:r>${rPr}<w:t>1</w:t></w:r></w:fldSimple>`;
  // `xml:space="preserve"` — annars äter Word inledande/avslutande blanksteg.
  return `<w:r>${rPr}<w:t xml:space="preserve">${xmlText(part)}</w:t></w:r>`;
}

/** Texten som körningar med egenskaperna `rPr`; sidnumren blir fält i sidhuvud och sidfot, `\n` en radbrytning. */
export function runsXml(text: string, rPr: string, place: TextPlace): string {
  if (place === "body") assertBodyText(text);
  return text.split(RUN_SPLIT).filter((part) => part !== "").map((part) => runXml(part, rPr)).join("");
}

/** Radavståndet: `exact` = precis `leading`, `atLeast` = minst (texten klipps aldrig). */
export interface LineSpacing {
  pt: number;
  rule: "exact" | "atLeast";
}

/** Ett styckes egenskaper. Mått i pt. */
export interface ParagraphProps {
  keepNext?: boolean;
  frame?: DocxFrame | undefined;
  /** Underkantlinjen (`w:pBdr`), färdig XML. */
  border?: string;
  before: number;
  after: number;
  line?: LineSpacing;
  indentLeft?: number;
  indentRight?: number;
  align?: LayoutAlign;
}

/** En ram förankrad i sidan; stycken med samma ram hamnar i samma ram i Word. Löptexten flyttas inte. */
function framePr(frame: DocxFrame): string {
  return `<w:framePr w:w="${twips(frame.width)}" w:wrap="none" w:hAnchor="page" w:vAnchor="page" w:x="${twips(frame.x)}" w:y="${twips(frame.top)}"/>`;
}

function spacing(p: ParagraphProps): string {
  const line = p.line ? ` w:line="${twips(p.line.pt)}" w:lineRule="${p.line.rule}"` : "";
  return `<w:spacing w:before="${twips(p.before)}" w:after="${twips(p.after)}"${line}/>`;
}

function indent(p: ParagraphProps): string {
  const left = p.indentLeft ?? 0;
  const right = p.indentRight ?? 0;
  if (left <= 0 && right <= 0) return "";
  return `<w:ind w:left="${twips(Math.max(0, left))}" w:right="${twips(Math.max(0, right))}"/>`;
}

/** `w:pPr` i schemats ordning: keepNext, framePr, pBdr, spacing, ind, jc. */
export function paragraphProps(p: ParagraphProps): string {
  return [
    "<w:pPr>",
    p.keepNext === true ? "<w:keepNext/>" : "",
    p.frame ? framePr(p.frame) : "",
    p.border ?? "",
    spacing(p),
    indent(p),
    p.align ? `<w:jc w:val="${p.align}"/>` : "",
    "</w:pPr>",
  ].join("");
}
