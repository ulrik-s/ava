/**
 * Kostnadsräkningens standardmall (#2315, ADR 0042 med tillägget 2026-11-29):
 * kostnadsräkningen till rätten i byråns layout, ritad i dokumentmotorn.
 * Kontexten är `KrDocumentView` (`buildKrDocument`): allt är färdigformaterat,
 * mallen räknar ingenting.
 *
 *   sida 1  loggan centrerad (byråns namn utan logga) · domstolen "via e-post" ·
 *           rubriken med målnumret, betalningsreferensen och bankgirot ·
 *           sammanställningen (tid/antal, kr) · summorna med en tjock linje
 *           under · noterna och rådgivningsnotisen · ort och datum, underskrift ·
 *           sidfoten med byråns uppgifter och märket. Inget sidnummer.
 *   sida 2+ ARBETSREDOGÖRELSE: ett avsnitt per kategori och utläggen, var och
 *           ett med "Summa" under ett tunt streck över talkolumnen · "Sida N".
 *
 * Måtten är den tidigare ritkodens (de gyllene testerna,
 * `kostnadsrakning-golden.test.ts`): A4, Times, vänsterkant 72 pt och
 * högerkant 533 pt. Första sidans delar står på fasta platser (`<block>`);
 * arbetsredogörelsens flöde börjar 93 pt från överkanten och slutar 770 pt ned.
 * Fakturans delar (`SHARED_PARTIALS`) följer fakturans vy och layout och
 * används inte här.
 */

import type { DocumentTemplateSource } from "../template-source";

/** Hela sidans bredd (A4) — för det som centreras på sidan. */
const PAGE = `x="0" width="595.28"`;

const BREVHUVUD = `
{{#if logo}}
  <block ${PAGE} top="38"><image src="logo" width="205" height="95" align="center"/></block>
{{else}}{{#if firmName}}
  <block ${PAGE} top="95"><text size="18" align="center">{{firmName}}</text></block>
{{/if}}{{/if}}
{{#if recipient}}
  <block x="365" top="160" width="230"><text size="12" leading="14">{{recipient}}</text><text size="12">via e-post</text></block>
{{/if}}
`;

/** "Faktura-/ärendenr: " i Times 12 pt är 92,124 pt brett; referensen står direkt efter. */
const RUBRIK = `
<block x="72" top="211" width="461">
  <text size="12" font="bold" leading="18">{{title}}</text>
  <table size="12" leading="18" repeat-header="false">
    <col width="92.124"/><col width="*"/>
    <row><cell>Faktura-/ärendenr:</cell><cell font="bold">{{paymentReference}} Anges vid betalning</cell></row>
  </table>
  {{#if bankgiro}}<text size="12">Bankgiro: {{bankgiro}}</text>{{/if}}
</block>
`;

const SAMMANSTALLNING = `
<table size="12" leading="21.5" repeat-header="false">
  <col width="223"/><col width="100" align="right"/><col width="138" align="right"/>
  <thead><row font="italic" color="0.5" leading="21"><cell>Enligt bifogad specifikation</cell><cell>tid/antal</cell><cell>kr</cell></row></thead>
  {{#each summaryRows}}<row><cell>{{label}}</cell><cell>{{quantity}}</cell><cell>{{amount}}</cell></row>{{/each}}
</table>
<spacer height="36"/>
<table size="12" repeat-header="false">
  <col width="*"/><col width="138" align="right"/>
  <row leading="35"><cell>Belopp exkl. moms</cell><cell>{{totals.exclVat}}</cell></row>
  <row leading="18"><cell>{{totals.vatLabel}}</cell><cell>{{totals.vat}}</cell></row>
  <row leading="6" font="bold"><cell>Belopp inkl. moms</cell><cell>{{totals.inclVat}}</cell></row>
</table>
<rule thickness="2.2"/>
`;

const NOTER = `
{{#if notes}}<spacer height="16"/>{{#each notes}}<text size="10" leading="12">{{this}}</text>{{/each}}{{/if}}
{{#if radgivningNotice}}<spacer height="20"/><text size="12" leading="14">{{radgivningNotice}}</text>{{/if}}
`;

const UNDERSKRIFT = `
<spacer height="24"/>
<text size="12" leading="30">{{placeDate}}</text>
<text size="12" leading="14">{{signatureName}}</text>
{{#if signatureTitle}}<text size="12">{{signatureTitle}}</text>{{/if}}
`;

/** Sidfoten på sida 1: linje, byråns rader (delarna åtskilda av en mittpunkt) och märket. */
const SIDFOT = `
<page-footer pages="first" top="782">
  {{#if footerLines}}
    <rule thickness="0.75" color="0.75"/>
    <block ${PAGE} top="805">
      {{#each footerLines}}<text font="sans" size="8" leading="10.5" align="center">{{#each this}}{{#unless @first}} · {{/unless}}{{this}}{{/each}}</text>{{/each}}
    </block>
  {{/if}}
  {{#if footerSeal}}<block x="72" top="790" width="80"><image src="seal" width="80" height="42"/></block>{{/if}}
</page-footer>
`;

const SIDNUMMER = `
<page-footer pages="rest" top="802">
  <block ${PAGE} top="802"><text size="11" align="center">Sida {{pageNumber}}</text></block>
</page-footer>
`;

/** Summaraden: tunt streck över talkolumnen (`indent`/`width`), sedan fet "Summa". */
const summa = (indent: number, width: number, cells: string): string => `
  <tfoot keep="22.6">
    <rule indent="${indent}" width="${width}" space-before="-4" space-after="14"/>
    <row font="bold" leading="48"><cell>Summa</cell>${cells}</row>
  </tfoot>`;

const AVSNITTSRUBRIK = `<text indent="5" size="11" font="bold" leading="17" keep="40">`;

const ARBETSREDOGORELSE = `
{{#if hasSpecification}}
<page-break/>
<text size="12" font="bold" leading="23">ARBETSREDOGÖRELSE</text>
<rule thickness="1" space-after="52"/>
{{#each specSections}}
  ${AVSNITTSRUBRIK}<u>{{heading}}</u></text>
  <table size="11" leading="12.6" repeat-header="false">
    <col width="5"/><col width="91"/><col width="312" wrap="true"/><col width="30" align="right"/>
    {{#each rows}}<row space-after="2.5"><cell/><cell>{{date}}</cell><cell>{{description}}</cell><cell>{{quantity}}</cell></row>{{/each}}
    ${summa(408, 30, "<cell/><cell/><cell>{{sum}}</cell>")}
  </table>
{{/each}}
{{#if expenseSpec}}
  ${AVSNITTSRUBRIK}<u>Utlägg</u></text>
  <table size="11" leading="12.6" repeat-header="false">
    <col width="5"/><col width="91"/><col width="247" wrap="true"/><col width="30" align="right"/><col width="40" align="right"/><col width="42" align="right"/>
    {{#each expenseSpec.rows}}<row space-after="2.5"><cell/><cell>{{date}}</cell><cell>{{description}}</cell><cell>{{quantity}}</cell><cell>{{unitPrice}}</cell><cell>{{amount}}</cell></row>{{/each}}
    ${summa(343, 112, "<cell/><cell/><cell/><cell/><cell>{{expenseSpec.sum}}</cell>")}
  </table>
{{/if}}
{{/if}}
`;

const KOSTNADSRAKNING = `
<document size="A4" margin-top="93" margin-right="62.28" margin-bottom="71.89" margin-left="72"
          font-family="times" title="Kostnadsräkning {{paymentReference}}" subject="Kostnadsräkning till rätten">
{{> kr-sidfot}}
{{> kr-sidnummer}}
{{> kr-brevhuvud}}
{{> kr-rubrik}}
<block x="72" top="289" width="461">
{{> kr-sammanstallning}}
{{> kr-noter}}
{{> kr-underskrift}}
</block>
{{> kr-arbetsredogorelse}}
</document>
`;

/** Kostnadsräkningens standardmall med sina delar. */
export const KOSTNADSRAKNING_TEMPLATE: DocumentTemplateSource = {
  template: KOSTNADSRAKNING,
  partials: {
    "kr-brevhuvud": BREVHUVUD,
    "kr-rubrik": RUBRIK,
    "kr-sammanstallning": SAMMANSTALLNING,
    "kr-noter": NOTER,
    "kr-underskrift": UNDERSKRIFT,
    "kr-sidfot": SIDFOT,
    "kr-sidnummer": SIDNUMMER,
    "kr-arbetsredogorelse": ARBETSREDOGORELSE,
  },
};
