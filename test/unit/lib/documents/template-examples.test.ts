/**
 * Mallredigerarens exempel (#2314): standardmallen ritas ur exemplet, samma
 * mall ger samma PDF, och ett fel i byråns mall blir `LayoutError`.
 */
import { describe, it, expect } from "vitest-compat";
import { renderTemplateExample } from "@/lib/client/documents/template-examples";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";
import { pdfPageTexts } from "../../../helpers/pdf-text";

const STANDARD = STANDARD_TEMPLATES.FAKTURA.source.template;

describe("renderTemplateExample", () => {
  it("ritar fakturan ur exemplet med påhittade uppgifter, likadant varje gång", async () => {
    const bytes = await renderTemplateExample("FAKTURA", STANDARD);
    const [first = []] = await pdfPageTexts(bytes);
    expect(first.join(" ")).toContain("F-2026-0001");
    expect(await renderTemplateExample("FAKTURA", STANDARD)).toEqual(bytes);
  });

  it("byråns huvudmall ritas med standardmallens delar", async () => {
    const [page = []] = await pdfPageTexts(await renderTemplateExample("FAKTURA", "<document>{{> stilar}}<text>{{upper heading}}</text></document>"));
    expect(page).toEqual(["FAKTURA"]);
  });

  it("ett fel i mallen kastar LayoutError med raden", async () => {
    const error: unknown = await renderTemplateExample("FAKTURA", "<document><foo/></document>").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LayoutError);
    expect(String(error)).toMatch(/Rad 1: <foo>/);
  });
});

describe("renderTemplateExample — kostnadsräkningen (#2315)", () => {
  const KR_STANDARD = STANDARD_TEMPLATES.KOSTNADSRAKNING.source.template;

  it("ritar kostnadsräkningen ur exemplet, med arbetsredogörelsen, likadant varje gång", async () => {
    const bytes = await renderTemplateExample("KOSTNADSRAKNING", KR_STANDARD);
    const pages = await pdfPageTexts(bytes);
    expect(pages[0]).toContain("KOSTNADSRÄKNING i mål B 1-26");
    expect(pages[1]).toContain("ARBETSREDOGÖRELSE");
    expect(await renderTemplateExample("KOSTNADSRAKNING", KR_STANDARD)).toEqual(bytes);
  });

  it("byråns huvudmall ritas med standardmallens delar", async () => {
    const [page = []] = await pdfPageTexts(await renderTemplateExample("KOSTNADSRAKNING", "<document>{{> kr-rubrik}}</document>"));
    expect(page).toEqual(["KOSTNADSRÄKNING i mål B 1-26", "Faktura-/ärendenr:", "2026-0001 Anges vid betalning", "Bankgiro: 000-0000"]);
  });
});
