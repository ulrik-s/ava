/**
 * Smoke-tester mot demo-bygget: alla sidor i sidopanelen ska svara 200 och
 * rendera utan render-fel, i stället för att 404:a eller krascha.
 *
 * Kör mot en lokalt serverad `out/` (default):
 *   bun run build:demo
 *   bun tooling/scripts/serve-demo-static.ts &
 *   npx playwright test test/e2e/demo-smoke.spec.ts
 *
 * …eller mot live-demon (read-only check), på uttrycklig begäran:
 *   AVA_DEMO_BASE_URL=https://ulrik-s.github.io/ava npx playwright test test/e2e/demo-smoke.spec.ts
 *
 * Defaultet pekade förr på live-demon (#932): en "lokal" körning testade i
 * själva verket det som redan låg publicerat, inte branchen man satt på.
 */

import {
  DEMO_BASE_URL as BASE, fetchDemoSeed, matterIdWith, rowsForMatter, seedDemoLogin, test, expect, showPanel } from "./_demo-test";

test.beforeEach(async ({ page }) => {
  // Tvinga demo-tier (localhost defaultar self-hosted → 401) OCH logga in:
  // sidorna bakom auth dirigerar annars till /login, och specen hade bara
  // verifierat inloggningsskärmen om och om igen.
  await seedDemoLogin(page, BASE);
});

const ROUTES = [
  { path: "/", expectText: /Startsida|AVA/i },
  { path: "/demo/", expectText: /AVA Demo|Vill du prova/i },
  { path: "/matters/", expectText: /Ärenden|Nytt ärende/i },
  { path: "/contacts/", expectText: /Parter/i },
  { path: "/invoices/", expectText: /Fakturor/i },
  { path: "/time/", expectText: /Tidregistrering/i },
  { path: "/reports/", expectText: /Rapporter/i },
  { path: "/search/", expectText: /Sök|Dokumentsök/i },
  // /settings är fullständig i demo:n (datakälla + FSA + token-config)
  { path: "/settings/", expectText: /Inställningar/i },
  // Placeholders (Fas R17) — visar FeatureUnavailable istället för 404
  { path: "/templates/", expectText: /Dokumentmallar|Inte tillgängligt/i },
  { path: "/users/", expectText: /Användare|Inte tillgängligt/i },
];

for (const { path, expectText } of ROUTES) {
  test(`demo: ${path} renderar utan 404`, async ({ page }) => {
    const response = await page.goto(`${BASE}${path}`);
    expect(response?.status(), `HTTP-status för ${path}`).toBe(200);
    // Vänta lite så bundle:n hinner hydrera
    await expect(page.locator("body")).toContainText(expectText, { timeout: 15_000 });
    // Garantera att vi inte landat på Next.js 404-sidan. Vi kan inte
    // bara matcha textContent på body, eftersom Next.js sätter
    // 404-fallback-strängen i __next_f-payload:n för ALLA sidor (som
    // potentiell not-found-boundary). Vi kollar bara synliga element:
    // Next:s 404-sida har specifikt en <h1 class="next-error-h1">404</h1>
    // Om den är synlig så är vi på 404-sidan.
    const errorH1 = page.locator("h1.next-error-h1");
    await expect(errorH1).toHaveCount(0, { timeout: 1000 }).catch(async () => {
      // Om den finns: kolla att den inte är synlig (kan ligga i en
      // hidden notFound-boundary som inte aktiverats)
      const visible = await errorH1.isVisible().catch(() => false);
      expect(visible, `404-sida visas för ${path}`).toBe(false);
    });
  });
}

// ── Djupare tester: hydratering + navigation ──────────────────────────────

test("dokumentmallar visas (data laddas från .ava/templates/)", async ({ page }) => {
  await page.goto(`${BASE}/templates/`);
  // "Förlikningsavtal" är en seed-mall (specifik nog för strict mode)
  await expect(page.getByRole("cell", { name: "Förlikningsavtal", exact: true })).toBeVisible({ timeout: 15_000 });
});

// Standardmallarna i Dokumentmallar (#2314, ADR 0042): admin kopierar
// standardfakturan, redigeraren ritar PDF:en ur exemplet, och kopian står
// sedan i byråns lista med "Byrån har en egen" på standardmallen.
test("admin kopierar standardfakturan och ser byråns mall i listan (#2314)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await page.goto(`${BASE}/templates/`);

  const standard = page.getByRole("region", { name: "Standardmallar" }).getByRole("listitem").filter({ hasText: "Faktura" });
  await expect(standard).toContainText("Används", { timeout: 30_000 });
  await standard.getByRole("button", { name: "Kopiera till byråns mall" }).click();

  await expect(page.getByRole("heading", { name: "Redigera mall" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Spara mall" })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("button", { name: "Förhandsgranskning" }).click();
  await expect(page.getByTitle("Förhandsgranskning")).toHaveAttribute("data", /^blob:/);
  await page.getByRole("button", { name: "Spara mall" }).click();

  await expect(page.getByRole("heading", { name: "Dokumentmallar" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("cell", { name: "Faktura", exact: true })).toBeVisible();
  await expect(standard).toContainText("Byrån har en egen");
  await expect(standard.getByRole("button", { name: "Kopiera till byråns mall" })).toHaveCount(0);
});

test("ärendelistan visar seedens egna ärenden", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  await page.goto(`${BASE}/matters/`);
  // Titeln kommer ur seeden, inte ur en hårdkodad sträng — men INTE
  // `matters[0]`: seed-JSON:ens ordning är serialiseringsordning och varierar
  // mellan byggen, medan listan sorterar `createdAt DESC` med 20 per sida.
  // Seedens 21:a (äldsta) ärende ligger alltid på sida 2, så bygget som råkade
  // serialisera det äldsta först föll — ett 1/21-lotteri per bygge. Det NYASTE
  // ärendet ligger per definition överst på sida 1.
  const newest = [...seed.matters]
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0];
  await expect(page.getByText(newest?.title ?? "", { exact: false }).first()).toBeVisible({ timeout: 15_000 });
});

test("menyvalet Ärenden / jävskontroll öppnar ärendelistan (#1643)", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await page.goto(`${BASE}/`);
  await page.locator("[data-desktop-sidebar]").getByRole("link", { name: "Ärenden / jävskontroll" }).click();
  await expect(page).toHaveURL(/\/matters\/?$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Ärenden / jävskontroll", exact: true })).toBeVisible({ timeout: 15_000 });
});

test("gamla /conflicts/ skickar vidare till ärendelistan (#1643)", async ({ page }) => {
  await page.goto(`${BASE}/conflicts/`);
  await expect(page).toHaveURL(/\/matters\/?$/, { timeout: 15_000 });
});

test("kontaktlistan visar seedens egna kontakter", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  await page.goto(`${BASE}/contacts/`);
  await expect(page.getByText(seed.contacts[0]?.name ?? "", { exact: false }).first())
    .toBeVisible({ timeout: 15_000 });
});

test("matter-detalj öppnas på sitt eget id utan loop", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

  const seed = await fetchDemoSeed(page, BASE);
  const matter = seed.matters[0];
  if (!matter) throw new Error("seeden saknar ärenden");

  await page.goto(`${BASE}/matters/${matter.id}/`);
  await expect(page.locator("body")).toContainText(matter.title, { timeout: 15_000 });

  // Vänta lite och försäkra oss om att vi inte loop:ar till en redirect-sida.
  // Seed-ärenden ÄR pre-renderade (`demoStaticParams("matters/active")`), så
  // URL:en ska stå kvar — ingen __shell__-omskrivning här.
  await page.waitForTimeout(1500);
  expect(page.url(), "URL ska behålla ärendets id").toContain(matter.id);
  expect(errors, "inga script-errors").toEqual([]);
});

test("avbetalningsplaner-sidan listar seedens aktiva planer", async ({ page }) => {
  // Sidan var tom mellan #880 och #982: simuleringen ersatte populate-billing men
  // tog inte över dess faktura-livscykler. Assertionen går på ÄRENDETS titel via
  // planens faktura — så testet fäller om kedjan plan → faktura → ärende brister,
  // inte bara om tabellen råkar ha rader.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  const seed = await fetchDemoSeed(page, BASE);
  const active = seed.paymentPlans.find((p) => p.status === "ACTIVE");
  if (!active) throw new Error("seeden saknar aktiv avbetalningsplan — se #982");
  const matterId = seed.invoices.find((i) => i.id === active.invoiceId)?.matterId;
  const title = seed.matters.find((m) => m.id === matterId)?.title ?? "";

  await page.goto(`${BASE}/payment-plans/`);
  // Sidan öppnar på fliken Aktiva, så den aktiva planens ärende ska synas direkt.
  await expect(page.locator("body")).toContainText(title, { timeout: 15_000 });
  expect(errors, "inga script-errors").toEqual([]);
});

test("kontakt-detalj kraschar inte (c.children kan vara undefined)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 250)));

  // Flera kontakter — buggen satt i olika "shape" på seed-raderna, så det är
  // bredden som är poängen, inte vilka fyra kontakter det råkar vara.
  const seed = await fetchDemoSeed(page, BASE);
  for (const contact of seed.contacts.slice(0, 4)) {
    await page.goto(`${BASE}/contacts/${contact.id}/`);
    await page.waitForFunction(() => !document.body.innerText.includes("Laddar data"), { timeout: 30_000 });
    await page.waitForTimeout(1000);
  }

  expect(errors.filter((e) => e.includes("children")), "ingen children-undefined-krasch").toEqual([]);
  expect(errors.filter((e) => e.includes("TypeError")), "inga TypeErrors").toEqual([]);
});

test("faktura-detalj öppnas via __shell__-shimmen, utan loop", async ({ page }) => {
  // Fakturor pre-renderas INTE per id (`static-params.ts` returnerar bara
  // sentinellen): id:na skapas av demo-generatorn vid körning och kan inte
  // enumereras vid build. Vägen dit är shimmen — okänd URL → 404.html →
  // `/invoices/__shell__/#orig=…` → `useRouteId`. Testet fällde förr på
  // `status === 200`, vilket krävde motsatsen till den arkitekturen.
  const seed = await fetchDemoSeed(page, BASE);
  for (const invoice of seed.invoices.slice(0, 2)) {
    await page.goto(`${BASE}/invoices/${invoice.id}/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.innerText.includes("Laddar data"), { timeout: 30_000 });
    // Shimmen bär det riktiga id:t i hash:en; appen ska ha plockat upp det och
    // renderat fakturan i stället för att fastna på sentinellen.
    await expect(page.locator("body"), "fakturan ska ha laddats, inte 'kunde inte ladda'")
      .not.toContainText(/kunde inte ladda/i);
    expect(decodeURIComponent(page.url()), "id:t ska följa med genom shimmen")
      .toContain(invoice.id);
  }
});

test("matter-detalj visar seed-tider (regressionsskydd för org-id-bugen)", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && m.text().includes("hydratisera")) errors.push(m.text()); });

  const seed = await fetchDemoSeed(page, BASE);
  const matterId = matterIdWith(seed, "timeEntries");
  await page.goto(`${BASE}/matters/${matterId}/`);
  await page.waitForFunction(() => !document.body.innerText.includes("Laddar data"), { timeout: 30_000 });

  // Tidregistrerings-sektionen ska visa ärendets EGEN tidspost ur seeden.
  const entry = rowsForMatter(seed, "timeEntries", matterId)[0];
  await expect(page.getByText(entry?.description ?? "").first()).toBeVisible({ timeout: 15_000 });

  // Inga hydration-warnings i console
  expect(errors, "ProjectionHydrator får inte kasta ZodError för seed-data").toEqual([]);
});

test("matter-detalj visar tabell-rader för fakturor/utlägg/tider", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  const matterId = matterIdWith(seed, "timeEntries", "expenses");
  await page.goto(`${BASE}/matters/${matterId}/`);
  await page.waitForFunction(() => !document.body.innerText.includes("Laddar data"), { timeout: 30_000 });

  // RETRY-matchers, inte ett `textContent()`-ögonblick: `waitForFunction` ovan
  // väntar på "Laddar data", men appens första platshållare är "Laddar…" — en
  // ögonblicksbild kan alltså tas medan sidan fortfarande bootar. `useInnerText`
  // håller dessutom Next:s `__next_f`-script utanför matchningen, så en
  // NaN-sträng i script-payloaden inte kan fälla (eller rädda) testet.
  const body = page.locator("body");
  const opts = { useInnerText: true, timeout: 15_000 } as const;
  // Utlägget kommer ur seeden — samma rad som ska stå i tabellen.
  const expense = rowsForMatter(seed, "expenses", matterId)[0];
  await showPanel(page, "Utlägg");
  await expect(body, "Utlägg ska visas på matter-detalj").toContainText(expense?.description ?? "", opts);
  // Tid-rad: decimaltimmar (#1542), totalen i rubriken "(totalt 1,5 h)"
  await showPanel(page, "Tid");
  await expect(body, "Tid-rader ska visas").toContainText(/\(totalt \d[\d\s]*(,\d{1,2})? h\)/, opts);
  // Inga "NaN kr" eller "Invalid Date" från brutna fält
  await expect(body, "Inga NaN-belopp").not.toContainText(/NaN kr|Invalid Date/, opts);
});

test("matter-detalj visar seed-dokument", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  const matterId = matterIdWith(seed, "documents");
  await page.goto(`${BASE}/matters/${matterId}/`);
  await page.waitForFunction(() => !document.body.innerText.includes("Laddar data"), { timeout: 30_000 });

  const doc = rowsForMatter(seed, "documents", matterId)[0];
  await expect(page.getByText(doc?.title ?? "").first()).toBeVisible({ timeout: 15_000 });
});

test("SPA-fallback redirectar till app-shellen vid 404", async ({ page }) => {
  await page.goto(`${BASE}/matters/m-doesnt-exist-here/`);
  // 404.html → location.replace → app-shell hydraterar
  // Slutligen ska vi se nav-länken till Ärenden (alltså sidebar:n är synlig)
  await expect(page.locator("nav").getByRole("link", { name: /Ärenden/ })).toBeVisible({ timeout: 15_000 });
});

// #1542: registrerad tid visas i decimaltimmar med svenskt decimalkomma,
// aldrig som H:MM, och kolumnrubriken bär enheten "h".
// #2095: pilarna på Startsidan stegar en dag i taget från den valda dagen.
test("Startsidan: pilarna stegar en dag bakåt och framåt", async ({ page }) => {
  await page.goto(`${BASE}/`);
  const label = page.getByRole("heading", { name: "Startsida", level: 1 }).locator("xpath=following-sibling::p");
  await expect(label).toHaveText("Idag", { timeout: 30_000 });
  const day = (name: string) => page.getByRole("group", { name: "Dag" }).getByRole("button", { name });
  const pressed = page.getByRole("group", { name: "Dag" }).locator('button[aria-pressed="true"]');
  // Sidhuvudets pilar: Stapeldiagrammet (#2112) har egna med samma namn.
  const stepper = page.getByRole("group", { name: "Dag" }).locator("xpath=..");
  const arrow = (name: string) => stepper.getByRole("button", { name });
  await arrow("Föregående dag").click();
  await expect(label).toHaveText("Igår");
  await expect(day("Igår")).toHaveAttribute("aria-pressed", "true");
  await arrow("Föregående dag").click();
  await expect(pressed).toHaveCount(0);
  await arrow("Nästa dag").click();
  await arrow("Nästa dag").click();
  await expect(label).toHaveText("Idag");
  await expect(day("Idag")).toHaveAttribute("aria-pressed", "true");
});

// #2112: Stapeldiagram på Startsidan, med den inloggades tid från i dag.
test("Startsidan: Stapeldiagram visar dagens stapel vald, tas bort med × och kommer tillbaka", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/`);
  const chartTab = page.getByRole("tab", { name: /^Stapeldiagram/ });
  await expect(chartTab).toBeVisible({ timeout: 30_000 });
  const today = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "long", timeZone: "Europe/Stockholm" }).format(new Date());
  const selected = page.getByRole("button", { name: /^\p{L}+ \d{1,2} \p{L}+: [\d,]+ h$/u, pressed: true });
  await expect(selected).toHaveCount(1, { timeout: 30_000 });
  await expect(selected).toHaveAttribute("aria-label", new RegExp(` ${today}: `));

  await chartTab.locator(".dv-default-tab-action").click();
  await expect(chartTab).toHaveCount(0);
  await page.getByRole("button", { name: "Lägg till ruta" }).click();
  await page.getByRole("menuitem", { name: "Stapeldiagram" }).click();
  await expect(chartTab).toBeVisible();
});

// #2386: staplarna sprids jämnt över rutans bredd i stället för att samlas till vänster.
test("Startsidan: Stapeldiagrammet sprider veckans staplar jämnt över rutans bredd", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 956 });
  await seedDemoLogin(page, BASE);
  await page.goto(`${BASE}/`);
  await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "Vecka" }).click();
  const bars = page.getByRole("button", { name: /^\p{L}+ \d{1,2} \p{L}+: [\d,]+ h$/u });
  await expect(bars).toHaveCount(7, { timeout: 30_000 });
  // Stapelns förälder är raden, och radens förälder är rutan som skrollar i sidled.
  const box = await bars.first().locator("xpath=../..").boundingBox();
  const first = await bars.first().boundingBox();
  const last = await bars.last().boundingBox();
  if (!box || !first || !last) throw new Error("diagrammet syns inte");
  const left = first.x - box.x;
  const right = box.x + box.width - (last.x + last.width);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(8);
  expect(left).toBeGreaterThan(8);
  expect(right).toBeLessThan(box.width / 8);
  for (const b of await bars.all()) expect((await b.boundingBox())?.width).toBe(40);
});

test("tidssidan visar registrerad tid i decimaltimmar", async ({ page }) => {
  await page.goto(`${BASE}/time/`);
  // Sidan öppnas på idag (#2096); en tidig Från visar alla demons poster.
  await page.getByLabel("Från").fill("2000-01-01");
  await expect(page.getByText(/^Totalt: \d[\d\s]*(,\d{1,2})? h$/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("columnheader", { name: /^Tid \(h\)/ })).toBeVisible();

  const cells = page.locator("tbody td span.font-mono");
  await expect(cells.first()).toBeVisible({ timeout: 30_000 });
  const values = await cells.allInnerTexts();
  expect(values.length).toBeGreaterThan(0);
  for (const v of values) expect(v).toMatch(/^\d[\d\s]*(,\d{1,2})?$/);
});

// #1543: fakturans tidsspecifikation visar tiden i decimaltimmar, som resten
// av appen ("1,5 h", "2 h") — aldrig med punkt eller fast en decimal ("2.0 h").
test("faktura-detalj visar tidsspecifikationen i decimaltimmar", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  const entry = seed.timeEntries.find((te) => te.invoiceId && te.minutes && te.minutes % 60 === 0);
  expect(entry, "demodatan ska ha en fakturerad tidspost med hela timmar").toBeDefined();
  await page.goto(`${BASE}/invoices/${entry?.invoiceId ?? ""}/`, { waitUntil: "domcontentloaded" });
  const row = page.locator("tr", { hasText: entry?.description ?? "" }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(`${(entry?.minutes ?? 0) / 60} h`);
  await expect(page.locator("body")).not.toContainText(/\d\.\d h/);
});

// #1868: Parter söker med samma regel som Välj klient — "efternamn förnamn"
// hittar kontakten, vilket den gamla delsträngssökningen i repot inte gjorde.
test("Parter: en sökning 'efternamn förnamn' hittar kontakten", async ({ page }) => {
  const seed = await fetchDemoSeed(page, BASE);
  expect(seed.contacts.some((c) => c.name === "Cecilia Carlsson"), "demodatan ska ha kontakten Cecilia Carlsson").toBe(true);
  await page.goto(`${BASE}/contacts/`, { waitUntil: "domcontentloaded" });
  await page.getByPlaceholder("Sök parter...").fill("Carlsson Cecilia");
  await expect(page.locator("tr", { hasText: "Cecilia Carlsson" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("tr", { hasText: "Anna Andersson" })).toHaveCount(0);
});
