/**
 * Omvandlaren från en HTML-mall till layoutspråket (ADR 0042, beslut 4,
 * #2408). Byråernas dokumentmallar är skrivna i HTML; det här gör om det de
 * använder till layoutspråket, så att motorn kan rita dem till Word och PDF:
 *
 * - `h1` → `rubrik1`, `h2` → `rubrik2`, `h3`–`h6` → `rubrik3`; `p` och `div`
 *   → stycken; text utanför ett stycke blir ett eget stycke.
 * - `strong`/`b` → `<b>`, `em`/`i` → `<i>`, `u` → `<u>`, `br` → `<br/>`;
 *   `span` och `a` blir bara sin text. Attributen tas bort.
 * - `ul`/`ol`/`li` → indragna stycken med • eller löpnummer, nästlade listor
 *   längre in. En numrerad lista med ett Handlebars-block görs inte om
 *   (numren skulle bli fel).
 * - Handlebars-uttrycken står kvar, också blocken mellan och inne i element;
 *   `{{{x}}}` blir `{{x}}` (motorn escapar).
 *
 * Allt annat (tabell, bild, `style`, `script`, okänt element …) gör att mallen
 * inte görs om, liksom ett Handlebars-block som börjar och slutar i olika
 * element. Resultatet byggs bara av element ur vitlistan.
 */

import type { DocumentEngineKey, TemplateMarkup } from "@/lib/shared/schemas/enums";
import { parseHtmlTemplate, TreeError, type HtmlElement, type HtmlNode } from "./html-template-tree";
import { templateMarkup } from "./template-source";
import { arendedokument, rubrik, stycke } from "./templates/arendedokument";

/** Omvandlingens svar: layoutmarkeringen, eller orsaken (på svenska, utan mallens innehåll). */
export type HtmlConversion = { ok: true; markup: string } | { ok: false; reason: string };

const HEADINGS: Readonly<Record<string, 1 | 2 | 3>> = { h1: 1, h2: 2, h3: 3, h4: 3, h5: 3, h6: 3 };
const INLINE_MARKS: Readonly<Record<string, "b" | "i" | "u">> = { strong: "b", b: "b", em: "i", i: "i", u: "u" };
const INLINE_TEXT = new Set(["span", "a"]);
const CONTAINERS = new Set(["div", "body", "html"]);
const LISTS = new Set(["ul", "ol"]);
/** Blockelementen: de kan inte stå inne i en textrad. */
const BLOCKS = new Set(["p", "li", ...Object.keys(HEADINGS), ...CONTAINERS, ...LISTS]);
/** Indraget per listnivå (pt). */
const LIST_INDENT = 18;

/** Ett element som inte kan göras om. */
class ConversionError extends Error {}

const unsupported = (name: string): ConversionError => new ConversionError(`Mallen innehåller <${name}>, som inte kan göras om till layoutspråket.`);

/** Escapa text för layoutspråket; `{` och `}` som entiteter, så att texten aldrig blir ett Handlebars-uttryck. */
function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("{", "&#123;").replaceAll("}", "&#125;");
}

const isBlank = (node: HtmlNode): boolean => node.kind === "text" && node.text.trim() === "";

function isInline(node: HtmlNode): boolean {
  if (node.kind === "text") return true;
  if (node.kind === "handlebars") return !node.block;
  return node.name === "br" || node.name in INLINE_MARKS || INLINE_TEXT.has(node.name);
}

/** Ett elements text med markeringen; en markering inne i samma markering skrivs inte två gånger. */
function inlineElement(el: HtmlElement, open: ReadonlySet<string>): string {
  if (el.name === "br") return "<br/>";
  if (INLINE_TEXT.has(el.name)) return inline(el.children, open);
  const mark = INLINE_MARKS[el.name];
  if (mark === undefined) throw BLOCKS.has(el.name) ? new ConversionError(`<${el.name}> kan inte stå inne i en textrad.`) : unsupported(el.name);
  if (open.has(mark)) return inline(el.children, open);
  return `<${mark}>${inline(el.children, new Set([...open, mark]))}</${mark}>`;
}

/** Radens innehåll i layoutspråket: text, markering och Handlebars. */
function inline(nodes: readonly HtmlNode[], open: ReadonlySet<string> = new Set()): string {
  return nodes.map((n) => {
    if (n.kind === "text") return escapeText(n.text);
    return n.kind === "handlebars" ? n.text : inlineElement(n, open);
  }).join("");
}

/** Hur ett stycke skrivs: vanligt, eller en listpunkt med markör och indrag. */
type Paragraph = (content: string) => string;

/** Gör om blocknivån: stycken, rubriker, listor och Handlebars-block. */
class BlockWriter {
  private readonly out: string[] = [];
  private pending: HtmlNode[] = [];

  constructor(private readonly paragraph: Paragraph, private readonly depth: number) {}

  write(nodes: readonly HtmlNode[]): string[] {
    for (const node of nodes) this.node(node);
    this.flush();
    return this.out;
  }

  private node(node: HtmlNode): void {
    if (isInline(node)) {
      this.pending.push(node);
      return;
    }
    this.flush();
    if (node.kind === "handlebars") this.out.push(node.text);
    else if (node.kind === "element") this.element(node);
  }

  private element(el: HtmlElement): void {
    const level = HEADINGS[el.name];
    if (level !== undefined) this.out.push(rubrik(inline(el.children), level));
    else if (el.name === "p") this.out.push(this.paragraph(inline(el.children)));
    else if (CONTAINERS.has(el.name)) this.out.push(...new BlockWriter(this.paragraph, this.depth).write(el.children));
    else if (LISTS.has(el.name)) this.out.push(...list(el, this.depth + 1));
    else throw el.name === "li" ? new ConversionError("<li> står utanför en lista.") : unsupported(el.name);
  }

  /** Lösa radinnehåll blir ett eget stycke (blanktecken mellan blocken tas bort). */
  private flush(): void {
    const nodes = this.pending;
    this.pending = [];
    if (nodes.every(isBlank)) return;
    this.out.push(this.paragraph(inline(nodes)));
  }
}

/** Listpunktens stycken: markören före det första, alla indragna efter nivån. */
function listParagraph(marker: string, depth: number): Paragraph {
  let first = true;
  return (content) => {
    const text = first ? `${marker} ${content.trimStart()}` : content;
    first = false;
    return stycke(text, LIST_INDENT * depth);
  };
}

/** En lista under omvandling: sorten, nivån och nästa löpnummer. */
interface ListState {
  numbered: boolean;
  depth: number;
  number: number;
}

const isListItem = (node: HtmlNode): node is HtmlElement => node.kind === "element" && node.name === "li";

function notAListItem(state: ListState): ConversionError {
  return new ConversionError(state.numbered ? "En numrerad lista (<ol>) får bara innehålla <li>, inga block." : "En lista får bara innehålla <li>.");
}

/** Ett barn i en lista: en `li`, blanktecken eller (i en punktlista) ett Handlebars-block. */
function listChild(child: HtmlNode, state: ListState): string[] {
  if (isBlank(child)) return [];
  if (child.kind === "handlebars" && child.block && !state.numbered) return [child.text];
  if (!isListItem(child)) throw notAListItem(state);
  state.number += 1;
  const marker = state.numbered ? `${state.number}.` : "•";
  return new BlockWriter(listParagraph(marker, state.depth), state.depth).write(child.children);
}

/** `ul`/`ol`: varje `li` som stycken; Handlebars-block mellan punkterna står kvar. */
function list(el: HtmlElement, depth: number): string[] {
  const state: ListState = { numbered: el.name === "ol", depth, number: 0 };
  return el.children.flatMap((child) => listChild(child, state));
}

/** Gör om en HTML-malls innehåll till layoutspråkets flöde (kroppen i `arendedokument`). */
export function htmlTemplateToLayout(html: string): HtmlConversion {
  try {
    return { ok: true, markup: new BlockWriter((content) => stycke(content), 0).write(parseHtmlTemplate(html).children).join("\n") };
  } catch (error) {
    if (error instanceof ConversionError || error instanceof TreeError) return { ok: false, reason: error.message };
    throw error;
  }
}

/** Mallens namn som attributvärde i layoutspråket. */
function escapeName(name: string): string {
  return escapeText(name).replaceAll('"', "&quot;");
}

/** En HTML-mall som ett helt ärendedokument: skelettet `arendedokument` runt den omgjorda kroppen. */
export function layoutTemplateFromHtml(name: string, html: string): HtmlConversion {
  const body = htmlTemplateToLayout(html);
  return body.ok ? { ok: true, markup: arendedokument(escapeName(name), body.markup) } : body;
}

/** En sparad mall, så långt omvandlingen behöver den. */
export interface StoredTemplate {
  name: string;
  content: string;
  engineKey?: DocumentEngineKey | null | undefined;
  markup?: TemplateMarkup | null | undefined;
}

/** En sparad mall i layoutspråket (#2410): som den är, eller omgjord ur HTML. */
export function storedTemplateAsLayout(template: StoredTemplate): HtmlConversion {
  if (templateMarkup(template) === "LAYOUT") return { ok: true, markup: template.content };
  return layoutTemplateFromHtml(template.name, template.content);
}

/** "Skriven i HTML och kunde inte göras om automatiskt (orsak)." i Dokumentmallar (#2410). */
export function notConvertedText(reason: string): string {
  return `Skriven i HTML och kunde inte göras om automatiskt (${reason.replace(/\.$/, "")}).`;
}
