/**
 * E2E (#1345): en jurist (inte administratör) registrerar tid i ärendet.
 *
 * `timeEntry.create` kräver nu att ärendet och juristen finns i byrån och
 * avvisar setup-fält (annan användare, eget á-pris, fakturakoppling,
 * skapad-datum) för icke-administratörer. UI:t skickar inga sådana fält — det
 * här testet visar att det vanliga flödet fortsätter fungera för en jurist.
 */

import type { Locator, Page } from "@playwright/test";
import { matterLabel } from "../../src/lib/shared/matter-label";

import {
  DEMO_BASE_URL, expect, fetchDemoSeed, matterIdWith, seedDemoConfig, seedDemoLogin, showPanel, test, type DemoSeed,
} from "./_demo-test";

test("en jurist registrerar tid i ärendet och posten syns i tidslistan", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  const meta = await (await page.request.get(`${base}/.ava/meta.json`)).json() as {
    organizationId: string;
    users: Array<{ id: string; name: string; role: string }>;
  };
  const lawyer = meta.users.find((u) => u.role === "LAWYER");
  expect(lawyer, "demon har en jurist").toBeDefined();
  await seedDemoConfig(page, { principalId: lawyer?.id ?? "", organizationId: meta.organizationId, authorName: lawyer?.name ?? "" });
  const matterId = matterIdWith(await fetchDemoSeed(page, base), "timeEntries");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });
  await tid.getByRole("button", { name: /Registrera tid/ }).click();

  const dialog = page.getByRole("dialog", { name: "Registrera tid" });
  const description = "E2E: genomgång av stämningsansökan (#1345)";
  await dialog.getByLabel("Beskrivning *").fill(description);
  await dialog.locator("button[type=submit]").click();

  await expect(dialog).toHaveCount(0);
  await expect(tid.getByText(description)).toBeVisible();
});

/*
 * #1520: rättshjälpens takvarning syns där man arbetar i ärendet — i
 * ärendehuvudet oavsett vilken panel som är öppen, och i tidssektionen. Tid
 * upp till taket registreras i UI:t (demon håller den i minnet), så varningen
 * ska dyka upp direkt utan omladdning.
 */
const WARNING = /Närmar sig taket|Taket passerat/;

/** Första aktiva rättshjälpsärendet (id-sorterat → stabilt) och dess timtak. */
function rattshjalpMatter(seed: DemoSeed): { id: string; capTimmar: number } {
  const matters = seed.matters as Array<DemoSeed["matters"][number] & { rattshjalpMaxTimmar?: number | null }>;
  const hit = matters.filter((m) => m.paymentMethod === "RATTSHJALP" && m.status === "ACTIVE")
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  if (!hit) throw new Error("seeden saknar aktivt rättshjälpsärende");
  return { id: hit.id, capTimmar: hit.rattshjalpMaxTimmar ?? 100 };
}

test("rättshjälp över taket: varningen i huvudet med en annan panel öppen och i tidssektionen", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const matter = rattshjalpMatter(await fetchDemoSeed(page, base));

  await page.goto(`${base}/matters/${matter.id}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });

  // Hela taket i en post → över tröskeln oavsett vad ärendet redan har.
  await tid.getByRole("button", { name: /Registrera tid/ }).click();
  const dialog = page.getByRole("dialog", { name: "Registrera tid" });
  await dialog.getByLabel("Tid (h) *").fill(String(matter.capTimmar));
  await dialog.getByLabel("Beskrivning *").fill("E2E: huvudförhandling (#1520)");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toHaveCount(0);

  // Tidsregistreringen blockeras inte — posten finns, och varningen visas.
  await expect(tid.getByText("E2E: huvudförhandling (#1520)")).toBeVisible();
  await expect(tid.getByText(WARNING)).toBeVisible();

  const header = page.getByTestId("matter-header");
  await expect(header.getByText(WARNING)).toBeVisible();

  // En annan panel i samma grupp som Tid → huvudets varning står kvar.
  await showPanel(page, "Utlägg");
  await expect(page.getByRole("region", { name: "Utlägg" }).last()).toBeVisible();
  await expect(header.getByText(WARNING)).toBeVisible();
});

/*
 * #1529: milersättning som utlägg. Juristen anger resan i ärendets Utlägg-sektion
 * och raden syns i listan med mil × kr/mil exkl. moms och 25 % pålagd moms.
 */
test("en milersättning läggs in i ärendet och syns i utläggslistan med moms", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const matterId = matterIdWith(await fetchDemoSeed(page, base), "expenses");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  await showPanel(page, "Utlägg");
  const utlagg = page.getByRole("region", { name: "Utlägg" }).last();
  await expect(utlagg).toBeVisible({ timeout: 25_000 });
  await utlagg.getByRole("button", { name: "+ Milersättning" }).click();

  const dialog = page.getByRole("dialog", { name: "Milersättning" });
  await dialog.getByLabel("Från *").fill("E2E-start");
  await dialog.getByLabel("Till *").fill("E2E-mål");
  await dialog.getByLabel("Antal mil *").fill("3,5");
  await dialog.getByLabel("Kr/mil *").fill("25");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toHaveCount(0);

  const row = utlagg.getByRole("row").filter({ hasText: "Milersättning E2E-start – E2E-mål, 3,5 mil à 25 kr" });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/88,00/);
  await expect(row).toContainText(/22,00/);
  await expect(row).toContainText(/110,00/);
});

/*
 * #1545: tid matas in i timmar med decimal. "1,33" är inte ett tillåtet värde
 * (6-minutersintervall och kvartar) och ger ett fel i stället för att avrundas;
 * "1,5" sparas och raden visar "1,5".
 */
test("tidssidan: tid i timmar — 1,33 ger fel, 1,5 sparas och visas som 1,5", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const seed = await fetchDemoSeed(page, base);
  const matter = seed.matters.find((m) => m.status === "ACTIVE" && m.matterNumber);
  expect(matter, "demon har ett aktivt ärende").toBeDefined();

  await page.goto(`${base}/time/`, { waitUntil: "load" });
  await page.getByRole("button", { name: /\+ Registrera tid/ }).click();
  await page.getByLabel("Ärende *").fill(matterLabel({ matterNumber: matter?.matterNumber ?? "", title: matter?.title ?? "", matterType: matter?.matterType ?? null }));
  const description = "E2E: tid i timmar (#1545)";
  await page.getByLabel("Beskrivning *").fill(description);

  const hours = page.getByLabel("Tid (h) *");
  await hours.fill("1,33");
  await expect(page.getByRole("alert").filter({ hasText: "Ändra värdet" })).toBeVisible();
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await expect(page.getByText(description)).toHaveCount(0);

  await hours.fill("1,5");
  await expect(page.getByRole("alert").filter({ hasText: "Ändra värdet" })).toHaveCount(0);
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: description })).toContainText("1,5");
});

/** Överkanten (px) på cellens första textrad. */
function firstLineTop(cell: Locator): Promise<number> {
  return cell.evaluate((td) => {
    const range = document.createRange();
    range.selectNodeContents(td);
    return range.getClientRects()[0]?.top ?? Number.NaN;
  });
}

/*
 * #1752: datacellerna i DataTable är toppjusterade. En lång beskrivning som
 * bryts över flera rader ska inte flytta datumet ner till mitten av raden.
 */
test("en beskrivning över flera rader: datumet står i höjd med beskrivningens första rad", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const matterId = matterIdWith(await fetchDemoSeed(page, base), "timeEntries");

  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });
  await tid.getByRole("button", { name: /Registrera tid/ }).click();

  const dialog = page.getByRole("dialog", { name: "Registrera tid" });
  const description = `E2E (#1752): ${"genomgång av handlingar inför huvudförhandlingen ".repeat(8)}`.trim();
  await dialog.getByLabel("Beskrivning *").fill(description);
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toHaveCount(0);

  const row = tid.locator("tbody tr", { hasText: "E2E (#1752)" });
  const descCell = row.locator("td", { hasText: "E2E (#1752)" });
  await expect(descCell).toBeVisible();
  const dateCell = row.locator("td").first();

  const lineHeight = await descCell.evaluate((td) => parseFloat(getComputedStyle(td).lineHeight));
  const descBox = await descCell.boundingBox();
  expect(descBox?.height ?? 0, "beskrivningen bryts över flera rader").toBeGreaterThan(lineHeight * 2);
  expect(await dateCell.evaluate((td) => getComputedStyle(td).verticalAlign)).toBe("top");

  expect(Math.abs(await firstLineTop(dateCell) - await firstLineTop(descCell))).toBeLessThanOrEqual(2);
});

/*
 * #2042: en tidspost registrerad i fel ärende flyttas till rätt ärende i
 * Ändra tidregistrering på /time. Posten syns sedan i målärendets tidslista.
 * Timpriset mot målärendet prövas i routerns och procedurkörningens tester.
 */
test("en post flyttas till ett annat ärende i Ändra tidregistrering", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const seed = await fetchDemoSeed(page, base);
  const [from, to] = seed.matters.filter((m) => m.status === "ACTIVE" && m.matterNumber)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!from || !to) throw new Error("demon saknar två aktiva ärenden");
  const label = (m: typeof from) => matterLabel({ ...m, matterNumber: m.matterNumber ?? "" });

  await page.goto(`${base}/time/`, { waitUntil: "load" });
  await page.getByRole("button", { name: /\+ Registrera tid/ }).click();
  await page.getByLabel("Ärende *").fill(label(from));
  const description = "E2E: registrerad i fel ärende (#2042)";
  await page.getByLabel("Beskrivning *").fill(description);
  await page.getByRole("button", { name: "Spara", exact: true }).click();

  const row = page.getByRole("row").filter({ hasText: description });
  await expect(row).toContainText(from.matterNumber ?? "");
  await row.getByRole("button", { name: "Ändra" }).click();
  const dialog = page.getByRole("dialog", { name: "Ändra tidregistrering" });
  await expect(dialog.getByLabel("Ärende")).toHaveValue(label(from));
  await dialog.getByLabel("Ärende").fill(label(to));
  await dialog.getByRole("button", { name: "Spara" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText(to.matterNumber ?? "");

  await page.goto(`${base}/matters/${to.id}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });
  await expect(tid.getByText(description)).toBeVisible();
});

/*
 * #2043: två tidsposter som hamnat i fel ärende markeras i tidslistan på /time
 * och flyttas tillsammans till rätt ärende. Båda syns sedan i målärendets
 * tidslista. Låsregeln prövas i komponenttesterna.
 */
/** Registrera en post i ärendet via formuläret på /time. */
async function register(page: Page, matterLabel: string, description: string): Promise<void> {
  await page.getByRole("button", { name: /\+ Registrera tid/ }).click();
  await page.getByLabel("Ärende *").fill(matterLabel);
  await page.getByLabel("Beskrivning *").fill(description);
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: description })).toBeVisible();
}

test("två markerade tidsposter flyttas till ett annat ärende", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const seed = await fetchDemoSeed(page, base);
  const [from, to] = seed.matters.filter((m) => m.status === "ACTIVE" && m.matterNumber)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!from || !to) throw new Error("demon saknar två aktiva ärenden");
  const label = (m: typeof from) => matterLabel({ ...m, matterNumber: m.matterNumber ?? "" });
  const first = "E2E: första posten i fel ärende (#2043)";
  const second = "E2E: andra posten i fel ärende (#2043)";

  await page.goto(`${base}/time/`, { waitUntil: "load" });
  await register(page, label(from), first);
  await register(page, label(from), second);

  for (const description of [first, second]) {
    await page.getByRole("row").filter({ hasText: description }).getByRole("checkbox", { name: "Markera rad" }).check();
  }
  await page.getByRole("button", { name: "Flytta till ärende… (2)" }).click();
  const dialog = page.getByRole("dialog", { name: "Flytta till ärende" });
  await dialog.getByLabel("2 tidsposter flyttas till:").fill(label(to));
  await dialog.getByRole("button", { name: "Flytta" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Flytta till ärende/ })).toHaveCount(0);

  await page.goto(`${base}/matters/${to.id}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });
  await expect(tid.getByText(first)).toBeVisible();
  await expect(tid.getByText(second)).toBeVisible();
});

/*
 * #2096: Tidregistrering visar en dag i taget, med pilar som byter dag. En
 * vald period (Från/Till) går före dagen, och Rensa ger tillbaka samma dag.
 */
test("tidslistan visar en dag i taget och bläddrar med pilarna", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const seed = await fetchDemoSeed(page, base);
  const matter = seed.matters.find((m) => m.status === "ACTIVE" && m.matterNumber);
  if (!matter) throw new Error("demon saknar ett aktivt ärende");
  const description = "E2E: dagsbläddring (#2096)";
  const row = page.getByRole("row").filter({ hasText: description });
  const dayName = (name: string) => page.getByText(name, { exact: true });

  await page.goto(`${base}/time/`, { waitUntil: "load" });
  await expect(dayName("Idag")).toBeVisible({ timeout: 30_000 });
  await register(page, matterLabel({ ...matter, matterNumber: matter.matterNumber ?? "" }), description);

  await page.getByRole("button", { name: "Föregående dag" }).click();
  await expect(dayName("Igår")).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.getByLabel("Från").fill("2000-01-01");
  await expect(dayName("Igår")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nästa dag" })).toHaveCount(0);
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: "Rensa" }).click();
  await expect(dayName("Igår")).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "Nästa dag" }).click();
  await expect(dayName("Idag")).toBeVisible();
  await expect(row).toBeVisible();
});

/*
 * #2097: pilarna vid formulärets Datum * stegar datumet en dag. Formulärets
 * datum är skilt från listans dag, och efter Spara börjar formuläret åter på idag.
 */
test("pilarna vid Datum * registrerar tid på igår, och formuläret börjar åter på idag", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const seed = await fetchDemoSeed(page, base);
  const matter = seed.matters.find((m) => m.status === "ACTIVE" && m.matterNumber);
  if (!matter) throw new Error("demon saknar ett aktivt ärende");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
  const description = "E2E: igår via pilen (#2097)";
  const row = page.getByRole("row").filter({ hasText: description });
  const form = page.locator("form", { has: page.getByRole("button", { name: "Spara", exact: true }) });
  const date = form.getByLabel("Datum *");

  await page.goto(`${base}/time/`, { waitUntil: "load" });
  await expect(page.getByText("Idag", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /\+ Registrera tid/ }).click();
  await expect(date).toHaveValue(today);
  await form.getByRole("button", { name: "Föregående dag" }).click();
  await expect(date).not.toHaveValue(today);
  await form.getByRole("button", { name: "Nästa dag" }).click();
  await expect(date).toHaveValue(today);

  await form.getByRole("button", { name: "Föregående dag" }).click();
  await form.getByLabel("Ärende *").fill(matterLabel({ ...matter, matterNumber: matter.matterNumber ?? "" }));
  await form.getByLabel("Beskrivning *").fill(description);
  await form.getByRole("button", { name: "Spara", exact: true }).click();
  // Medan sparandet pågår heter knappen "Sparar..." och `form` matchar inget:
  // vänta tills formuläret med Datum-fältet verkligen är stängt.
  await expect(page.locator("form", { has: page.getByLabel("Datum *") })).toHaveCount(0);
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "Föregående dag" }).click();
  await expect(page.getByText("Igår", { exact: true })).toBeVisible();
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: /\+ Registrera tid/ }).click();
  await expect(date).toHaveValue(today);
});

/*
 * #2295: en plats i Inställningar → Resor, och en ny arbetspost som nämner
 * platsen ger ett resförslag. Spara sparar arbetsposten, tidsspillan,
 * milersättningen och parkeringen; Tid och Utlägg visar raderna. Platsen är påhittad.
 */
test("resförslaget: en ny arbetspost som nämner en plats sparar tidsspillan, milersättning och parkering", async ({ page, baseURL }) => {
  const base = (baseURL ?? DEMO_BASE_URL).replace(/\/+$/, "");
  await seedDemoLogin(page, base);
  const place = `Påhittort${Date.now()}`;
  await page.goto(`${base}/settings/`);
  await showPanel(page, "Resor");
  await page.getByLabel("Namn", { exact: true }).fill(place);
  await page.getByLabel("Mil t/r").fill("3");
  await page.getByRole("button", { name: "Lägg till" }).click();
  await expect(page.getByRole("row").filter({ hasText: place })).toBeVisible({ timeout: 25_000 });

  const matterId = matterIdWith(await fetchDemoSeed(page, base), "timeEntries");
  await page.goto(`${base}/matters/${matterId}/`, { waitUntil: "load" });
  const tid = page.getByRole("region", { name: "Tid" }).last();
  await expect(tid).toBeVisible({ timeout: 25_000 });
  await tid.getByRole("button", { name: /Registrera tid/ }).click();
  const dialog = page.getByRole("dialog", { name: "Registrera tid" });
  await dialog.getByLabel("Beskrivning *").fill(`E2E: förhandling i ${place} (#2295)`);
  const travel = dialog.getByRole("region", { name: "Resförslag" });
  await expect(travel.getByText(`Resa – ${place}`)).toBeVisible();
  await travel.getByLabel("Kr/mil").fill("25");
  await travel.getByLabel("Belopp (SEK, exkl. moms)").fill("45");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toHaveCount(0);

  await expect(tid.getByText(`E2E: förhandling i ${place} (#2295)`)).toBeVisible();
  await expect(tid.getByText(`Spilltid i samband med resa från kontoret – ${place} t/r`)).toBeVisible();
  await showPanel(page, "Utlägg");
  const utlagg = page.getByRole("region", { name: "Utlägg" }).last();
  await expect(utlagg.getByText(new RegExp(`Milersättning Kontoret – ${place}`))).toBeVisible({ timeout: 25_000 });
  await expect(utlagg.getByText("Parkeringsavgift").first()).toBeVisible();
});
