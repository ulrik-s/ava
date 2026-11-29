/**
 * E2E (demo): Rapporter visar advokatrapporten för förvald advokat och period (#1303).
 *
 * I demon lagras datum som ISO-strängar (lagret laddas från JSON). Rapporten
 * kraschade då (`getUTCFullYear is not a function`), och panelerna visade
 * "Välj jurist och period." fast både advokat och period var valda.
 */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { DEMO_BASE_URL as BASE, fetchDemoSeed, matterIdWith, seedDemoLogin, showPanel, test, expect } from "./_demo-test";

test("förvald advokat och period → Sammanfattning och Veckor visar rapporten", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  await expect(page.getByRole("heading", { name: "Rapporter", level: 1 })).toBeVisible({ timeout: 30_000 });

  const lawyer = page.getByLabel("Advokat", { exact: true });
  await expect(lawyer).not.toHaveValue("");
  const lawyerName = (await lawyer.locator("option:checked").textContent()) ?? "";

  // Sammanfattningen: advokatens namn och totaltiden.
  await expect(page.getByText("Totalt tid", { exact: true })).toBeVisible();
  await expect(page.getByText(lawyerName, { exact: true }).last()).toBeVisible();

  // Veckotabellen (flik bredvid Ärenden).
  await showPanel(page, "Veckor");
  await expect(page.getByText(/Timdebitering per vecka/)).toBeVisible();

  await expect(page.getByText("Välj jurist och period.")).toHaveCount(0);
  await expect(page.getByText(/Rapporten kunde inte hämtas/)).toHaveCount(0);
});

/** Inloggade användarens namn ur demons `.ava/meta.json`, för rollen. */
async function demoUserName(page: Page, role: string): Promise<string> {
  const meta = await (await page.request.get(`${BASE}/.ava/meta.json`)).json() as { users: Array<{ name: string; role: string }> };
  return meta.users.find((u) => u.role === role)?.name ?? "";
}

test("en Advokat ser bara sig själv i fältet Advokat (#2116)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE, "LAWYER");
  await page.goto(`${BASE}/reports/`);
  const lawyer = page.getByLabel("Advokat", { exact: true });
  await expect(lawyer).not.toHaveValue("", { timeout: 30_000 });
  await expect(lawyer.locator("option")).toHaveText([await demoUserName(page, "LAWYER")]);
});

test("en Admin väljer Alla och ser Alla i Sammanfattning (#2116)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  const lawyer = page.getByLabel("Advokat", { exact: true });
  await expect(lawyer.locator("option:checked")).toHaveText(await demoUserName(page, "ADMIN"), { timeout: 30_000 });
  await expect(lawyer.locator("option").first()).toHaveText("Alla");
  await lawyer.selectOption({ label: "Alla" });

  await expect(page.getByText("Totalt tid", { exact: true })).toBeVisible();
  const summaryLawyer = page.locator("div.uppercase", { hasText: /^Advokat$/ }).locator("xpath=following-sibling::div[1]");
  await expect(summaryLawyer).toHaveText("Alla");
  await expect(page.getByText(/andel för/)).toHaveCount(0);
  await expect(page.getByText(/Rapporten kunde inte hämtas/)).toHaveCount(0);
});

/** "−6 971,25 kr" → -697125 (öre). */
function ore(text: string): number {
  const clean = text.replace(/\s|kr/g, "").replace("−", "-").replace(",", ".");
  return Math.round(Number.parseFloat(clean) * 100);
}

test("Kundfordringar: bryggans förfallna belopp stämmer med åldersanalysen (#1312)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  await showPanel(page, "Kundfordringar");
  const panel = page.getByRole("heading", { name: "Kundfordringar" }).locator("xpath=ancestor::div[contains(@class,'dv-content-container')][1]");
  const bridgeRow = panel.getByText("varav förfallet", { exact: true }).locator("xpath=..");
  await expect(bridgeRow).toBeVisible({ timeout: 30_000 });
  const forfallet = ore((await bridgeRow.innerText()).replace("varav förfallet", ""));

  const aging = panel.getByRole("heading", { name: /Åldersanalys/ }).locator("xpath=..");
  const agingText = await aging.innerText();
  const buckets = [...agingText.matchAll(/(?:dagar)\s+(−?[\d\s]+,\d{2}\s?kr)/g)].map((m) => ore(m[1] ?? "0"));
  const agingTotal = buckets.reduce((s, b) => s + b, 0);
  expect(forfallet).toBe(agingTotal);
});

test("Exportera Excel laddar ner rapporten som CSV med de tre avsnitten (#1793)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  const button = page.getByRole("button", { name: "Exportera Excel" });
  await expect(button).toBeEnabled({ timeout: 30_000 });

  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^tidsrapport_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  const lines = (await readFile(path, "utf8")).replace(/^﻿/, "").split("\r\n");
  expect(lines[0]).toBe("Ärenden under perioden");
  expect(lines).toContain("Timdebitering per vecka");
  expect(lines).toContain("Upparbetat, icke fakturerat");
});

test("+ Milersättning i ett ärende, sedan Rapporter → Reseräkning ger en fil med resan och summan (#2296)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  const matterId = matterIdWith(await fetchDemoSeed(page, BASE), "expenses");
  await page.goto(`${BASE}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Utlägg");
  const utlagg = page.getByRole("region", { name: "Utlägg" }).last();
  await expect(utlagg).toBeVisible({ timeout: 25_000 });
  await utlagg.getByRole("button", { name: "+ Milersättning" }).click();
  const mileage = page.getByRole("dialog", { name: "Milersättning" });
  await mileage.getByLabel("Från *").fill("E2E-start");
  await mileage.getByLabel("Till *").fill("E2E-mål");
  await mileage.getByLabel("Antal mil *").fill("3,5");
  await mileage.getByLabel("Kr/mil *").fill("25");
  await mileage.locator("button[type=submit]").click();
  await expect(mileage).toHaveCount(0);

  await page.goto(`${BASE}/reports/`);
  await page.getByRole("button", { name: "Reseräkning" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: /^Reseräkning – / });
  await expect(dialog.getByText(/bilres(a|or), [\d\s,]+ km, .* att erhålla/)).toBeVisible({ timeout: 30_000 });

  const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Ladda ner" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^reserakning_\d{4}-\d{2}\.csv$/);
  const lines = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "").split("\r\n");
  expect(lines[0]).toMatch(/^Period;\p{L}+ \d{4}$/u);
  expect(lines[3]).toBe("Datum;Ärende;Från – Till;Antal km;Kr per km;Att erhålla");
  expect(lines.some((l) => l.endsWith(";E2E-start – E2E-mål;35;2,5;87,50"))).toBe(true);
  expect(lines.some((l) => l.startsWith("Summa;;;"))).toBe(true);
});

/** Kalenderdagen `n` dagar före i dag ("YYYY-MM-DD", svensk tid). */
function daysBeforeToday(n: number): string {
  const day = new Date(Date.now() - n * 86_400_000);
  return day.toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
}

test("Stapeldiagram: veckans staplar, och en stapel med tid visar ärenden som länkar (#2110)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  await expect(page.getByLabel("Advokat", { exact: true })).not.toHaveValue("", { timeout: 30_000 });
  await showPanel(page, "Stapeldiagram");

  // Vecka är förvald: sju dagsstaplar för veckan som innehåller Till (i dag).
  const dayBars = page.getByRole("button", { name: /^\p{L}+ \d{1,2} \p{L}+: [\d,]+ h$/u });
  await expect(dayBars).toHaveCount(7, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /^Vecka \d+ \d{4}/ })).toBeVisible();

  // Seeden lägger tid varannan dag bakåt från byggdagen, fördelat mellan
  // användarna: en månad bakåt från Till har säkert tid för vald advokat.
  await page.getByLabel("Till", { exact: true }).fill(daysBeforeToday(3));
  await page.getByRole("button", { name: "Månad", exact: true }).click();
  const withTime = page.getByRole("button", { name: /^Vecka \d+: (?!0 h$)[\d,]+ h$/ }).first();
  await expect(withTime).toBeVisible({ timeout: 30_000 });
  await withTime.click();
  await expect(withTime).toHaveAttribute("aria-pressed", "true");

  const matterLink = page.getByRole("link", { name: /^\d{4}-\d{4} — / }).first();
  await expect(matterLink).toBeVisible();

  const scroll = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll.width).toBeLessThanOrEqual(scroll.client);

  await matterLink.click();
  await expect(page).toHaveURL(/\/matters\//);
});

test("Stapeldiagram: pilarna stegar en stapel, och rutan minns personens vy (#2111)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/reports/`);
  await expect(page.getByLabel("Advokat", { exact: true })).not.toHaveValue("", { timeout: 30_000 });
  await page.getByLabel("Till", { exact: true }).fill(daysBeforeToday(3));
  await showPanel(page, "Stapeldiagram");

  // Vecka: "Föregående dag" flyttar den valda stapeln en dag bakåt.
  const dayBars = page.getByRole("button", { name: /^\p{L}+ \d{1,2} \p{L}+: [\d,]+ h$/u });
  await expect(dayBars).toHaveCount(7, { timeout: 30_000 });
  const pressedIndex = (): Promise<number> =>
    dayBars.evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-pressed") === "true"));
  const before = await pressedIndex();
  await page.getByRole("button", { name: "Föregående dag" }).click();
  await expect.poll(pressedIndex).toBe(before === 0 ? 6 : before - 1);

  // Månad: veckostaplar, och pilarna stegar en vecka.
  await page.getByRole("button", { name: "Månad", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Vecka \d+: [\d,]+ h$/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Föregående vecka" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nästa vecka" })).toBeVisible();

  // Lämna Rapporter och kom tillbaka utan att ladda om: Månad är kvar.
  const sidebar = page.locator("[data-desktop-sidebar]");
  await sidebar.getByRole("link", { name: "Ärenden / jävskontroll" }).click();
  await expect(page).toHaveURL(/\/matters\/?$/, { timeout: 30_000 });
  await sidebar.getByRole("link", { name: "Rapporter" }).click();
  await showPanel(page, "Stapeldiagram");
  await expect(page.getByRole("button", { name: "Månad", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
});
