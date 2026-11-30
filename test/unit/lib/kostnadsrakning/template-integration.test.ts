/**
 * Integrationstest: kostnadsräkningens HELA PDF (standardmallen i
 * dokumentmotorn, #2315) mot buildKostnadsrakningContext för BÅDA
 * taxa-utfallen — alla delar kommer med.
 *
 * Bug (HTML-mallen, före motorn): {{#if taxaApplies}}…{{else}}…{{/if}}
 * renderades fel → för frångångstaxa (HUF>225, taxa-applies=false) försvann
 * hela blocket → "många saker kommer inte med i PDF:en".
 */

import { describe, it, expect } from "vitest-compat";
import { renderKostnadsrakningPdf } from "@/lib/client/kostnadsrakning/render-pdf";
import { buildKostnadsrakningContext, type KostnadsrakningResult } from "@/lib/shared/billing/kostnadsrakning";
import { pdfPageTexts } from "../../../helpers/pdf-text";

const BASE = {
  matter: { matterNumber: "2026-0017", title: "Brottmål – omfattande utredning", clientName: "Test Klient" },
  defender: { name: "Anna Advokat", email: "anna@ava.demo" },
  organization: { name: "Demo Advokatbyrå AB", orgNumber: "556-1", address: "Storgatan 1" },
  courtName: "Stockholms tingsrätt",
  isTaxeArende: true,
  expenses: [
    { id: "e1", date: "2026-05-01", description: "Tåg", amount: 4500, vatRate: 600, vatIncluded: true, billable: true },
    { id: "e2", date: "2026-05-02", description: "Översättning", amount: 28000, vatRate: 2500, vatIncluded: true, billable: true },
  ],
};

async function pagesOf(ctx: KostnadsrakningResult): Promise<string[][]> {
  return pdfPageTexts(await renderKostnadsrakningPdf({ result: ctx }));
}

function contextFor(hufMinutes: number, expenses = BASE.expenses): KostnadsrakningResult {
  const start = new Date("2026-05-20T09:00:00");
  return buildKostnadsrakningContext({
    ...BASE, expenses,
    hufStart: start, hufEnd: new Date(start.getTime() + hufMinutes * 60_000),
    taxaLevel: 1, hasFTax: true,
  });
}

/** Det som ska stå i varje kostnadsräkning: referensen, försvararen, byrån och domstolen. */
function expectParties(text: string): void {
  for (const part of ["2026-0017", "Anna Advokat", "Demo Advokatbyrå AB", "Stockholms tingsrätt"]) expect(text).toContain(part);
}

describe("kostnadsräkningens PDF — full rendering", () => {
  it("taxa-applies (HUF 120 min): alla delar och utläggen i redogörelsen", async () => {
    const pages = await pagesOf(contextFor(120));
    const text = pages.flat().join(" ");
    expectParties(text);
    expect(text).toContain("ARVODE ENLIGT BROTTMÅLSTAXAN");
    expect(pages[1]).toEqual(expect.arrayContaining(["Tåg", "Översättning"]));
  });

  it("exceeds-max / frångångstaxa (HUF 300 min): dokumentet kommer med i sin helhet", async () => {
    const ctx = contextFor(300);
    expect(ctx.templateContext.taxaApplies).toBe(false);
    const pages = await pagesOf(ctx);
    const text = pages.flat().join(" ");
    expectParties(text);
    expect(text).toContain("Förhandlingstiden överstiger taxans maxgräns");
    expect(pages[1]).toEqual(expect.arrayContaining(["Tåg", "Översättning"]));
  });

  it("utan utlägg: inget utläggsavsnitt men resten ritas", async () => {
    const pages = await pagesOf(contextFor(120, []));
    expectParties(pages.flat().join(" "));
    expect(pages.flat()).not.toContain("Utlägg");
  });
});
