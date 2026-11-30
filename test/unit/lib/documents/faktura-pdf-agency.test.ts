/**
 * Fakturan ur byråns fakturamall (#2313, ADR 0042): byråns mall när den finns,
 * standardmallen annars, och standardmallen som reserv när byråns mall inte går
 * att rita — med samma vy, så beloppen är desamma.
 */
import { describe, it, expect } from "vitest-compat";
import { fakturaPdfDate, renderAgencyFakturaPdf, renderFakturaPdf } from "@/lib/client/documents/faktura-pdf";
import type { FakturaView } from "@/lib/client/kostnadsrakning/faktura-template";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { FAKTURA_FIXTURES } from "../../../helpers/faktura-fixtures";
import { pdfPageTexts } from "../../../helpers/pdf-text";

const view = (): FakturaView => {
  const make = FAKTURA_FIXTURES["slutfaktura"];
  if (!make) throw new Error("fixturen slutfaktura saknas");
  return make();
};
const DATE = new Date("2026-06-30T00:00:00Z");
const AGENCY = { content: `<document title="{{heading}}">{{> stilar}}<text>Byråns egen: {{total}}</text></document>` };

describe("renderAgencyFakturaPdf", () => {
  it("ritar med byråns mall när den finns, med standardmallens delar", async () => {
    const pdf = await renderAgencyFakturaPdf(view(), DATE, AGENCY);
    expect(pdf.fallback).toBe(false);
    const [page = []] = await pdfPageTexts(pdf.bytes);
    expect(page).toEqual([`Byråns egen: ${view().total}`.replace(/[  ]/g, " ")]);
  });

  it("utan byråns mall: standardmallen, samma bytes som renderFakturaPdf", async () => {
    const pdf = await renderAgencyFakturaPdf(view(), DATE, null);
    expect(pdf.fallback).toBe(false);
    expect(pdf.bytes).toEqual(await renderFakturaPdf(view(), undefined, DATE));
  });

  it("byråns mall går inte att rita → standardmallen, samma belopp, fallback", async () => {
    const pdf = await renderAgencyFakturaPdf(view(), DATE, { content: "<document>{{#if}}</document>" });
    expect(pdf.fallback).toBe(true);
    expect(pdf.bytes).toEqual(await renderFakturaPdf(view(), undefined, DATE));
  });

  it("ett okänt fält i byråns mall är också ett fel som ger reserven", async () => {
    const pdf = await renderAgencyFakturaPdf(view(), DATE, { content: "<document><text>{{finnsInte}}</text></document>" });
    expect(pdf.fallback).toBe(true);
  });

  it("utan byråns mall finns ingen reserv: standardmallens fel kastas", async () => {
    // En vy utan fälten standardmallen läser: strikt Handlebars ger LayoutError.
    const empty = {} as FakturaView; // avsiktligt ofullständig vy, bara för felvägen
    await expect(renderAgencyFakturaPdf(empty, DATE, null)).rejects.toBeInstanceOf(LayoutError);
  });
});

describe("fakturaPdfDate", () => {
  it("fakturadagen när den finns", () => {
    expect(fakturaPdfDate("2026-06-30")).toEqual(new Date("2026-06-30"));
    expect(fakturaPdfDate(DATE)).toEqual(DATE);
  });

  it("i dag för en faktura utan fakturadag", () => {
    const before = Date.now();
    const date = fakturaPdfDate(null).getTime();
    expect(date).toBeGreaterThanOrEqual(before);
    expect(date).toBeLessThanOrEqual(Date.now());
  });
});
