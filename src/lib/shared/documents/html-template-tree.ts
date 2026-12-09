/**
 * HTML-mallarnas träd för omvandlingen till layoutspråket (ADR 0042, beslut 4,
 * #2408): element, text och Handlebars-uttryck. Ingen HTML-tolk från npm: en
 * liten tolk som bara klarar välformad HTML (plus `<br>` utan `/`). Det som
 * inte går att tolka blir ett `TreeError` med en orsak på svenska, utan mallens
 * innehåll.
 */

/** Ett HTML-element med sina barn; attributen tas bort. */
export interface HtmlElement {
  kind: "element";
  name: string;
  children: HtmlNode[];
}

/** Text, med entiteterna avkodade. */
export interface HtmlText {
  kind: "text";
  text: string;
}

/** Ett Handlebars-uttryck som det står (`{{{x}}}` skrivet som `{{x}}`). `block` = `{{#…}}`, `{{else}}`, `{{/…}}`. */
export interface HtmlHandlebars {
  kind: "handlebars";
  text: string;
  block: boolean;
}

/** En nod i HTML-mallens träd. */
export type HtmlNode = HtmlElement | HtmlText | HtmlHandlebars;

/** En HTML-mall som inte går att göra om; meddelandet är orsaken. */
export class TreeError extends Error {
  override readonly name = "TreeError";
}

/** Element som aldrig har innehåll. */
const VOID = new Set(["br"]);

const NAMED: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aring: "å", auml: "ä", ouml: "ö", Aring: "Å", Auml: "Ä", Ouml: "Ö", eacute: "é", Eacute: "É", uuml: "ü", Uuml: "Ü",
  ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»", sect: "§", copy: "©", euro: "€",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•",
};

function entity(whole: string, body: string): string {
  const named = NAMED[body];
  if (named !== undefined) return named;
  const code = body.startsWith("#x") || body.startsWith("#X") ? Number.parseInt(body.slice(2), 16) : body.startsWith("#") ? Number.parseInt(body.slice(1), 10) : Number.NaN;
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

/** Avkoda HTML-entiteterna; en okänd står kvar som text. */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, entity);
}

/** En token: Handlebars (`{{{…}}}`, `{{…}}`) | kommentar | doctype | sluttagg | starttagg | text | ett ensamt tecken. */
const TOKEN = /\{\{\{([\s\S]*?)\}\}\}|\{\{[\s\S]*?\}\}|<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][a-zA-Z0-9]*)\s*>|<([a-zA-Z][a-zA-Z0-9]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>|[^<{]+|[<{]/gi;
const BLOCK_HANDLEBARS = /^\{\{~?\s*(?:[#/^]|else\b)/;
/** Hur ett block-uttryck ändrar antalet öppna block: `{{#…}}`/`{{^…}}` öppnar, `{{/…}}` stänger. */
const OPENS = /^\{\{~?\s*[#^]/;
const CLOSES = /^\{\{~?\s*\//;

const MISNESTED = "Ett Handlebars-block ({{#…}} … {{/…}}) börjar och slutar i olika element.";

/** Bygger trädet token för token. */
class TreeBuilder {
  private readonly root: HtmlElement = { kind: "element", name: "#mall", children: [] };
  private readonly stack: HtmlElement[] = [this.root];
  /** Öppna Handlebars-block per element i `stack`. */
  private readonly blocks: number[] = [0];

  private get current(): HtmlElement {
    return this.stack.at(-1) ?? this.root;
  }

  handlebars(text: string): void {
    this.current.children.push({ kind: "handlebars", text, block: BLOCK_HANDLEBARS.test(text) });
    const open = (this.blocks.pop() ?? 0) + (OPENS.test(text) ? 1 : 0) - (CLOSES.test(text) ? 1 : 0);
    if (open < 0) throw new TreeError(MISNESTED);
    this.blocks.push(open);
  }

  text(text: string): void {
    this.current.children.push({ kind: "text", text: decodeHtmlEntities(text) });
  }

  open(name: string, selfClosing: boolean): void {
    const el: HtmlElement = { kind: "element", name, children: [] };
    this.current.children.push(el);
    if (selfClosing || VOID.has(name)) return;
    this.stack.push(el);
    this.blocks.push(0);
  }

  close(name: string): void {
    if (VOID.has(name)) return;
    if (this.current.name !== name) throw new TreeError(`</${name}> stänger inte det senast öppnade elementet.`);
    if (this.blocks.pop() !== 0) throw new TreeError(MISNESTED);
    this.stack.pop();
  }

  done(): HtmlElement {
    if (this.stack.length > 1) throw new TreeError(`<${this.current.name}> stängs aldrig.`);
    if (this.blocks[0] !== 0) throw new TreeError(MISNESTED);
    return this.root;
  }
}

/** Ta en token; `m` är träffen ur `TOKEN`. */
function take(builder: TreeBuilder, m: RegExpExecArray): void {
  const [whole, triple, closeName, openName, slash] = m;
  if (triple !== undefined) builder.handlebars(`{{${triple}}}`);
  else if (whole.startsWith("{{")) builder.handlebars(whole);
  else if (closeName !== undefined) builder.close(closeName.toLowerCase());
  else if (openName !== undefined) builder.open(openName.toLowerCase(), slash === "/");
  else if (!whole.startsWith("<!")) builder.text(whole);
}

/** Tolka en HTML-mall till ett träd. Kastar `TreeError` för HTML som inte är välformad. */
export function parseHtmlTemplate(html: string): HtmlElement {
  const builder = new TreeBuilder();
  for (const m of html.matchAll(TOKEN)) take(builder, m);
  return builder.done();
}
