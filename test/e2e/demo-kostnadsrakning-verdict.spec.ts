/**
 * E2E (demo): kostnadsräkningens väg från "väntar på dom" till faktura.
 *
 *   Ärendet vars KR väntar på dom → "Registrera beslut" (dömt belopp + prutning)
 *   → "Skapa faktura" → domstolsfakturan finns, med sitt fakturadokument.
 *
 * Flödet är TVÅ steg, inte ett: servern läser prutningen ur beslutet, så
 * verdict-dialogen bekräftar bara att fakturan ska skapas.
 *
 * Varför en egen spec (#996): `demo-invoice-document.spec.ts` hade en gren som
 * skulle köra den här vägen, men letade efter en knapp `Ange dom + prutning` —
 * en etikett som bara fanns i `BILLING_FLOWS.pendingBanner` och aldrig
 * renderades av något. Grenen var villkorad (`if (count())`) och hoppades
 * därför tyst över vid varje körning. Här är den ovillkorlig: hittas inte
 * knappen FALLER testet.
 *
 * Ärendet slås upp ur seeden — vilket brottmål som står kvar i väntan bestäms
 * av scenariodispatchern (#882), inte av den här filen.
 */

import type { Page } from "@playwright/test";
import { DEMO_BASE_URL, fetchDemoSeed, matterWithKrStatus, seedDemoLogin, test, expect, showPanel, type DemoSeed } from "./_demo-test";

/** Belopp domstolen dömer ut respektive prutar, i kronor. */
const AWARDED_KR = 12_000;
const PRUTNING_KR = 1_500;

test("kostnadsräkning som väntar på dom: registrera beslut → skapa faktura", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);

  const seed = await fetchDemoSeed(page, base);
  const matterId = matterWithKrStatus(seed, "INSKICKAD");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  // KR-kortet visar väntetillståndet — det som saknades i demon före #882.
  await expect(page.getByText(/Väntar på dom/i).first()).toBeVisible({ timeout: 30_000 });

  // Fakturor på ärendet INNAN flödet. Utan den här mätningen kunde slut-
  // assertionen nedan gå igenom på en faktura som redan låg där.
  const invoiceLinks = page.locator('main a[href*="/invoices/"]');
  const invoicesBefore = await invoiceLinks.count();

  // Ett steg räcker inte: fakturaknappen finns INTE förrän beslutet är
  // registrerat. (Panelens egen "+ Skapa faktura" har plustecknet i namnet och
  // matchas inte av det förankrade uttrycket.)
  await expect(page.getByRole("button", { name: /^Skapa faktura$/ })).toHaveCount(0);

  // Steg 1: domstolens beslut. Ovillkorligt — knappen SKA finnas i det här läget.
  await page.getByRole("button", { name: /^Registrera beslut$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Registrera domstolens beslut/i)).toBeVisible();
  await dialog.getByLabel(/Dömt belopp/i).fill(String(AWARDED_KR));
  await dialog.getByLabel(/Prutning/i).fill(String(PRUTNING_KR));
  await dialog.getByRole("button", { name: /^Spara beslut$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  // Faktureringslistan visar kostnadsräkningens livscykel, inte körningens status (#1860).
  await expect(page.getByRole("cell", { name: "Beslutad", exact: true })).toBeVisible({ timeout: 15_000 });

  // Steg 2: fakturan skapas ur beslutet (dialogen tar inget belopp — servern
  // läser det ur KR:n). Att knappen dyker upp FÖRST nu är hela poängen med att
  // flödet är tvådelat.
  await page.getByRole("button", { name: /^Skapa faktura$/ }).click();
  const verdict = page.getByRole("dialog");
  await expect(verdict.getByText(/Skapa faktura från beslut/i)).toBeVisible({ timeout: 15_000 });
  await expect(verdict.getByText(/Dömt belopp/i)).toBeVisible();
  await verdict.getByRole("button", { name: /^Skapa faktura$/ }).click();
  await expect(verdict).toBeHidden({ timeout: 20_000 });

  // Resultatet: en NY faktura på ärendet, och kostnadsräkningen är inte längre
  // i väntan.
  await expect(async () => {
    expect(await invoiceLinks.count()).toBeGreaterThan(invoicesBefore);
  }).toPass({ timeout: 20_000 });
  await expect(page.getByText(/Väntar på dom/i)).toHaveCount(0);

  // Ett ärende kan ha flera kostnadsräkningar (#1892): efter fakturan erbjuder
  // menyn en ny kostnadsräkning till domstol.
  await page.getByRole("button", { name: "+ Skapa faktura" }).click();
  await expect(page.getByRole("button", { name: "Kostnadsräkning till domstol" })).toBeVisible({ timeout: 15_000 });
});

/**
 * Flera kostnadsräkningar kan vänta samtidigt (#2299): i brottmålet som väntar
 * på dom erbjuder menyn också en ny kostnadsräkning till domstol.
 */
test("kostnadsräkning som väntar på dom: menyn erbjuder en ny kostnadsräkning", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);

  const seed = await fetchDemoSeed(page, base);
  const matterId = matterWithKrStatus(seed, "INSKICKAD");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  await expect(page.getByText(/Väntar på dom/i).first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "+ Skapa faktura" }).click();
  await expect(page.getByRole("button", { name: "Kostnadsräkning till domstol" })).toBeVisible({ timeout: 15_000 });
});

/**
 * Överklagandespåret (#828 steg 6). Ärendet vilar i ÖVERKLAGAD, så knappen
 * "Registrera hovrättens beslut" — den enda vägen till ett SLUTGILTIGT beslut —
 * går att köra. Före det här fanns spåret bara i koden: ingen KR i demon lämnade
 * någonsin BESLUTAD, så varken överklagandet eller hovrättsbeslutet syntes.
 */
test("överklagad kostnadsräkning: hovrättens beslut är slutgiltigt", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);

  const seed = await fetchDemoSeed(page, base);
  const matterId = matterWithKrStatus(seed, "OVERKLAGAD");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  // Faktureringslistan säger att kostnadsräkningen är överklagad (#1860).
  await expect(page.getByRole("cell", { name: "Överklagad", exact: true })).toBeVisible({ timeout: 30_000 });
  // Ett överklagande är inte avgjort: varken fakturering eller ett nytt
  // överklagande ska erbjudas medan hovrätten har målet.
  await expect(page.getByRole("button", { name: /^Registrera hovrättens beslut$/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Skapa faktura$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Överklaga prutning$/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Registrera hovrättens beslut$/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Dömt belopp/i).fill(String(AWARDED_KR));
  await dialog.getByRole("button", { name: /^Spara beslut$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // Hovrättens beslut är slutgiltigt: fakturering öppnas, och det finns inget
  // mer att överklaga.
  await expect(page.getByRole("button", { name: /^Skapa faktura$/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Överklaga prutning$/ })).toHaveCount(0);
});

/**
 * Fakturan ur en kostnadsräkning görs om och beslutet rättas (#2359):
 * Beslutad → Skapa faktura → "Fel på fakturan?" → Makulera → Beslutad igen,
 * med "Rätta beslut" och "Skapa faktura" på kortet → beslutet rättas.
 * Demots seed har ingen kostnadsräkning i FAKTURERAD, så testet bygger upp
 * läget själv från den beslutade och ändrar inte seeden.
 */
const CORRECTED_KR = 8_000;

test("faktura ur en kostnadsräkning: makulera, tillbaka till Beslutad, och rätta beslutet", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const matterId = matterWithKrStatus(await fetchDemoSeed(page, base), "BESLUTAD");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  const invoiceLinks = page.locator('main a[href*="/invoices/"]');
  await expect(page.getByRole("button", { name: /^Skapa faktura$/ })).toBeVisible({ timeout: 30_000 });
  const before = new Set(await invoiceLinks.evaluateAll((as) => as.map((a) => a.getAttribute("href"))));

  // Fakturan ur beslutet.
  await page.getByRole("button", { name: /^Skapa faktura$/ }).click();
  const verdict = page.getByRole("dialog");
  await verdict.getByRole("button", { name: /^Skapa faktura$/ }).click();
  await expect(verdict).toBeHidden({ timeout: 20_000 });
  let href: string | null = null;
  await expect(async () => {
    const after = await invoiceLinks.evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    href = after.find((h) => h !== null && !before.has(h)) ?? null;
    expect(href).not.toBeNull();
  }).toPass({ timeout: 20_000 });

  // Fel på fakturan? → Makulera.
  await page.locator(`main a[href="${String(href)}"]`).first().click();
  await page.getByRole("button", { name: "Fel på fakturan?" }).click({ timeout: 30_000 });
  const redo = page.getByRole("dialog");
  await expect(redo.getByText(/går tillbaka till Beslutad/)).toBeVisible();
  await redo.getByRole("button", { name: /^Makulera faktura / }).click();
  await expect(redo).toBeHidden({ timeout: 20_000 });

  // Kostnadsräkningen är Beslutad igen, med Rätta beslut och Skapa faktura.
  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  await expect(page.getByRole("cell", { name: "Beslutad", exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Skapa faktura$/ })).toBeVisible();
  await page.getByRole("button", { name: /^Rätta beslut$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Rätta beslut")).toBeVisible();
  await dialog.getByLabel(/Dömt belopp/i).fill(String(CORRECTED_KR));
  await dialog.getByRole("button", { name: /^Spara beslut$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Rätta beslut$/ })).toBeVisible();
});

/**
 * Rättshjälp: slutregleringens fakturor ur en kostnadsräkning görs om
 * tillsammans och slutregleras igen (#2360).
 *
 *   Betalarens faktura → "Fel på fakturan?" → Gör om slutregleringen (båda
 *   fakturorna nämns) → ärendets Fakturering: kostnadsräkningen är Beslutad
 *   igen → Skapa faktura (Slutreglera ärende) → nya fakturor.
 *
 * Slutregleringen slås upp ur seeden: en kopplad slutreglering (`krBillingRunId`)
 * där båda fakturorna är slutfakturor utan inbetalningar. Seeden ändras inte.
 */
interface SettledSeed extends DemoSeed {
  invoices: Array<DemoSeed["invoices"][number] & { invoiceType?: string }>;
  billingRuns: Array<DemoSeed["billingRuns"][number] & { invoiceId?: string | null; krBillingRunId?: string | null; recipient?: string }>;
  payments?: Array<{ invoiceId: string }>;
  writeOffs?: Array<{ invoiceId: string }>;
}

/** Betalarens faktura i en slutreglering som kan göras om, och dess ärende. */
function redoableSettlement(seed: SettledSeed): { matterId: string; payerInvoiceId: string } {
  const touched = new Set([...(seed.payments ?? []), ...(seed.writeOffs ?? [])].map((p) => p.invoiceId));
  const finals = new Set(seed.invoices.filter((i) => i.invoiceType === "FINAL" && !touched.has(i.id)).map((i) => i.id));
  const runs = seed.billingRuns.filter((r) => r.type === "FINAL" && r.krBillingRunId && r.invoiceId);
  for (const payer of runs.filter((r) => r.recipient !== "KLIENT")) {
    const pair = runs.filter((r) => r.krBillingRunId === payer.krBillingRunId && r.matterId === payer.matterId);
    if (pair.length === 2 && pair.every((r) => finals.has(r.invoiceId ?? ""))) {
      return { matterId: payer.matterId, payerInvoiceId: payer.invoiceId ?? "" };
    }
  }
  throw new Error("seeden saknar en slutreglering ur en kostnadsräkning med två obetalda slutfakturor");
}

test("rättshjälp: gör om slutregleringen och slutreglera igen", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const { matterId, payerInvoiceId } = redoableSettlement(await fetchDemoSeed(page, base));

  // Fel på fakturan? → Gör om slutregleringen: båda fakturorna nämns.
  await page.goto(`${base}/invoices/${payerInvoiceId}/`, { waitUntil: "load" });
  await page.getByRole("button", { name: "Fel på fakturan?" }).click({ timeout: 30_000 });
  const redo = page.getByRole("dialog");
  await expect(redo.getByText(/skapades tillsammans när kostnadsräkningen slutreglerades/)).toBeVisible({ timeout: 15_000 });
  await expect(redo.getByText(/krediteras\. En kreditfaktura/)).toHaveCount(2);
  await expect(redo.getByText(/dras av igen/)).toBeVisible();
  await redo.getByRole("button", { name: "Gör om slutregleringen" }).click();

  // Ärendets fakturering: kostnadsräkningen är Beslutad igen och slutregleras på nytt.
  await expect(page).toHaveURL(new RegExp(`id=${matterId}`), { timeout: 20_000 });
  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Fakturering");
  await expect(page.getByRole("cell", { name: "Beslutad", exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const invoiceLinks = page.locator('main a[href*="/invoices/"]');
  const before = await invoiceLinks.count();
  await settleFromKrCard(page);
  await expect(async () => {
    expect(await invoiceLinks.count()).toBeGreaterThan(before);
  }).toPass({ timeout: 20_000 });
});

/** "Skapa faktura" på kostnadsräkningens kort öppnar slutregleringen; fakturorna skapas. */
async function settleFromKrCard(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Skapa faktura$/ }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog").filter({ hasText: "Slutreglera ärende" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Skapa fakturor" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}
