/**
 * Mallarnas hjälpfunktioner och Handlebars i motorns kompilering, inte strikt
 * — som när ett ärendedokument skapas (#2409; förut `renderHandlebars`).
 */

import { describe, it, expect } from "vitest-compat";
import { TEMPLATE_HELPERS } from "@/lib/client/kostnadsrakning/render-handlebars";
import { compileLoose } from "../../../helpers/compile-loose";


describe("compileLoose", () => {
  it("{{formatHours minutes}} ger decimaltimmar som resten av appen (#1543)", () => {
    expect(compileLoose("{{formatHours a}}|{{formatHours b}}|{{formatHours c}}|{{formatHours d}}", { a: 90, b: 15, c: 120, d: 37 }))
      .toBe("1,5|0,25|2|0,62");
  });

  it("ersätter enkla variabler", () => {
    expect(compileLoose("Hej {{name}}!", { name: "Anna" })).toBe("Hej Anna!");
  });

  it("följer dot-paths", () => {
    expect(compileLoose("Mål {{matter.number}}", { matter: { number: "2026-0001" } }))
      .toBe("Mål 2026-0001");
  });

  it("saknad variabel → tom sträng", () => {
    expect(compileLoose("Hej {{name}}!", {})).toBe("Hej !");
  });

  it("escapar HTML i värden", () => {
    expect(compileLoose("{{x}}", { x: "<script>alert('xss')</script>" }))
      .toBe("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;");
  });

  it("{{#if}} visar block när truthy", () => {
    expect(compileLoose("{{#if shown}}A{{/if}}", { shown: true })).toBe("A");
    expect(compileLoose("{{#if shown}}A{{/if}}", { shown: false })).toBe("");
    expect(compileLoose("{{#if x}}A{{/if}}", { x: "hej" })).toBe("A");
    expect(compileLoose("{{#if x}}A{{/if}}", { x: "" })).toBe("");
    expect(compileLoose("{{#if x}}A{{/if}}", { x: [] })).toBe("");
    expect(compileLoose("{{#if x}}A{{/if}}", { x: [1] })).toBe("A");
  });

  it("{{#each}} itererar over array", () => {
    const out = compileLoose(
      "{{#each items}}[{{name}}]{{/each}}",
      { items: [{ name: "a" }, { name: "b" }, { name: "c" }] },
    );
    expect(out).toBe("[a][b][c]");
  });

  it("{{#each}} → tom array ger tom output", () => {
    expect(compileLoose("{{#each items}}X{{/each}}", { items: [] })).toBe("");
  });

  it("nästlade #each + #if", () => {
    const tpl = "{{#each xs}}{{#if shown}}{{label}};{{/if}}{{/each}}";
    const out = compileLoose(tpl, {
      xs: [
        { shown: true, label: "A" },
        { shown: false, label: "B" },
        { shown: true, label: "C" },
      ],
    });
    expect(out).toBe("A;C;");
  });

  it("array.length fungerar", () => {
    expect(compileLoose("{{items.length}} st", { items: [1, 2, 3] })).toBe("3 st");
  });

  it("parent-scope-lookup i each (../)", () => {
    const tpl = "{{#each items}}{{title}}-{{../ownerName}};{{/each}}";
    const out = compileLoose(tpl, {
      ownerName: "Anna",
      items: [{ title: "X" }, { title: "Y" }],
    });
    expect(out).toBe("X-Anna;Y-Anna;");
  });

  it("real-world: kostnadsräknings-utdrag", () => {
    const tpl = `Mål {{matterNumber}}
{{#if expenseLines.length}}
Utlägg:
{{#each expenseLines}}- {{date}}: {{description}} ({{vatRateLabel}}) → {{inclVatFormatted}}
{{/each}}{{/if}}
Total: {{totalInclFormatted}}`;
    const ctx = {
      matterNumber: "2026-0016",
      expenseLines: [
        { date: "2026-05-20", description: "Domstolsavgift", vatRateLabel: "0 %", inclVatFormatted: "125,00 kr" },
        { date: "2026-05-21", description: "Tåg", vatRateLabel: "6 %", inclVatFormatted: "450,00 kr" },
      ],
      totalInclFormatted: "7 619,00 kr",
    };
    const out = compileLoose(tpl, ctx);
    expect(out).toContain("Mål 2026-0016");
    expect(out).toContain("- 2026-05-20: Domstolsavgift (0 %) → 125,00 kr");
    expect(out).toContain("- 2026-05-21: Tåg (6 %) → 450,00 kr");
    expect(out).toContain("Total: 7 619,00 kr");
  });
});

describe("mallarnas hjälpfunktioner (formatDate, formatDateShort, formatAmount)", () => {
  /** Sen kväll UTC = nästa dag i svensk tid. */
  const LATE_UTC = "2026-04-15T23:30:00Z";

  it("TEMPLATE_HELPERS har exakt de fyra dokumenterade nycklarna", () => {
    const keys: ReadonlyArray<keyof typeof TEMPLATE_HELPERS> = ["formatAmount", "formatDate", "formatDateShort", "formatHours"];
    expect(Object.keys(TEMPLATE_HELPERS).sort()).toEqual([...keys]);
  });

  it("{{formatDate d}} ger datumet i ord i svensk tid, för Date, datumsträng och ISO-tidpunkt", () => {
    expect(compileLoose("{{formatDate d}}", { d: new Date("2026-04-16T10:00:00Z") })).toBe("16 april 2026");
    expect(compileLoose("{{formatDate d}}", { d: "2026-04-16" })).toBe("16 april 2026");
    expect(compileLoose("{{formatDate d}}", { d: LATE_UTC })).toBe("16 april 2026");
  });

  it("{{formatDateShort d}} ger ÅÅÅÅ-MM-DD i svensk tid, för Date, datumsträng och ISO-tidpunkt", () => {
    expect(compileLoose("{{formatDateShort d}}", { d: new Date("2026-04-16T10:00:00Z") })).toBe("2026-04-16");
    expect(compileLoose("{{formatDateShort d}}", { d: "2026-04-16" })).toBe("2026-04-16");
    expect(compileLoose("{{formatDateShort d}}", { d: LATE_UTC })).toBe("2026-04-16");
  });

  it("{{formatAmount öre}} ger kronor som formatKr", () => {
    expect(compileLoose("{{formatAmount a}}", { a: 125000 })).toBe("1\u00a0250,00\u00a0kr");
    expect(compileLoose("{{formatAmount a}}", { a: 0 })).toBe("0,00\u00a0kr");
    expect(compileLoose("{{formatAmount a}}", { a: "125000" })).toBe("1\u00a0250,00\u00a0kr");
  });

  it.each(["formatDate", "formatDateShort", "formatAmount"])("%s ger tom text för tomt och ogiltigt värde", (helper) => {
    for (const value of [undefined, null, "", "skräp"]) {
      expect(compileLoose(`{{${helper} v}}`, { v: value })).toBe("");
    }
  });

  it.each(["formatDate", "formatDateShort", "formatAmount"])("%s utan argument ger tom text", (helper) => {
    expect(compileLoose(`{{${helper}}}`, {})).toBe("");
  });

  it("formatAmount ger tom text för värden som inte blir ett ändligt tal", () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "  ", true, { ore: 1 }]) {
      expect(compileLoose("{{formatAmount v}}", { v: value })).toBe("");
    }
  });

  it("datumformerna ger tom text för ett ogiltigt Date och ett tal", () => {
    expect(compileLoose("{{formatDate d}}|{{formatDateShort d}}", { d: new Date("skräp") })).toBe("|");
    expect(compileLoose("{{formatDate d}}|{{formatDateShort d}}", { d: 20260416 })).toBe("|");
  });
});
