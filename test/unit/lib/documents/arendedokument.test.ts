/**
 * Ärendedokumenten i motorn (#2407): standardmallarna ritas till PDF ur
 * exemplet i strikt läge och ur ett ärende utan mottagare och klient i
 * icke-strikt läge, med byråns brevhuvud och sidfot ur de delade delarna.
 */
import { describe, it, expect } from "vitest-compat";
import { compileDocumentMarkup } from "@/lib/client/documents/compile-template";
import { drawLayoutPdf } from "@/lib/client/documents/render-document";
import { arendedokumentExampleView, renderArendedokumentExample } from "@/lib/client/documents/template-examples";
import { buildMatterDocumentView } from "@/lib/client/templates/matter-document-view";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { LayoutError } from "@/lib/shared/documents/markup-parser";
import { ARENDEDOKUMENT_PARTIALS, ARENDEDOKUMENT_STANDARDMALLAR, arendedokument } from "@/lib/shared/documents/templates/arendedokument";
import { SHARED_PARTIALS } from "@/lib/shared/documents/templates/partials";
import { asId } from "@/lib/shared/schemas/ids";
import { pdfPageTexts } from "../../../helpers/pdf-text";

const RUBRIKER: Readonly<Record<string, string>> = {
  Fullmakt: "Fullmakt", Stämningsansökan: "Stämningsansökan", Avtal: "Avtal",
  Förlikningsavtal: "Förlikningsavtal", Besvärsskrivelse: "Överklagan",
};

/** Ett ärende utan parter och en byrå utan uppgifter, ritat icke-strikt. */
async function renderSparse(content: string): Promise<Uint8Array> {
  const view = buildMatterDocumentView({
    matter: { id: asId<"MatterId">("m"), matterNumber: "2026-0002", title: "Tomt", status: "ACTIVE", createdAt: "2026-06-01", contacts: [] },
  });
  const markup = compileDocumentMarkup({ template: content, partials: ARENDEDOKUMENT_PARTIALS }, view, { strict: false });
  return drawLayoutPdf(buildLayout(markup), { logo: null, seal: null }, new Date(0), "typographic");
}

describe("ARENDEDOKUMENT_STANDARDMALLAR", () => {
  it("de fem standardmallarna med seedens namn och kategorier", () => {
    expect(ARENDEDOKUMENT_STANDARDMALLAR.map((m) => [m.name, m.category])).toEqual([
      ["Fullmakt", "Allmänt"], ["Stämningsansökan", "Tvist"], ["Avtal", "Avtal"],
      ["Förlikningsavtal", "Tvist"], ["Besvärsskrivelse", "Förvaltning"],
    ]);
  });

  it.each(ARENDEDOKUMENT_STANDARDMALLAR.map((m) => [m.name, m.content] as const))(
    "%s ritas ur exemplet (strikt) med brevhuvud, fönsteradress, rubrik och sidfot", async (name, content) => {
      const [page = []] = await pdfPageTexts(await renderArendedokumentExample(content));
      expect(page).toEqual(expect.arrayContaining([
        "Motpart Exempel AB", "Motpartsvägen 2", "234 56 Exempelby", RUBRIKER[name],
        "Advokatbyrån Exempel AB", "Tel: 08-000 000 00", "www.exempel.se",
      ]));
    });

  it.each(ARENDEDOKUMENT_STANDARDMALLAR.map((m) => [m.name, m.content] as const))(
    "%s ritas ur ett ärende utan mottagare och klient (icke-strikt)", async (name, content) => {
      const [page = []] = await pdfPageTexts(await renderSparse(content));
      expect(page).toContain(RUBRIKER[name]);
      expect(page).not.toContain("Motpart Exempel AB");
    });

  it("Fullmakten fyller i klienten, den inloggade och ärendenumret", async () => {
    const fullmakt = ARENDEDOKUMENT_STANDARDMALLAR.find((m) => m.name === "Fullmakt")?.content ?? "";
    const text = (await pdfPageTexts(await renderArendedokumentExample(fullmakt))).flat().join(" ");
    expect(text).toContain("Exempel Klientsson ger härmed Exempel Advokatsson rätt att företräda mig i ärende 2026-0001.");
  });
});

describe("arendedokument", () => {
  it("skelettet: A4 i Times, titeln är mallens namn och kroppen står under fönstret", () => {
    const layout = buildLayout(compileDocumentMarkup(
      { template: arendedokument("Brev", "<text>Hej</text>"), partials: ARENDEDOKUMENT_PARTIALS }, arendedokumentExampleView()));
    expect([layout.width, layout.height, layout.fontFamily, layout.title]).toEqual([595.28, 841.89, "times", "Brev"]);
    expect(layout.body.at(-1)).toMatchObject({ kind: "text" });
    expect(layout.footers).toHaveLength(1);
  });

  it("delarna stilar, brevhuvud och sidfot är de delade, plus dokumentstilar", () => {
    expect(ARENDEDOKUMENT_PARTIALS).toMatchObject(SHARED_PARTIALS);
    expect(ARENDEDOKUMENT_PARTIALS.dokumentstilar).toMatch(/name="rubrik1"[\s\S]*name="rubrik2"[\s\S]*name="rubrik3"/);
  });

  it("exemplet är strikt: ett felstavat fält kastar LayoutError", async () => {
    const error: unknown = await renderArendedokumentExample(arendedokument("Brev", "<text>{{matter.nummer}}</text>")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LayoutError);
  });
});
