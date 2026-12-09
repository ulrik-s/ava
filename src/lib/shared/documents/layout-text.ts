/**
 * `<text>`s innehåll i layoutspråket (ADR 0042, tillägg #2255 och #2408):
 * löptext med feta, kursiva och understrukna delar och radbrytningar,
 *
 *   <text>Ange <u>endast <b>fakturanummer</b></u> vid betalning.<br/>Tack!</text>
 *
 * `<b>`, `<i>` och `<u>` har inga attribut och får nästlas i varandra men inte
 * i sig själva. `<br/>` är tomt. Blanktecken komprimeras som i HTML — också
 * över gränsen mellan delarna, så "Ange <u>endast</u>" ger delarna "Ange " och
 * "endast" (mellanslaget stryks inte under). En radbrytning står som `\n` i
 * texten, utan blanktecken före eller efter.
 */

import type { TextMarks, TextSpan } from "./layout-ast";
import { ATTRS, attrsOf } from "./layout-attrs";
import { LayoutError, type MarkupElement, type MarkupNode } from "./markup-parser";

/** Elementen som markerar en del, och markeringen de sätter. */
const MARKS = { b: "bold", i: "italic", u: "underline" } as const satisfies Record<string, keyof TextMarks>;

function isMark(name: string): name is keyof typeof MARKS {
  return Object.hasOwn(MARKS, name);
}

const PLAIN: TextMarks = { underline: false, bold: false, italic: false };

/** En del före komprimeringen; `br` = en radbrytning. */
type RawSpan = TextSpan & { br: boolean };

function rawBreak(el: MarkupElement): RawSpan {
  attrsOf(ATTRS.br, el);
  if (el.children.length > 0) throw new LayoutError(`Rad ${el.line}: <br/> ska vara tomt.`);
  return { text: "\n", ...PLAIN, br: true };
}

/** Delarna i en nod, med markeringarna från elementen runt den. */
function rawSpans(node: MarkupNode, parent: MarkupElement, marks: TextMarks): RawSpan[] {
  if (node.kind === "text") return [{ text: node.text, ...marks, br: false }];
  if (node.name === "br") return [rawBreak(node)];
  if (!isMark(node.name)) throw new LayoutError(`Rad ${node.line}: <${parent.name}> får bara innehålla text, <b>, <i>, <u> och <br/>, inte <${node.name}>.`);
  const mark = MARKS[node.name];
  if (marks[mark]) throw new LayoutError(`Rad ${node.line}: <${node.name}> får inte ligga i ett annat <${node.name}>.`);
  attrsOf(ATTRS[node.name], node);
  const inner = { ...marks, [mark]: true };
  return node.children.flatMap((c) => rawSpans(c, node, inner));
}

function sameMarks(a: TextMarks, b: TextMarks): boolean {
  return a.underline === b.underline && a.bold === b.bold && a.italic === b.italic;
}

/** Lägg till en del; slå ihop med föregående om markeringen är densamma. */
function push(out: TextSpan[], span: TextSpan): void {
  const last = out.at(-1);
  if (last && sameMarks(last, span)) last.text += span.text;
  else out.push({ ...span });
}

/** Ta bort det avslutande mellanslaget (och en del som då blir tom). */
function trimEnd(spans: TextSpan[]): TextSpan[] {
  const last = spans.at(-1);
  if (!last?.text.endsWith(" ")) return spans;
  const text = last.text.slice(0, -1);
  return text === "" ? spans.slice(0, -1) : [...spans.slice(0, -1), { ...last, text }];
}

/** En dels text: `text` utan markeringen `br`. */
function spanOf({ br: _br, ...span }: RawSpan, text: string): TextSpan {
  return { ...span, text };
}

/** Komprimera blanktecken över delarna, och trimma början, slut och runt radbrytningar. */
function collapse(raw: readonly RawSpan[]): TextSpan[] {
  let out: TextSpan[] = [];
  let afterSpace = true;
  for (const span of raw) {
    if (span.br) {
      out = trimEnd(out);
      push(out, spanOf(span, "\n"));
      afterSpace = true;
      continue;
    }
    const squeezed = span.text.replace(/\s+/g, " ");
    const text: string = afterSpace && squeezed.startsWith(" ") ? squeezed.slice(1) : squeezed;
    if (text === "") continue;
    afterSpace = text.endsWith(" ");
    push(out, spanOf(span, text));
  }
  return out;
}

/** `<text>`s delar — minst en (tom text ger en tom del). */
export function textSpans(el: MarkupElement): TextSpan[] {
  const spans = trimEnd(collapse(el.children.flatMap((c) => rawSpans(c, el, PLAIN))));
  return spans.length > 0 ? spans : [{ text: "", ...PLAIN }];
}
