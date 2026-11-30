/**
 * Golden-filer för kostnadsräkningens PDF (#2315, ADR 0042): utseendet låst
 * innan kostnadsräkningen flyttas till dokumentmotorn, så att standardmallen
 * bevisligen ritar samma dokument som den gamla ritkoden.
 *
 * Jämförelsen är på ritoperationsnivå (`goldenPages`): varje text med
 * teckensnitt, storlek och färg, varje linje med färg och tjocklek, varje bild
 * — sida för sida, oberoende av ritordning. Text, teckensnitt, storlek och färg
 * ska vara exakt lika; positioner, mått och tjocklekar får skilja högst 0,5 pt.
 * Titel, ämne och sidstorlek jämförs exakt. Svepet låser sidbrytningarna: vilka
 * texter som hamnar på vilken sida för 30–45 långa poster.
 *
 * Ändras kostnadsräkningens layout med avsikt: kör `UPDATE_GOLDEN=1 bun test
 * test/unit/lib/documents/kostnadsrakning-golden.test.ts`, granska diffen och
 * höj standardmallens version.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest-compat";
import { z } from "zod";
import { renderKostnadsrakningPdf } from "@/lib/client/kostnadsrakning/render-pdf";
import { parseJsonWith } from "@/lib/shared/parse-json";
import { KR_FIXTURES, krRenderInput, krSweep } from "../../../helpers/kostnadsrakning-fixtures";
import { diffPage, goldenPages } from "../../../helpers/pdf-golden-ops";

const GOLDEN_DIR = join(import.meta.dir, "../../../fixtures/kostnadsrakning-golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
/** Största tillåtna skillnad i position, mått och tjocklek (pt). */
const TOLERANCE = 0.5;

const goldenSchema = z.object({
  title: z.string(),
  subject: z.string(),
  pageSizes: z.array(z.tuple([z.number(), z.number()])),
  pages: z.array(z.array(z.string())),
});

/** Det som jämförs: metadata, sidstorlekar och ritoperationerna per sida. */
type Golden = z.infer<typeof goldenSchema>;

async function goldenOf(bytes: Uint8Array): Promise<Golden> {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  return {
    title: doc.getTitle() ?? "",
    subject: doc.getSubject() ?? "",
    pageSizes: doc.getPages().map((p): [number, number] => [p.getWidth(), p.getHeight()]),
    pages: await goldenPages(bytes),
  };
}

/** Golden-filen `name` — skrivs först med `UPDATE_GOLDEN=1`. */
function readGolden(name: string, actual: unknown): unknown {
  const file = join(GOLDEN_DIR, `${name}.json`);
  if (UPDATE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, `${JSON.stringify(actual, null, 1)}\n`);
  }
  return parseJsonWith(z.unknown(), readFileSync(file, "utf8"));
}

function expectSameDocument(actual: Golden, expected: Golden): void {
  expect({ title: actual.title, subject: actual.subject, pageSizes: actual.pageSizes }).toEqual({ title: expected.title, subject: expected.subject, pageSizes: expected.pageSizes });
  expect(actual.pages.length).toBe(expected.pages.length);
  expected.pages.forEach((page, i) => expect({ page: i + 1, ...diffPage(page, actual.pages[i] ?? [], TOLERANCE) }).toEqual({ page: i + 1, missing: [], extra: [] }));
}

/** Sidbrytningarna: texterna (utan positioner) per sida. */
function textsPerPage(g: Golden): string[][] {
  return g.pages.map((ops) => ops.filter((op) => op.startsWith("text|")).map((op) => op.slice(0, op.lastIndexOf("|"))));
}

describe("kostnadsräkningens PDF — låst utseende (#2315)", () => {
  for (const [name, input] of Object.entries(KR_FIXTURES)) {
    it(`${name}: samma ritoperationer, sidor och metadata`, async () => {
      const actual = await goldenOf(await renderKostnadsrakningPdf(krRenderInput(input)));
      expect(actual.pages.flat().length).toBeGreaterThan(10);
      expectSameDocument(actual, goldenSchema.parse(readGolden(name, actual)));
    });
  }

  it("sidbrytningarna: redogörelser med 30–45 långa poster bryts på låsta ställen", async () => {
    const hashes: Record<string, string> = {};
    for (let n = 30; n <= 45; n++) {
      const actual = await goldenOf(await renderKostnadsrakningPdf(krRenderInput(krSweep(n))));
      hashes[String(n)] = createHash("sha256").update(JSON.stringify(textsPerPage(actual))).digest("hex");
    }
    expect(hashes).toEqual(readGolden("sweep-tid", hashes));
  });

  it("jämförelsen ser en flyttad text, ett bytt teckensnitt och en text som saknas", () => {
    const page = ["text|Times-Roman 12|0 0 0|Summa|72 100", "rule|0 0 0|0.5 72 533 90"];
    expect(diffPage(page, ["rule|0 0 0|0.9 72.4 533 90.5", "text|Times-Roman 12|0 0 0|Summa|72.5 99.5"], TOLERANCE)).toEqual({ missing: [], extra: [] });
    expect(diffPage(page, ["text|Times-Roman 12|0 0 0|Summa|73 100", "rule|0 0 0|0.5 72 533 90"], TOLERANCE).missing).toEqual([page[0]]);
    expect(diffPage(page, ["text|Times-Bold 12|0 0 0|Summa|72 100", "rule|0 0 0|0.5 72 533 90"], TOLERANCE).extra).toEqual(["text|Times-Bold 12|0 0 0|Summa|72 100"]);
    expect(diffPage(page, [page[1] ?? ""], TOLERANCE).missing).toEqual([page[0]]);
  });
});
