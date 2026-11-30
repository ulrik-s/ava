/**
 * Kostnadsräkningen ur byråns kostnadsräkningsmall (#2315, ADR 0042 med
 * tillägget 2026-11-29): byråns mall när den finns, standardmallen annars, och
 * standardmallen som reserv när byråns mall inte går att rita — med samma vy,
 * så beloppen är desamma. Samma indata ger samma bytes.
 */
import { describe, it, expect } from "vitest-compat";
import { renderAgencyKostnadsrakningPdf, renderKostnadsrakningPdf, type RenderInput } from "@/lib/client/kostnadsrakning/render-pdf";
import { KR_FIXTURES, krRenderInput } from "../../../helpers/kostnadsrakning-fixtures";
import { pdfPageTexts } from "../../../helpers/pdf-text";

const input = (): RenderInput => {
  const fixture = KR_FIXTURES["forsvarare"];
  if (!fixture) throw new Error("fixturen forsvarare saknas");
  return krRenderInput(fixture);
};
const DATE = new Date("2026-06-24T10:00:00Z");
const AGENCY = { content: `<document title="{{title}}"><text>Byråns egen: {{totals.inclVat}}</text>{{> kr-underskrift}}</document>` };

describe("renderAgencyKostnadsrakningPdf", () => {
  it("ritar med byråns mall när den finns, med standardmallens delar", async () => {
    const pdf = await renderAgencyKostnadsrakningPdf(input(), DATE, AGENCY);
    expect(pdf.fallback).toBe(false);
    const [page = []] = await pdfPageTexts(pdf.bytes);
    expect(page).toEqual([`Byråns egen: ${input().result.document.totals.inclVat}`.replace(/[\u00A0\u202F]/g, " "), "Teststad den 24 juni 2026", "Test Testsson", "Advokat"]);
  });

  it("utan byråns mall: standardmallen, samma bytes som renderKostnadsrakningPdf", async () => {
    const pdf = await renderAgencyKostnadsrakningPdf(input(), DATE, null);
    expect(pdf.fallback).toBe(false);
    expect(pdf.bytes).toEqual(await renderKostnadsrakningPdf(input(), undefined, DATE));
  });

  it("byråns mall går inte att rita → standardmallen, samma innehåll, fallback", async () => {
    for (const content of ["<document>{{#if}}</document>", "<document><text>{{finnsInte}}</text></document>", "<document><foo/></document>"]) {
      const pdf = await renderAgencyKostnadsrakningPdf(input(), DATE, { content });
      expect(pdf.fallback).toBe(true);
      expect(pdf.bytes).toEqual(await renderKostnadsrakningPdf(input(), undefined, DATE));
    }
  });

  it("samma indata två gånger ger samma bytes, daterade med kostnadsräkningens datum", async () => {
    const first = await renderKostnadsrakningPdf(input(), undefined, DATE);
    expect(await renderKostnadsrakningPdf(input(), undefined, DATE)).toEqual(first);
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(first)).getCreationDate()).toEqual(DATE);
  });
});
