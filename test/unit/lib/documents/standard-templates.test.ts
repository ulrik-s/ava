/**
 * Standardregistret (#2312): varje motordokument har en standardmall, och
 * `templateSourceFor` väljer byråns huvudmall med standardmallens delar.
 */
import { describe, expect, it } from "bun:test";
import { FAKTURA_BREV_TEMPLATE } from "@/lib/shared/documents/templates/faktura-brev";
import { KOSTNADSRAKNING_TEMPLATE } from "@/lib/shared/documents/templates/kostnadsrakning";
import { STANDARD_TEMPLATES, templateSourceFor } from "@/lib/shared/documents/templates/standard";
import { DOCUMENT_ENGINE_KEY_LABELS, documentEngineKeySchema } from "@/lib/shared/schemas/enums";

describe("STANDARD_TEMPLATES", () => {
  it("fakturan är version 1 av fakturabrevet", () => {
    expect(STANDARD_TEMPLATES.FAKTURA).toEqual({ name: "Faktura", version: 1, source: FAKTURA_BREV_TEMPLATE });
  });

  it("kostnadsräkningen är version 1 av kostnadsräkningsmallen (#2315)", () => {
    expect(STANDARD_TEMPLATES.KOSTNADSRAKNING).toEqual({ name: "Kostnadsräkning", version: 1, source: KOSTNADSRAKNING_TEMPLATE });
    expect(templateSourceFor("KOSTNADSRAKNING", null)).toBe(KOSTNADSRAKNING_TEMPLATE);
  });

  it("varje sort har en standardmall", () => {
    expect(Object.keys(STANDARD_TEMPLATES).sort()).toEqual(Object.keys(DOCUMENT_ENGINE_KEY_LABELS).sort());
  });
});

describe("documentEngineKeySchema", () => {
  it("tar bara kända sorter", () => {
    expect(documentEngineKeySchema.parse("FAKTURA")).toBe("FAKTURA");
    expect(documentEngineKeySchema.safeParse("BREV").success).toBe(false);
    expect(DOCUMENT_ENGINE_KEY_LABELS.FAKTURA).toBe("Faktura");
    expect(documentEngineKeySchema.parse("KOSTNADSRAKNING")).toBe("KOSTNADSRAKNING");
    expect(DOCUMENT_ENGINE_KEY_LABELS.KOSTNADSRAKNING).toBe("Kostnadsräkning");
  });
});

describe("templateSourceFor", () => {
  it("utan byråmall blir det standardmallen", () => {
    expect(templateSourceFor("FAKTURA", null)).toBe(FAKTURA_BREV_TEMPLATE);
  });

  it("med byråmall: byråns huvudmall och standardmallens delar", () => {
    expect(templateSourceFor("FAKTURA", { content: "<document>byrå</document>" })).toEqual({
      template: "<document>byrå</document>",
      partials: FAKTURA_BREV_TEMPLATE.partials,
    });
  });
});
