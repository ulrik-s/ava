/**
 * Mallredigerarens lista (#2119) mot kontexten: varje variabel i listan
 * fylls i för ett fullt ifyllt ärende, och hjälpfunktionernas beskrivningar
 * hålls ihop med `TEMPLATE_HELPERS` av typen.
 */

import { describe, it, expect } from "vitest-compat";
import { compileDocumentMarkup, DOCUMENT_HELPERS } from "@/lib/client/documents/compile-template";
import { arendedokumentExampleView, fakturaExampleView, kostnadsrakningExample } from "@/lib/client/documents/template-examples";
import { TEMPLATE_HELPERS } from "@/lib/client/kostnadsrakning/render-handlebars";
import { buildTemplateContext } from "@/lib/client/templates/build-template-context";
import {
  DOCUMENT_HELPER_DESCRIPTIONS, DOCUMENT_PART_DESCRIPTIONS, DOCUMENT_PARTS_GROUP, ENGINE_FIELD_GROUPS, engineTemplateVariables,
} from "@/lib/client/templates/engine-template-variables";
import {
  TEMPLATE_HELPER_DESCRIPTIONS, TEMPLATE_HELPER_GROUP, TEMPLATE_VARIABLES, type TemplateHelperName,
} from "@/lib/client/templates/template-variables";
import { ARENDEDOKUMENT_PARTIALS, ARENDEDOKUMENT_STANDARDMALLAR } from "@/lib/shared/documents/templates/arendedokument";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import { compileLoose } from "../../../helpers/compile-loose";
import { FULL } from "../../../helpers/template-context-fixture";
import { buildSeed } from "@/../tooling/scripts/seed-data";

const ctx = buildTemplateContext(FULL);


/** Nycklarna som är listor: de som står före `[i].` i någon annan nyckel. */
function listKeysOf(keys: readonly string[]): Set<string> {
  return new Set(keys.filter((k) => keys.some((other) => other.startsWith(`${k}[i].`))));
}
const ALL_KEYS = TEMPLATE_VARIABLES.flatMap((g) => g.vars.map((v) => v.key));
const LIST_KEYS = listKeysOf(ALL_KEYS);

/** Mallen som prövar en nyckel: skalär `{{a.b}}`, listfält `{{#each a}}{{b}}{{/each}}`, lista `{{#each a}}x{{/each}}`. */
function templateFor(key: string, lists: ReadonlySet<string> = LIST_KEYS): string {
  const [list = "", field] = key.split("[i].");
  if (field !== undefined) return `{{#each ${list}}}{{${field}}}{{/each}}`;
  return lists.has(key) ? `{{#each ${key}}}x{{/each}}` : `{{${key}}}`;
}

/** Kastar med nyckelns namn när den blir tom mot kontexten. */
function assertFilled(key: string, context: Record<string, unknown>): void {
  if (compileLoose(templateFor(key), context).trim() === "") throw new Error(`Variabeln ${key} fylls inte i`);
}

const dataKeys = TEMPLATE_VARIABLES.filter((g) => g.group !== TEMPLATE_HELPER_GROUP).flatMap((g) => g.vars.map((v) => v.key));

describe("TEMPLATE_VARIABLES mot buildTemplateContext (#2119)", () => {
  it("grupperna, utan Tid & Utlägg", () => {
    expect(TEMPLATE_VARIABLES.map((g) => g.group)).toEqual(["Ärende", "Organisation", "Parter", "Övrigt", "Hjälpfunktioner"]);
  });

  it.each(dataKeys)("%s fylls i för ett fullt ifyllt ärende", (key) => {
    expect(() => assertFilled(key, ctx)).not.toThrow();
  });

  it("en nyckel som inte finns i kontexten fäller med sitt namn", () => {
    expect(() => assertFilled("matter.finnsInte", ctx)).toThrow("Variabeln matter.finnsInte fylls inte i");
    expect(() => assertFilled("timeEntries[i].description", ctx)).toThrow("timeEntries[i].description");
  });

  it("listorna prövas som loopar", () => {
    expect([...LIST_KEYS].sort()).toEqual(["contacts", "organization.offices"]);
    expect(templateFor("contacts")).toBe("{{#each contacts}}x{{/each}}");
    expect(templateFor("contacts[i].name")).toBe("{{#each contacts}}{{name}}{{/each}}");
  });
});

describe("hjälpfunktionerna (#2119)", () => {
  it("en rad per hjälpfunktion i TEMPLATE_HELPERS, med exempel och beskrivning", () => {
    const helpers = TEMPLATE_VARIABLES.find((g) => g.group === TEMPLATE_HELPER_GROUP)?.vars ?? [];
    expect(helpers).toEqual([
      { key: "{{formatDate date}}", desc: "Datum → 16 april 2026" },
      { key: "{{formatDateShort date}}", desc: "Datum → 2026-04-16" },
      { key: "{{formatAmount amountInOre}}", desc: "Öre → 1 250,00 kr" },
      { key: "{{formatHours minutes}}", desc: "Minuter → decimaltimmar, 90 → 1,5" },
    ]);
    expect(Object.keys(TEMPLATE_HELPER_DESCRIPTIONS).sort()).toEqual(Object.keys(TEMPLATE_HELPERS).sort());
  });

  it("en beskrivning för en hjälpfunktion som inte finns är ett typfel", () => {
    // @ts-expect-error -- formatFinnsInte finns inte i TEMPLATE_HELPERS
    const wrong: Record<TemplateHelperName, string> = { ...TEMPLATE_HELPER_DESCRIPTIONS, formatFinnsInte: "x" };
    expect(Object.keys(wrong)).toContain("formatFinnsInte");
  });
});

describe("seedens mall Fullmakt (#2119)", () => {
  it("fylls i med klientens och användarens namn", () => {
    const fullmakt = buildSeed().documentTemplates.find((t) => t.name === "Fullmakt");
    if (typeof fullmakt?.content !== "string") throw new Error("seeden saknar Fullmakt");
    const markup = compileLoose(fullmakt.content, buildTemplateContext(FULL), ARENDEDOKUMENT_PARTIALS);
    expect(markup).toContain(">Anna Andersson ger härmed Karin Advokat rätt att företräda mig i ärende 2026-0001.</text>");
  });

  it("seedens dokumentmallar är standardmallarna i layoutspråket (#2409)", () => {
    const seeded = buildSeed().documentTemplates.map((t) => ({ name: t.name, category: t.category, content: t.content, markup: t.markup }));
    expect(seeded).toEqual(ARENDEDOKUMENT_STANDARDMALLAR.map((t) => ({ ...t, markup: "LAYOUT" })));
  });
});

describe("motormallarnas variabler mot exemplet (#2314)", () => {
  const example = fakturaExampleView();
  const partials = STANDARD_TEMPLATES.FAKTURA.source.partials;
  const fieldKeys = ENGINE_FIELD_GROUPS.FAKTURA.flatMap((g) => g.vars.map((v) => v.key));
  const lists = listKeysOf(fieldKeys);
  const groups = engineTemplateVariables("FAKTURA");
  const varsOf = (group: string) => groups.find((g) => g.group === group)?.vars ?? [];

  /** Rendera i motorn (strikt: ett fält som saknas i exemplet kastar). */
  const renderEngine = (template: string): string => compileDocumentMarkup({ template, partials }, example).trim();

  it.each(fieldKeys)("%s fylls i av fakturans exempel", (key) => {
    expect(renderEngine(templateFor(key, lists))).not.toBe("");
  });

  it("grupperna: fakturans fält, hjälpfunktionerna och delarna", () => {
    expect(groups.map((g) => g.group)).toEqual(["Fakturan", "Mottagare och byrå", "Sammanställning", "Specifikation", TEMPLATE_HELPER_GROUP, DOCUMENT_PARTS_GROUP]);
  });

  it("en rad per hjälpfunktion i DOCUMENT_HELPERS, utan argument för sidnumren", () => {
    const helpers = varsOf(TEMPLATE_HELPER_GROUP);
    expect(Object.keys(DOCUMENT_HELPER_DESCRIPTIONS).sort()).toEqual(Object.keys(DOCUMENT_HELPERS).sort());
    expect(helpers.map((v) => v.key)).toEqual([
      "{{formatDate date}}", "{{formatDateShort date}}", "{{formatAmount amountInOre}}", "{{formatHours minutes}}",
      "{{upper heading}}", "{{pageNumber}}", "{{pageCount}}",
    ]);
    expect(renderEngine("{{upper heading}}")).toBe("FAKTURA");
  });

  it("en rad per del i standardmallen, med beskrivning, och varje del ritas ur exemplet", () => {
    const parts = varsOf(DOCUMENT_PARTS_GROUP);
    expect(parts.map((v) => v.key)).toEqual(Object.keys(partials).map((name) => `{{> ${name}}}`));
    for (const name of Object.keys(partials)) expect(DOCUMENT_PART_DESCRIPTIONS[name]).toBeTruthy();
    for (const part of parts) expect(renderEngine(part.key)).not.toBe("");
  });
});

describe("kostnadsräkningens variabler mot exemplet (#2315)", () => {
  const example = kostnadsrakningExample().document;
  const partials = STANDARD_TEMPLATES.KOSTNADSRAKNING.source.partials;
  const fieldKeys = ENGINE_FIELD_GROUPS.KOSTNADSRAKNING.flatMap((g) => g.vars.map((v) => v.key));
  const lists = listKeysOf(fieldKeys);
  const groups = engineTemplateVariables("KOSTNADSRAKNING");
  const renderEngine = (template: string): string => compileDocumentMarkup({ template, partials }, example).trim();

  it.each(fieldKeys)("%s fylls i av kostnadsräkningens exempel", (key) => {
    expect(renderEngine(templateFor(key, lists))).not.toBe("");
  });

  it("grupperna: kostnadsräkningens fält, hjälpfunktionerna och delarna", () => {
    expect(groups.map((g) => g.group)).toEqual(["Kostnadsräkningen", "Mottagare och byrå", "Sammanställning", "Arbetsredogörelse", TEMPLATE_HELPER_GROUP, DOCUMENT_PARTS_GROUP]);
  });

  it("en rad per del, med beskrivning, och varje del ritas ur exemplet", () => {
    const parts = groups.find((g) => g.group === DOCUMENT_PARTS_GROUP)?.vars ?? [];
    expect(parts.map((v) => v.key)).toEqual(Object.keys(partials).map((name) => `{{> ${name}}}`));
    for (const name of Object.keys(partials)) expect(DOCUMENT_PART_DESCRIPTIONS[name]).toBeTruthy();
    for (const part of parts) expect(renderEngine(part.key)).not.toBe("");
  });
});

describe("ärendedokumentets variabler mot exemplet (#2410)", () => {
  const example = arendedokumentExampleView();
  const fieldKeys = ENGINE_FIELD_GROUPS.ARENDEDOKUMENT.flatMap((g) => g.vars.map((v) => v.key));
  const lists = listKeysOf(fieldKeys);
  const groups = engineTemplateVariables("ARENDEDOKUMENT");
  const renderEngine = (template: string): string =>
    compileDocumentMarkup({ template, partials: ARENDEDOKUMENT_PARTIALS }, example).trim();

  it.each(fieldKeys)("%s fylls i av ärendedokumentets exempel (strikt)", (key) => {
    expect(renderEngine(templateFor(key, lists))).not.toBe("");
  });

  it("grupperna: HTML-mallarnas, brevfälten, motorns hjälpfunktioner och delarna", () => {
    expect(groups.map((g) => g.group)).toEqual(["Ärende", "Organisation", "Parter", "Övrigt", "Brevet", TEMPLATE_HELPER_GROUP, DOCUMENT_PARTS_GROUP]);
    expect(groups.find((g) => g.group === "Brevet")?.vars.map((v) => v.key)).toEqual([
      "recipientLines", "organizationVatNumber", "organizationPhone", "organizationWebsite", "organizationBankgiro", "logo", "footerSeal",
    ]);
  });

  it("delarna: stilar, dokumentstilar, brevhuvud och sidfot, med beskrivning, och varje del ritas ur exemplet", () => {
    const parts = groups.find((g) => g.group === DOCUMENT_PARTS_GROUP)?.vars ?? [];
    expect(parts.map((v) => v.key)).toEqual(["{{> stilar}}", "{{> dokumentstilar}}", "{{> brevhuvud}}", "{{> sidfot}}"]);
    for (const part of parts) {
      expect(DOCUMENT_PART_DESCRIPTIONS[part.key.slice(4, -2)]).toBeTruthy();
      expect(renderEngine(part.key)).not.toBe("");
    }
  });
});
