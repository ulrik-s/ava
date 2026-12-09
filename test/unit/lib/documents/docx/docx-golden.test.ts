/**
 * Golden-filer för Word-utdata (#2406, ADR 0042): ett brev med de delade
 * delarna `stilar`, `brevhuvud` och `sidfot` ur fakturans exempel, plus ett
 * sidhuvud på övriga sidor med sidfälten. `word/document.xml`, sidhuvudena
 * och sidfötterna låses tecken för tecken (ett stycke, en tabell och en rad
 * per rad i filen, så att diffen går att läsa).
 *
 * Ändras Word-utdata med avsikt: kör `UPDATE_GOLDEN=1 bun test
 * test/unit/lib/documents/docx/docx-golden.test.ts` och granska diffen.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest-compat";
import { renderDocumentDocx } from "@/lib/client/documents/render-document-docx";
import { fakturaExampleView } from "@/lib/client/documents/template-examples";
import { SHARED_PARTIALS } from "@/lib/shared/documents/templates/partials";
import { readZip, zipText } from "../../../../helpers/docx-zip";

const GOLDEN_DIR = join(import.meta.dir, "../../../../fixtures/docx-golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";

const BREV = `
<document size="A4" margin-top="60" margin-right="20mm" margin-bottom="85" margin-left="20mm"
          font-family="times" title="Brev {{matterNumber}}" subject="Brev">
{{> stilar}}
{{> sidfot}}
<page-header pages="rest" top="40"><text style="sidfot" align="right">{{organizationName}} · sida {{pageNumber}} av {{pageCount}}</text></page-header>
{{> brevhuvud}}
<spacer height="155"/>
<text size="12" font="bold" leading="16">Angående ärende {{matterNumber}} – {{matterTitle}}</text>
<rule style="linje" space-before="4" space-after="10"/>
<text size="11" leading="15">Vi återkommer med <u>besked</u> så snart som möjligt.</text>
<table size="11" repeat-header="false"><col width="100"/><col width="*"/>
  <row leading="14"><cell>Klient:</cell><cell>{{clientName}}</cell></row>
  <row leading="14"><cell>Bankgiro:</cell><cell>{{organizationBankgiro}}</cell></row>
</table>
</document>`;

/** En rad per stycke, tabell och tabellrad. */
const readable = (xml: string): string => `${xml.replace(/(<w:p>|<w:tbl>|<w:tr>|<w:sectPr>)/g, "\n$1")}\n`;

function expectGolden(name: string, actual: string): void {
  const file = join(GOLDEN_DIR, name);
  if (UPDATE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual);
  }
  expect(actual).toBe(readFileSync(file, "utf8"));
}

describe("Word-utdata — låst utseende för brevets delar (#2406)", () => {
  const view = fakturaExampleView();
  const bytes = renderDocumentDocx({
    source: { template: BREV, partials: SHARED_PARTIALS }, context: view,
    images: { logo: view.logo, seal: view.footerSeal }, date: new Date("2026-06-30T00:00:00Z"),
  });

  it("paketets delar", () => {
    expect([...readZip(bytes).keys()].sort()).toEqual([
      "[Content_Types].xml", "_rels/.rels", "docProps/core.xml", "word/_rels/document.xml.rels",
      "word/_rels/footer1.xml.rels", "word/_rels/footer2.xml.rels", "word/document.xml", "word/footer1.xml",
      "word/footer2.xml", "word/header1.xml", "word/header2.xml", "word/media/image1.png", "word/media/image2.png",
    ]);
  });

  for (const part of ["document", "header1", "header2", "footer1", "footer2"]) {
    it(`word/${part}.xml`, () => {
      expectGolden(`brev-${part}.xml`, readable(zipText(bytes, `word/${part}.xml`)));
    });
  }
});
