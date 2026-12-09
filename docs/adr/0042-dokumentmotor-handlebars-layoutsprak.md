# ADR 0042 — Dokumentmotorn: Handlebars-mall över ett layoutspråk som `PdfWriter` ritar

**Status:** Antagen, med tillägg 2026-11-28 (#2255), 2026-11-29, 2026-11-30 (#2315) och 2026-12-08 (#2406), se sist · **Datum:** 2026-11-28 · **Issue:** #2251 · **Intag:** ava-feedback#153
**Bygger på:** [ADR 0038](0038-en-mekanism-for-dokumenttyp.md) (dokumenttyperna)

## Kontext

Ägarens krav (2026-11-28): hela fakturan ska kunna byggas som en
Handlebars-mall, och "språket" ska byggas ut så att fakturan och kommande
dokument (kostnadsräkning, brev, påminnelser) byggs på samma sätt. Byråerna
ska kunna ändra layout och text i en mall, inte i kod.

Före beslutet fanns två världar:

- **Byråns HTML-mallar** (`render-handlebars.ts`, `TEMPLATE_HELPERS`): full
  Handlebars, men utdata är HTML och "PDF" är webbläsarens utskrift — inte
  deterministisk, ingen kontroll över sidbrytningar.
- **Fakturans PDF** (`render-faktura-pdf.ts`): ritad i kod med pdf-lib. Exakt
  och offline, men varje ändring av text eller layout är en kodändring.
  Kostnadsräkningen (`render-pdf.ts`) är likadan, ovanpå `PdfWriter`.

## Beslut

**Väg 1:** en Handlebars-mall ger en liten, deklarativ **layoutmarkering**
(XML-lik), som tolkas, valideras och ritas av den befintliga `PdfWriter` till en
riktig PDF — i webbläsaren, offline, där fakturan tas fram i dag.

```
mall (.hbs) + partials + vy-modell
   │  Handlebars (strikt läge, appens hjälpfunktioner)     compile-template.ts
   ▼
layoutmarkering  <document><text>…</text><table>…</table></document>
   │  tolk (XML-delmängd) + zod per element                markup-parser.ts, layout-build*.ts
   ▼
typat layoutträd (LayoutDocument)                          layout-ast.ts
   │  flödeslayout: markör, keep, sidbrytning              draw-*.ts, render-document.ts
   ▼
PdfWriter / pdf-lib → PDF-bytes
```

"Språket" = **Handlebars** för logiken (`if`, `each`, hjälpfunktioner,
partials) + **layoutelementen** för formen. Mallen räknar ingenting: alla belopp
och summor kommer färdiga ur vy-modellen (för fakturan `buildFakturaView`, där
öre blir text på ett ställe).

### Elementen

| Element | Attribut | Betydelse |
|---|---|---|
| `<document>` | `size="A4"`, `width`, `height`, `margin`, `margin-top/-right/-bottom/-left`, `font-family="helvetica\|times"`, `title`, `subject` | Roten. `margin-top` = första baslinjen; sidan bryts vid `height − margin-bottom`. |
| `<style>` | `name`, `font`, `size`, `color`, `leading` | Namngiven textstil, refereras med `style="namn"`. |
| `<page-header>` `<page-footer>` | `top`, `pages="all\|first\|rest"` | Ritas på varje sida (enligt `pages`) i marginalen, när sidantalet är känt. |
| `<block>` | `at="window\|top-left\|top-right"`, `x`, `top`, `width` | Fritt placerat, eget flöde, bryter aldrig sidan. |
| `<text>` | `style`, `font="regular\|bold\|italic"`, `size`, `color`, `leading`, `align`, `keep`, `space-before`, `space-after` | Löptext; radbryts inom ramen och fortsätter på nästa sida. |
| `<image>` | `src`, `width`, `height`, `align`, + utrymme | Namngiven bild (`logo`, `sigill` …) inskalad i rutan. |
| `<table>` | stil, `keep-extra`, `repeat-header` | Fasta kolumner. |
| `<col>` | `width` (pt, mm eller `*` = resten), `align`, `wrap` | En kolumn. |
| `<thead>` `<tfoot>` | `keep` | Hålls ihop, radbryts inte. `thead` upprepas efter sidbrytning om `repeat-header` (standard). |
| `<row>` | stil, `keep`, `space-after` | En rad; kroppens rader radbryter `wrap`-kolumnerna och kräver `keep` (annars rader × `leading` + `keep-extra`). |
| `<cell>` | `style`, `font`, `size`, `color`, `align` | En cell per kolumn. |
| `<rule>` | `thickness`, `color`, `style`, + utrymme | Vågrät linje över ramen. |
| `<spacer>` | `height` (får vara negativ) | Flyttar markören. |
| `<page-break>` | — | Ny sida. |

Längder skrivs i pt (`12`, `12pt`) eller mm (`45mm`); färger som `#rrggbb`
eller grånivå `0`–`1`. Markören är **nästa baslinje**: en text ritas på
markören och flyttar den `leading` per rad. Stilar ärvs dokument → tabell → rad
→ cell; den namngivna `style` ligger under elementets egna attribut.

**Hjälpfunktioner:** appens `formatDate`, `formatDateShort`, `formatAmount`,
`formatHours` (samma som HTML-mallarna) plus `upper`, `pageNumber` och
`pageCount`. Sidnumren skrivs som platshållare och ersätts i sidhuvud och sidfot
när sidantalet är känt; i huvudflödet är de ett fel.

**Fönsterkuvert (`at="window"`):** svenska fönsterkuvert med fönstret till
höger (H2: fönstret 40–44 mm från kuvertets överkant, för A4 tvärvikt i C5 eller
trevikt i E65). Adressfältet börjar 45 mm från arkets överkant och 110 mm från
vänsterkanten och är 80 mm brett, så det slutar 20 mm från högerkanten. Byråns
egna kuvert avgör: mät och justera med `x`/`top`.

### Säkerhet och fel

- Mallens värden escapas av Handlebars innan de når tolken — ett värde kan
  aldrig bli ett element. Tolken avkodar entiteterna tillbaka till text.
- Varje element har ett strikt zod-schema: ett okänt element eller attribut, ett
  ogiltigt värde, en odefinierad stil eller en rad med fel antal celler är ett
  `LayoutError` med rad och element. Handlebars körs i strikt läge, så ett fält
  som saknas i kontexten är också ett fel, inte en tom sträng.
- Text normaliseras till WinAnsi (pdf-libs standardteckensnitt) som fakturan
  alltid gjort: typografiska streck och citattecken blir ASCII, okända tecken `?`.

### Standardmallen och partials

`src/lib/shared/documents/templates/faktura.ts` (TS-strängar, så Next och bun
paketerar dem) är fakturans standardmall. De delade partialerna i
`templates/partials.ts` är byggstenar för kommande dokument: `stilar`,
`brevhuvud`, `betalningsuppgifter` och `sidfot`.

### Paritet först

Standardmallen återger fakturan **exakt** som koden ritade den. Golden-testerna
(`test/unit/lib/documents/faktura-golden.test.ts`) jämför ritoperationerna —
varje text med teckensnitt, storlek, färg och position, varje linje och bild, i
ritordning — samt titel, ämne och sidstorlek, för slutfaktura, aconto, kredit,
rådgivning, självrisk med logga och en flersidig specifikation, plus svep över
utläggs- och tidslistor av olika längd för att låsa sidbrytningarna. Golden-
filerna skrevs medan den gamla renderaren fanns och var identisk med den nya;
den gamla ritkoden togs sedan bort. Därför behåller standardmallen fakturans
gamla sidmått (595 × 842 pt) i stället för ISO-A4.

### Sömmen för byråns mallar (fas 2)

Renderaren tar en `DocumentTemplateSource` (`{ template, partials }`).
`renderFakturaPdf(view, source = STANDARD_FAKTURA_TEMPLATE)`: fas 2 laddar
byråns mall ur Mallar-vyn och skickar in den — validering och felmeddelanden
finns redan. Kostnadsräkningen flyttas till samma motor i fas 2 (egen vy-modell,
egen standardmall, samma partials).

Hur standardmallarna versioneras, hur byråns kopior överlever en uppgradering och
slutläget för HTML-mallarna står i
[tillägget 2026-11-29](#tillägg-2026-11-29--byråns-mallar-standardversioner-och-html-mallarnas-slutläge).

### Det backloggen kräver går att uttrycka

- **Brevhuvud och fönsteradress:** `<block at="window">` med mottagarens adress
  och `{{> brevhuvud}}` överst på första sidan.
- **Sidfot på varje sida:** `{{> sidfot}}` (`<page-footer>` med
  `{{pageNumber}}`/`{{pageCount}}`), och `margin-bottom` så att flödet slutar
  ovanför den.
- **Avräkningstabell:** `<table>` med kolumner, `thead` som upprepas,
  summarader i `tfoot` — beloppen färdiga ur vy-modellen.

## Alternativ

- **(a) HTML + CSS till PDF (webbläsarens utskrift eller en headless-motor):**
  välkänt för mallförfattare, men utskriften är inte deterministisk, kräver
  användarens dialog och ger ingen kontroll över sidbrytningar; en headless-
  motor går inte att köra offline i webbläsaren.
- **(b) Ett JSON-schema i stället för markering:** lätt att validera men tungt
  att skriva för hand, och Handlebars-logik i JSON blir svårläst.
- **(c) Ett befintligt PDF-mallbibliotek (pdfmake m.fl.):** nytt stort beroende
  med egen layoutmodell; paritet med dagens faktura blir svår att bevisa och
  `PdfWriter` (som kostnadsräkningen redan använder) blir över.
- **(d) Behålla ritkoden och bara göra texterna konfigurerbara:** löser inte
  kravet att byråerna ska kunna ändra layouten.

## Konsekvenser

- \+ Fakturans layout och text står i en mall; kommande dokument byggs av samma
  element och partials.
- \+ Allt sker fortfarande i webbläsaren, offline, med samma PDF som i dag.
- \+ Fel i en mall ger ett begripligt meddelande med rad, inte en trasig PDF.
- − Ett eget litet språk att underhålla och dokumentera (elementen ovan); det
  hålls medvetet litet och växer bara när ett dokument behöver det.
- − Golden-filerna låser fakturans exakta utseende; en avsiktlig layoutändring
  kräver att de skrivs om (`UPDATE_GOLDEN=1`) och granskas i PR:en.

## Tillägg 2026-11-28 — byråns fakturamall (#2255; intag #149, #150, #151)

Fakturan som byrån får är nu **byråns egen layout**, byggd som mall i motorn:
`templates/faktura-brev.ts` (`FAKTURA_BREV_TEMPLATE`, standard i
`renderFakturaPdf`). Den gamla standardmallen (paritet med koden, 595 × 842)
togs bort — inget använde den längre — och golden-filerna skrevs om för den
nya mallen (`UPDATE_GOLDEN=1`).

### Språket växer med fyra saker

| Tillägg | Var | Betydelse |
|---|---|---|
| `<u>…</u>` | inne i `<text>` | Understruken del. Inga attribut, bara text, ingen nästling; följer radbrytningen (ett streck per rad, 0,12 × storleken under baslinjen, 0,06 × storleken tjockt, minst 0,5 pt, i textens färg). Blanktecken komprimeras över delarnas gränser. |
| `fill="#rrggbb"` / grånivå | `<row>`, `<table>` | Radens bakgrund över hela tabellens bredd; på `<table>` standard för alla rader. Rektangeln börjar 0,72 × radavståndet över baslinjen och är raderna × radavståndet + `space-after` hög, så fyllda rader i följd möts utan glipa. Ritas före texten. |
| `font="sans"` | `<style>`, `<text>`, `<row>`, `<cell>`, `<table>` | Helvetica också i ett Times-dokument (sidfoten). |
| `<image src="seal">` | — | Fakturans andra namngivna bild: byråns sigill (`footerSeal`) bredvid `logo`. Motorn själv känner bara namngivna bilder; namnen sätts av renderaren. |

`<rule thickness="…">` fanns redan (summeringsrutans tjocka linje är 2,2 pt).
Varje tillägg valideras strikt som resten: ett attribut på `<u>`, `<u>` i en
`<cell>` eller utanför `<text>`, ett okänt `font` eller en ogiltig färg i
`fill` är ett `LayoutError` med rad och element.

### Partialerna

`stilar` (nu även `kolumnrubrik` och `sidfot`), `brevhuvud` (loggan centrerad,
byråns namn utan logga, mottagarens namn och postadress i `<block
at="window">`), `betalningsuppgifter` ("FAKTURA NR …", "Ange <u>endast
fakturanummer</u> vid betalning tack!", uppgiftsblocket klient · fakturadag ·
förfallodag · ärendenr · bankgiro, dröjsmålsräntan), `avrakning` (ny:
Avräkning | Underlag | Andel | Belopp) och `sidfot` (linje, sigill, byråns namn,
telefon, webbplats, "Arvoden bankgiro … · VAT nr: … · Godkänd för F-skatt" på
varje sida). Byråns uppgifter kommer ur organisationsinställningarna, aldrig
ur mallen.

### Vy-modellen

`FakturaView` får (bara presentation, inga belopp räknas om):
`recipientLines`, `clientName`, `dueDate`, `payable`, byråns telefon,
webbplats, bankgiro, momsregistreringsnummer (härlett SE + org.nr + 01 med
`vatNumberFromOrgNumber`, samma som kostnadsräkningen) och sigill,
`settlementRows` och `totals` (exkl moms, moms, inkl moms ur fakturans belopp
och verifikatets moms).

**Avräkningstabellen (#151):** nedbrytningens rader (`SettlementRow`) får
`basisOre`, `shareBips` och `role` (`basis` = bygger underlaget, står i
Underlag; `subtotal` = mellansumma, utelämnas). Procenten står inte längre i
etiketten. Tabellens räknade rader summerar exakt till totalen; skiljer några
ören läggs raden "Öresutjämning" till. Nedbrytningar sparade före tillägget
saknar fälten och ritas rad för rad som förut, utan utjämning.

**Skiljetecknet** i sidfoten är mittpunkten " · " (WinAnsi), som
kostnadsräkningens sidfot — byråns tidigare "∽" finns inte i
standardteckensnittens kodning.

**Sidmått:** ISO-A4 (595,28 × 841,89 pt), marginaler 20 mm så att innehållet
slutar där fönsteradressen slutar (20 mm från högerkanten). Första sidans flöde
börjar 215 pt ned (under fönstret, som kostnadsräkningens rubrik).

## Tillägg 2026-11-29 — byråns mallar, standardversioner och HTML-mallarnas slutläge

Beslutat av Ulrik 2026-11-29 (#2311; intag #153), innan koden för byråns mallar
byggs.

1. **Standardmallarna ligger i koden** med nyckel och en heltalsversion
   (`STANDARD_TEMPLATES`). Versionen höjs när standardens layout ändras med
   avsikt, i samma PR som skriver om de gyllene filerna (`UPDATE_GOLDEN=1`).
2. **Byråns kopia** sparar `engineKey` och `basedOnVersion` och skrivs aldrig
   över av en uppgradering. Dokumentmallar visar "Standard vN finns" när
   standarden är nyare. Byrån tar in den genom att ta bort sin kopia och
   kopiera igen.
3. **Kopian innehåller bara huvudmallen.** Delarna (partials) följer AVA: de
   läses ur standardmallens källa i den version som körs.
4. **Vy-modellerna** (`FakturaView`, `KrDocumentView`) ändras bara additivt: ett
   fält tas aldrig bort och byter aldrig namn, så att en sparad kopia alltid går
   att rita (samma regel som migrationerna).
5. **Går en byråmall ändå inte att rita** ritas dokumentet med standardmallen och
   ett meddelande visas där genereringen startades; i den uppskjutna vägen
   loggas det.
6. **HTML-mallarna** (utan `engineKey`) används bara av Generera dokument.
   Slutläget: brev, fullmakt och avtal flyttas till motorn i en egen förfrågan,
   och då tas HTML-vägen bort (`renderHandlebars` för dokument och
   utskriftsdialogen). Två mallspråk är en övergång, inte ett slutläge.

## Tillägg 2026-11-30 — kostnadsräkningen i motorn (#2315; intag #153)

Kostnadsräkningen ritas nu i motorn, ur standardmallen `KOSTNADSRAKNING` v1
(`templates/kostnadsrakning.ts`) eller byråns kopia, med `KrDocumentView` som
kontext (oförändrad). Den egna ritkoden i `render-pdf.ts` och HTML-mallen
"Kostnadsräkning till rätten" (`kostnadsrakning-template.ts`, seedraden) är
borta; byråers egna HTML-mallar ligger kvar som HTML-mallar.

Golden-filerna (`test/unit/lib/documents/kostnadsrakning-golden.test.ts`)
skrevs mot den gamla ritkoden före bytet och jämför ritoperationerna oberoende
av ordning: text, teckensnitt, storlek och färg exakt, positioner och mått inom
0,5 pt (hårt mellanslag räknas som mellanslag, avslutande blanktecken bort).

### Språket växer med två saker

| Tillägg | Var | Betydelse |
|---|---|---|
| `indent` | `<text>`, `<rule>` | Vänsterkanten flyttas in i ramen (pt/mm). En text radbryts inom det som är kvar; avsnittsrubrikerna står 5 pt in med `<u>` under. |
| `width` | `<rule>` | Linjens längd från `indent`; utan `width` går linjen till ramens högerkant. Summastrecket står bara över talkolumnen. |

Båda är längder som inte får vara negativa; ett ogiltigt värde är ett
`LayoutError` som resten.

### Textläget

`renderDocumentPdf` tar `textMode`: `plain` (standard) förenklar typografiska
tecken som fakturan alltid gjort (`toWinAnsi`: tankstreck → "-"), och
`typographic` ritar allt som standardteckensnittens kodning har (tankstreck,
citattecken), som kostnadsräkningen alltid gjort — `PdfWriter` ersätter det som
saknas. Kostnadsräkningen använder `typographic`, så att "kl. 09:00–11:10" står
kvar som förut.

### Reserven och datumet

Byråns mall och reserven går genom samma funktion för båda dokumenten
(`renderWithAgencyTemplate`, `documents/agency-template.ts`). Dialogen visar
reserven och stänger sig då inte själv; rättshjälpens väg loggar den.
Kostnadsräkningens PDF dateras med yrkandet (`yrkandeDate`), aldrig klockan.
Kostnadsräkningens delar heter `kr-…` (brevhuvud, rubrik, sammanställning,
noter, underskrift, sidfot, sidnummer, arbetsredogörelse); fakturans delar
följer fakturans vy och ingår inte.


## Tillägg 2026-12-08 — ärendedokumenten i motorn (#2407; intag #171)

Riktningen beslutad av Ulrik i intaget; designen granskad och godkänd.
Tillägget skrivs i delar av arbetsordrarna i samma förfrågan; det här är
beslut 2. Kontext: ärendedokument (brev, fullmakt, avtal) ska ha byråns
brevhuvud och sidfot och gå att redigera i Word efter att AVA fyllt i dem, men
HTML-mallarna (2026-11-29 §6) har inget brevhuvud och ritas inte av motorn.

### Beslut 2 — ärendedokumenten

- **Mallen:** en mall för Generera dokument har `engineKey` NULL och
  `markup = LAYOUT` (kolumnen `document_templates.markup`, migration 0067,
  expand). Byrån har hur många som helst: det unika indexet från 0064 gäller
  bara rader med `engine_key`. `NULL` i `markup` är HTML, som alla äldre
  rader; en motormall är alltid layoutspråk. `templateMarkup(t)`
  (`documents/template-source.ts`) läser språket. En mall går bara till
  layoutspråket, aldrig tillbaka (`documentTemplate.create`/`update` tar bara
  emot `markup: "LAYOUT"`).
- **Kontexten** är `MatterDocumentView` (`buildMatterDocumentView`,
  `client/templates/matter-document-view.ts`): HTML-mallarnas
  `TemplateContext` oförändrad, så att befintliga variabler gäller, plus
  brevfälten som delarna läser: `logo`, `footerSeal`, `organizationName`,
  `recipientLines` (den valda mottagarens namn och postadress),
  `organizationPhone`, `organizationWebsite`, `organizationBankgiro` och
  `organizationVatNumber`. De byggs med fakturans funktioner (`footerFields`,
  `postalAddressLines`), som delas och inte kopieras. Vy-modellen ändras bara
  additivt (2026-11-29 §4).
- **Delarna** följer AVA (2026-11-29 §3): `stilar`, `brevhuvud` och `sidfot`
  ur `SHARED_PARTIALS` och den nya `dokumentstilar` (`rubrik1`–`rubrik3`).
  Skelettet `arendedokument(namn, kropp)` (`templates/arendedokument.ts`) har
  fakturans `<document>`: A4, Times, marginaler 20 mm, flödet under fönstret
  och mallens namn som titel. AVA:s standardmallar för ärendedokument
  (Fullmakt, Stämningsansökan, Avtal, Förlikningsavtal, Besvärsskrivelse)
  ligger i samma fil.
- **Kompileringen:** när dokumentet skapas kompileras mallen **utan** strikt
  läge (`compileDocumentMarkup(…, { strict: false })`): en uppgift som saknas
  (ingen mottagare, ingen klient) blir tom text, som i HTML-mallarna. Strikt
  läge fäller en uppslagning under `null`, och `recipient`, `klient` och
  `client` är `null` när uppgiften saknas. Förhandsgranskningen kompilerar
  strikt mot ett fullt exempel (`renderArendedokumentExample`), så ett
  felstavat fält fångas när mallen skrivs. Fakturan och kostnadsräkningen
  kompileras strikt som förut.
- **Ingen standardreserv** (2026-11-29 §5 gäller motordokumenten): varje
  ärendedokument är sin egen mall, så ett fel visas där dokumentet skapades och
  inget sparas.

### Alternativ

(e) En ny `engineKey` för ärendedokument: varje nyckel får bara en mall per
byrå, så det unika indexet skulle behöva bytas (DROP INDEX, inte additivt), och
äldre kod kan inte tolka raden (okänt enum-värde).

## Tillägg 2026-12-08 — Word som motorns andra utdata (#2406; intag #171)

Riktningen beslutad av Ulrik i intaget; designen granskad. Beslut 2
(ärendedokumenten) står i tillägget ovan; beslut 3 och 4 (språkets tillägg
och HTML-mallarnas omvandling) står nedan.

### Kontext

Ärendedokument (brev, fullmakt, avtal) ska gå att redigera i Word efter att
AVA fyllt i dem, med byråns brevhuvud och sidfot. Motorn ritade bara PDF, och
HTML-mallarna (tillägget 2026-11-29 §6) har inget brevhuvud och ger HTML.

### Beslut 1 — Word är motorns andra utdata

`drawLayoutDocx(layout, images, date)` (ren TS i
`src/lib/shared/documents/docx/`, inget DOM och inget pdf-lib) gör ett
`LayoutDocument` till en .docx. `renderDocumentDocx(input)`
(`src/lib/client/documents/render-document-docx.ts`) är ingången, som
`renderDocumentPdf`: samma mall, kontext, bilder och datum. Reglerna båda
utdata följer (bildnamnen, sidnumren bara i sidhuvud/sidfot, ingen
sidbrytning i ett fast flöde) står på ett ställe, `layout-rules.ts`, med samma
`LayoutError`.

Skrivaren är **vår egen** OOXML/ZIP-skrivare (okomprimerad ZIP, CRC-32),
flyttad ur `tooling/scripts/docx.ts` (#970) till `docx/zip.ts`; seeden
importerar sin fasta DOCX (`docx/simple-docx.ts`) därifrån och får samma bytes
som förut. Inget nytt beroende. Samma indata ger samma bytes: ZIP-posternas
tid är fast och `docProps/core.xml` dateras med dokumentets datum (som PDF:en,
#2313). Texten skrivs med full Unicode (ingen WinAnsi-förenkling) och escapas
för XML; `textMode` gäller bara PDF:en.

Word-dokumentet är en **redigerbar start, inte en kopia av PDF:en**:
positionerna följer mallen, men Word bryter sidorna själv.

| Layout | Word |
|---|---|
| `<document>`: mått, marginaler, `font-family` | `w:sectPr` (`pgSz`, `pgMar`; överkanten så att första baslinjen hamnar som i PDF:en), Times New Roman eller Arial |
| `<text>` | stycke: justering, `indent`, avstånd före och efter, radavstånd exakt `leading`. Delarna blir körningar med teckensnitt (`sans` = Arial), storlek, färg, fet, kursiv, understruken |
| `<spacer>` | läggs till nästa styckes avstånd före (negativt drar av, aldrig under 0) |
| `<rule>` | stycke med underkantlinje (tjocklek, färg), indrag efter `indent` och `width` |
| `<page-break>` | sidbrytning |
| `<image src>` | inbäddad bild (`word/media`), inskalad i rutan med bildens proportioner, lästa ur PNG- eller JPEG-huvudet |
| `<table>` | tabell med fast layout och kolumnbredderna, utan ramar. `fill` = cellskuggning, en `<rule>` i tabellen = linje under raden före, `thead` med `repeat-header` = rubrikrad som upprepas |
| `<block>` | stycken i en ram (`w:framePr`) förankrad i sidan på `x`, `top` och `width`; löptexten flyttas inte |
| `<page-header>`, `<page-footer>` | sidhuvud och sidfot; `pages`: `first` = första sidan, `rest` = övriga, `all` = alla. Innehållet i en ram på bandets `top` |
| `{{pageNumber}}`, `{{pageCount}}` | fälten `PAGE` och `NUMPAGES` |
| `keep` | "håll ihop med nästa" när den kräver mer än en rad; i övrigt bryter Word sidorna |

Detaljerna som tabellen inte säger:

- Layoutens mått gäller **baslinjen**, Words radens överkant. Överkanten
  uppskattas ur första textens radavstånd (`leading − 0,2 × storleken`), för
  sidans marginal och för varje ram.
- Tabellens celler har radavståndet **minst** `leading` (en rubrikrad med
  litet `leading` klipps annars), och ingen rad delas över en sidbrytning.
  `thead` och `tfoot` hålls ihop med det som följer. En `<rule>` först i
  tabellen blir en linje över raden efter.
- En tabell i en ram (`<block>`, sidhuvud, sidfot) flyter fritt
  (`w:tblpPr`) på ramens uppskattade läge (en rad per stycke), och det som
  följer i ramen börjar en ny ram under den.
- Har något band `pages="first"` eller `"rest"` får dokumentet en egen första
  sida (`w:titlePg`) och delarna `first` och `default`.
- En bild som saknas (null) eller vars huvud inte går att läsa står inte med,
  som i PDF:en.

### Alternativ

- **(a) npm-paketet `docx` eller liknande:** nytt beroende med egen modell;
  #970 tog bort `html-to-docx` för CVE:er.
- **(c) Göra om PDF:en till Word:** ingen redigerbar löptext.
- **(d) LibreOffice på servern:** inte offline, tungt.

(Alternativ (b) och (e) i designen gäller beslut 2 och skrivs med det.)

### Konsekvenser

- \+ En mall ger både Word och PDF med samma brevhuvud och sidfot.
- \+ En skrivare för all DOCX i AVA (seeden och motorn).
- − En OOXML-delmängd att underhålla; den växer bara med språket.
- − Word-dokumentet liknar PDF:en men är inte identiskt (sidbrytningarna,
  ramarnas läge efter en tabell). Golden-filerna
  (`test/unit/lib/documents/docx/docx-golden.test.ts`) låser XML:en för
  brevets delar; en avsiktlig ändring skrivs om med `UPDATE_GOLDEN=1`.

## Tillägg 2026-12-09 — språket växer, och HTML-mallarna görs om (#2408, #2409; intag #171)

Riktningen beslutad av Ulrik i intaget; designen granskad. Fortsättningen på
tilläggen ovan (beslut 1 och 2).

### Beslut 3 — språket växer

`<b>` (fet), `<i>` (kursiv) och `<br/>` (radbrytning) tillåts i `<text>`, som
`<u>`: inga attribut. `<b>`, `<i>` och `<u>` får nästlas i varandra men inte i
sig själva (`<b>` i `<b>` är ett `LayoutError` med rad). Delarna (`TextSpan`)
har `bold`, `italic` och `underline`; en radbrytning står som `\n` i texten,
utan blanktecken runt. Blanktecken komprimeras över gränserna som förut.

- **PDF:** delar med olika teckensnitt ritas efter varandra på samma rad och
  radbryts efter sina egna bredder (`text-lines.ts`). Stilens variant och
  delens läggs ihop: fet kursiv är standardteckensnittets BoldItalic, och
  `sans` får Helveticas feta och lutande varianter också i ett Times-dokument.
  En rad i ett enda teckensnitt ritas exakt som förut (fakturans och
  kostnadsräkningens golden-filer är oförändrade).
- **Word:** delarna blir körningar med `w:b`, `w:i` och `w:u`, och `<br/>` blir
  `w:br` i samma stycke.

### Beslut 4 — HTML-mallarna görs om till layoutspråket

`htmlTemplateToLayout(html)` (`documents/html-template-to-layout.ts`, delad
och ren, ingen HTML-tolk från npm) gör om det byråernas HTML-mallar använder:

| HTML | Layoutspråket |
|---|---|
| `h1`, `h2`, `h3`–`h6` | `<text style="rubrik1">`, `rubrik2`, `rubrik3` (`dokumentstilar`) |
| `p`, `div`, text utanför ett stycke | stycken (`stycke` i `templates/arendedokument.ts`) |
| `strong`/`b`, `em`/`i`, `u`, `br` | `<b>`, `<i>`, `<u>`, `<br/>`; en markering i samma markering skrivs en gång |
| `ul`/`ol`/`li` | indragna stycken (18 pt per nivå) med • eller löpnummer |
| `span`, `a`, `html`, `body` | bara innehållet |

Attributen tas bort: layouten kommer ur delarna. Entiteterna avkodas och
escapas för layoutspråket. Handlebars-uttrycken står kvar, också blocken mellan
och inne i element; `{{{x}}}` blir `{{x}}`, eftersom motorn escapar.

Mallen görs **inte** om, och svaret säger varför (på svenska, utan mallens
innehåll), när den har ett annat element (tabell, bild, `style`, `script` …),
ett block inne i en textrad, en `li` utanför en lista, en numrerad lista med
ett Handlebars-block (numren skulle bli fel), ett Handlebars-block som börjar
och slutar i olika element, eller HTML som inte är välformad. Svaret är en
diskriminerad union: `{ ok: true, markup }` eller `{ ok: false, reason }`.
`layoutTemplateFromHtml(namn, html)` lägger skelettet `arendedokument` runt
kroppen, med namnet escapat som titel.

### Beslut 4, forts. — "Skapa nytt dokument" ritar ur motorn (#2409)

Tillägget 2026-11-29 §6 är genomfört för dialogen. "Skapa nytt dokument" ger
**Word** (förvalt) eller **PDF** ur motorn (`generateMatterDocuments`,
`client/documents/generate-matter-documents.ts`): mallen hämtas med
`documentTemplate.getById`, kontexten är `MatterDocumentView` per vald
mottagare (ett dokument utan mottagare om ingen är vald), kompileringen är inte
strikt och bilderna är byråns logga och sigill (`arendedokumentInput`, samma
indata som förhandsgranskningen). Filnamnet är `<mall> <mottagare> <datum>`
med `.docx` eller `.pdf`.

- **Alla dokument ritas innan något sparas.** Ett fel i mallen visas i dialogen
  med rad och element, och inget dokument skapas.
- **Som kostnadsräkningen:** varje dokument får `uuidv7`, registreras med
  `document.register` och sparas med `persistGeneratedDoc`, så att innehållet
  når servern genom uppladdningskön och kan öppnas via helpern eller från en
  annan webbläsare (ADR 0016, 0031/0033, 0038).
- **HTML-vägen och utskriftsfliken är borta:** ingen ny flik, ingen
  utskriftsdialog och inget `window.open`; `renderHandlebars` är borttagen
  (`TEMPLATE_HELPERS` står kvar, motorn använder dem). Motormallarna (faktura,
  kostnadsräkning) står inte bland mallarna i dialogen.
- **Övergången (#2409, borttagen i #2410):** en mall som fortfarande var HTML
  gjordes om i webbläsaren med `layoutTemplateFromHtml` när dokumentet skapades.
  Steget är borttaget; se nästa avsnitt.
- Seedens dokumentmallar är standardmallarna för ärendedokument
  (`ARENDEDOKUMENT_STANDARDMALLAR`, `markup = LAYOUT`): en källa.

### Beslut 4, slut — Dokumentmallar i layoutspråket, och HTML-mallarna görs om (#2410)

Tillägget 2026-11-29 §6 är genomfört: Dokumentmallar skriver ärendedokument i
layoutspråket, och byråernas HTML-mallar görs om en gång på servern.

- **Redigeraren:** ett ärendedokument är en sort till i samma redigerare som
  motormallarna (`TemplateKind = DocumentEngineKey | "ARENDEDOKUMENT"` i
  `documents/template-source.ts`): `useEnginePreview`, `EXAMPLE_RENDERERS` och
  `engineTemplateVariables` tar sorten. Förhandsgranskningen ritar PDF:en ur
  ärendedokumentets exempel och kompilerar **strikt**, så ett felstavat fält
  fångas när mallen skrivs; Spara går bara när mallen går att rita.
  Variabellistan är HTML-mallarnas grupper, brevfälten (`recipientLines`,
  byråns telefon, webbplats, bankgiro, momsregistreringsnummer, `logo`,
  `footerSeal`), hjälpfunktionerna och delarna `stilar`, `dokumentstilar`,
  `brevhuvud` och `sidfot`.
- **"Ny mall"** börjar med skelettet `arendedokument` (`NY_ARENDEDOKUMENTMALL`:
  brevhuvud, fönsteradress, sidfot, en rubrik och ett stycke) och sparar med
  `markup: "LAYOUT"`. En HTML-mall som öppnas visas omgjord
  (`storedTemplateAsLayout`) och sparas i layoutspråket; går den inte att göra
  om visas orsaken i redigeraren och i listan.
- **Uppstartsfyllningen** "dokumentmallar i layoutspråket"
  (`server/jobs/layout-templates-backfill.ts`, i `STARTUP_BACKFILLS`, tas bort
  senast 2027-03-31): för varje byrå görs varje levande mall utan `engine_key`
  och utan `markup` om med `layoutTemplateFromHtml`. Går det skapas en **ny**
  rad i layoutspråket (uuid, samma namn, beskrivning, kategori och skapare,
  `markup = 'LAYOUT'`) och den gamla raden **mjukraderas** (`deleted_at`), i en
  transaktion genom repona (ADR 0020), så att originalet finns kvar i
  databasen. Går det inte lämnas mallen orörd. Fyllningen skriver aldrig över en
  mall, rör inte motormallar eller raderade rader och är idempotent. Loggen
  säger bara antal (`N gjorda om, M kvar i HTML, K fel`); ett fel för en mall
  stoppar inte de andra. En ändring som en offline-klient köade på en HTML-mall
  som sedan gjorts om får `NOT_FOUND` vid uppspelningen och syns i kön som i dag.
- **"Skapa nytt dokument":** övergången är borttagen. En mall som är HTML går
  inte att välja, och under mallväljaren står "N mallar är skrivna i HTML och
  behöver skrivas om i Dokumentmallar." (bara när N > 0).

#### Konsekvenser

- \+ Ett mallspråk för alla dokument; HTML-vägen är borta (§6 klar).
- \+ Inget går förlorat: originalet ligger kvar mjukraderat, och en mall som
  inte går att göra om står kvar med orsaken.
- − En mall med något omvandlaren inte klarar (tabell, bild …) skrivs om för
  hand innan den går att välja i "Skapa nytt dokument".
- − En backad release visar en layoutmall som text i den gamla HTML-vägen tills
  nästa release; inget går förlorat.
