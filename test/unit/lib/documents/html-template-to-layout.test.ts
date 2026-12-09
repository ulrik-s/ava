/**
 * Omvandlaren från HTML-mall till layoutspråket (ADR 0042, beslut 4, #2408):
 * vad som görs om, vad som gör att en mall inte görs om, och att resultatet
 * går genom layouttolken.
 */
import { describe, it, expect } from "vitest-compat";
import {
  htmlTemplateToLayout, layoutTemplateFromHtml, notConvertedText, storedTemplateAsLayout,
} from "@/lib/shared/documents/html-template-to-layout";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { templateKind } from "@/lib/shared/documents/template-source";
import { ARENDEDOKUMENT_PARTIALS, stycke } from "@/lib/shared/documents/templates/arendedokument";

const P = (inner: string, indent = 0): string => stycke(inner, indent);

function markup(html: string): string {
  const result = htmlTemplateToLayout(html);
  if (!result.ok) throw new Error(result.reason);
  return result.markup;
}

function reason(html: string): string {
  const result = htmlTemplateToLayout(html);
  if (result.ok) throw new Error(`gjordes om: ${result.markup}`);
  return result.reason;
}

describe("htmlTemplateToLayout — det som görs om", () => {
  it("rubriker på tre nivåer och stycken; attributen tas bort", () => {
    expect(markup(`<h1 class="x">A</h1><h2>B</h2><h3>C</h3><h6>D</h6><p style="color:red">E</p><div>F</div>`)).toBe([
      `<text style="rubrik1" space-after="8">A</text>`, `<text style="rubrik2" space-after="8">B</text>`,
      `<text style="rubrik3" space-after="8">C</text>`, `<text style="rubrik3" space-after="8">D</text>`, P("E"), P("F"),
    ].join("\n"));
  });

  it("fet, kursiv, understruken och radbrytning; span och a blir bara text", () => {
    expect(markup(`<p><strong>a</strong><b>b</b><em>c</em><i>d</i><u>e</u><br>f<br/><span>g</span><a href="x">h</a></p>`))
      .toBe(P("<b>a</b><b>b</b><i>c</i><i>d</i><u>e</u><br/>f<br/>gh"));
  });

  it("en markering inne i samma markering skrivs en gång", () => {
    expect(markup(`<p><strong>a <b>b</b> <em><i>c</i></em></strong></p>`)).toBe(P("<b>a b <i>c</i></b>"));
  });

  it("text utanför ett stycke blir ett eget stycke; blanktecken mellan blocken försvinner", () => {
    expect(markup(`\n  Hej <b>du</b>\n<p>Två</p>\n  `)).toBe([P("\n  Hej <b>du</b>\n"), P("Två")].join("\n"));
    expect(markup(`<html><body><div><p>A</p>B</div></body></html>`)).toBe([P("A"), P("B")].join("\n"));
  });

  it("punktlista och numrerad lista, nästlad längre in", () => {
    expect(markup(`<ul><li>a</li><li>b<ol><li>c</li><li><p>d</p><p>e</p></li></ol></li></ul>`)).toBe([
      P("• a", 18), P("• b", 18), P("1. c", 36), P("2. d", 36), P("e", 36),
    ].join("\n"));
  });

  it("entiteter avkodas och escapas för layoutspråket", () => {
    expect(markup(`<p>&aring;&auml;&ouml; &amp; &lt;x&gt; &#8211; &#x2014; &okand; { }</p>`))
      .toBe(P("åäö &amp; &lt;x&gt; – — &amp;okand; &#123; &#125;"));
  });

  it("Handlebars står kvar, också block mellan och inne i element; {{{x}}} blir {{x}}", () => {
    expect(markup(`{{#if a}}<p>{{x}} {{{y}}}</p>{{else}}<p>{{#each z}}{{this}}{{/each}}</p>{{/if}}`)).toBe([
      "{{#if a}}", P("{{x}} {{y}}"), "{{else}}", P("{{#each z}}{{this}}{{/each}}"), "{{/if}}",
    ].join("\n"));
    expect(markup(`<ul>{{#each items}}<li>{{name}}</li>{{/each}}</ul>`)).toBe(["{{#each items}}", P("• {{name}}", 18), "{{/each}}"].join("\n"));
  });

  it("kommentarer och doctype tas bort", () => {
    expect(markup(`<!DOCTYPE html><!-- x --><p>A</p>`)).toBe(P("A"));
  });

  it("resultatet går genom layouttolken, med rubrikernas stilar", () => {
    const body = markup(`<h1>Fullmakt</h1><h2>a</h2><h4>b</h4><p>{{klient.name}} ger <b>härmed <i>och</i></b> <u>fullmakt</u>.<br>{{#if x}}Ja{{/if}}</p><ol><li>a<ul><li>b</li></ul></li></ol>`);
    const stilar = ARENDEDOKUMENT_PARTIALS["dokumentstilar"] ?? "";
    expect(() => buildLayout(`<document>${stilar}${body.replace(/\{\{[\s\S]*?\}\}/g, "")}</document>`)).not.toThrow();
  });
});

describe("htmlTemplateToLayout — det som gör att mallen inte görs om", () => {
  it("tabell, bild, style, script och okända element, med elementet i orsaken", () => {
    for (const name of ["table", "img", "style", "script", "blockquote"]) {
      expect(reason(`<p>a</p><${name}></${name}>`)).toBe(`Mallen innehåller <${name}>, som inte kan göras om till layoutspråket.`);
    }
    expect(reason(`<p>a <img src="x"/></p>`)).toBe("Mallen innehåller <img>, som inte kan göras om till layoutspråket.");
  });

  it("block inne i en textrad, li utanför en lista och fel i listor", () => {
    expect(reason(`<p>a<div>b</div></p>`)).toBe("<div> kan inte stå inne i en textrad.");
    expect(reason(`<li>a</li>`)).toBe("<li> står utanför en lista.");
    expect(reason(`<ul><p>a</p></ul>`)).toBe("En lista får bara innehålla <li>.");
    expect(reason(`<ol>{{#each x}}<li>a</li>{{/each}}</ol>`)).toBe("En numrerad lista (<ol>) får bara innehålla <li>, inga block.");
  });

  it("HTML som inte är välformad", () => {
    expect(reason(`<p>a`)).toBe("<p> stängs aldrig.");
    expect(reason(`<p>a</b>`)).toBe("</b> stänger inte det senast öppnade elementet.");
  });

  it("ett Handlebars-block som börjar och slutar i olika element", () => {
    const misnested = "Ett Handlebars-block ({{#…}} … {{/…}}) börjar och slutar i olika element.";
    expect(reason(`<p>{{#if a}}<b>{{/if}}x</b></p>`)).toBe(misnested);
    expect(reason(`<p>{{#if a}}x</p>{{/if}}`)).toBe(misnested);
    expect(reason(`{{#if a}}<p>x</p>`)).toBe(misnested);
    expect(reason(`<p>{{^if a}}x{{else}}y{{/if}}{{/if}}</p>`)).toBe(misnested);
  });

  it("orsaken innehåller aldrig mallens text", () => {
    expect(reason(`<p>Hemlig klient</p><table><tr><td>Hemlig</td></tr></table>`)).not.toContain("Hemlig");
  });
});

describe("layoutTemplateFromHtml", () => {
  it("lägger skelettet arendedokument runt kroppen, med namnet escapat som titel", () => {
    const result = layoutTemplateFromHtml(`Brev "A" & {{x}}`, "<p>Hej</p>");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.markup).toContain(`title="Brev &quot;A&quot; &amp; &#123;&#123;x&#125;&#125;"`);
    expect(result.markup).toContain("{{> brevhuvud}}");
    expect(result.markup).toContain(P("Hej"));
  });

  it("ger orsaken när kroppen inte går att göra om", () => {
    expect(layoutTemplateFromHtml("x", "<table></table>")).toEqual({ ok: false, reason: "Mallen innehåller <table>, som inte kan göras om till layoutspråket." });
  });
});

describe("storedTemplateAsLayout (#2410)", () => {
  it("en mall i layoutspråket och en motormall står som de är", () => {
    expect(storedTemplateAsLayout({ name: "x", content: "<document/>", markup: "LAYOUT" })).toEqual({ ok: true, markup: "<document/>" });
    expect(storedTemplateAsLayout({ name: "x", content: "<document/>", engineKey: "FAKTURA" })).toEqual({ ok: true, markup: "<document/>" });
  });

  it("en HTML-mall görs om, eller ger orsaken", () => {
    expect(storedTemplateAsLayout({ name: "Brev", content: "<p>Hej</p>", markup: null })).toEqual(layoutTemplateFromHtml("Brev", "<p>Hej</p>"));
    expect(storedTemplateAsLayout({ name: "x", content: "<table></table>" })).toMatchObject({ ok: false });
  });
});

describe("notConvertedText (#2410)", () => {
  it("orsaken inom parentes, utan sin egen punkt", () => {
    expect(notConvertedText("Mallen innehåller <table>.")).toBe("Skriven i HTML och kunde inte göras om automatiskt (Mallen innehåller <table>).");
    expect(notConvertedText("utan punkt")).toBe("Skriven i HTML och kunde inte göras om automatiskt (utan punkt).");
  });
});

describe("templateKind (#2410)", () => {
  it("motordokumentet, annars ett ärendedokument", () => {
    expect(templateKind({ engineKey: "KOSTNADSRAKNING" })).toBe("KOSTNADSRAKNING");
    expect(templateKind({ engineKey: null })).toBe("ARENDEDOKUMENT");
    expect(templateKind({})).toBe("ARENDEDOKUMENT");
  });
});
