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
