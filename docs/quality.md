# Kvalitetsstack

Översikt över verktyg, mått och pipeline som håller AVA-kodbasen i trim.

## Verktygskedja

## Repositoriestruktur

```
ava/
├── src/
│   ├── app/             # Next.js App Router (sidor, layouts, routes)
│   ├── components/      # React-komponenter (delad UI)
│   └── lib/
│       ├── client/      # browser-only: demo/, sync/, firma/, fsa/, calendar/ …
│       ├── server/      # tRPC routers, data-store, adapters, ports, auth, events, rules
│       └── shared/      # zod-schemas + ramverks-agnostiska helpers (single source of truth)
├── test/
│   ├── unit/            # bun:test enhets-/komponenttester
│   ├── integration/     # seed-smoke + cross-router-tester
│   ├── setup/           # bun:test-preloads (happy-dom + jest-dom + cleanup)
│   ├── bun-compat.ts    # vitest→bun:test-shim (vi-API)
│   └── e2e/             # Playwright (demo-svit, OIDC-login, keep-both)
├── tooling/
│   ├── config/          # eslint, playwright, knip, jscpd, dependency-cruiser
│   ├── docker/          # docker-compose, nginx, web-image, optional auth-server
│   └── scripts/         # seed-data, build-demo, generate-manifest, add-user
├── reports/             # CI-artefakter (coverage, jscpd, playwright-report)
├── data/                # local-only artifacts (storage/, ej incheckat)
├── docs/                # dokumentation (denna fil + arkitektur, auth, deploy)
└── ... rotkonfig som måste ligga i roten (next, postcss, tsconfig)
```

Prisma och Postgres är borta — `prisma/`-mappen finns inte längre. All data
lever som JSON i ett git-repo (se [`architecture.md`](./architecture.md)).

## Verktygskedja

| Område | Verktyg | Konfig |
|---|---|---|
| Statisk typkontroll | TypeScript `tsc --noEmit` | `tsconfig.json` |
| Lint + komplexitet | ESLint + `complexity` / `max-depth` / `max-params` | `tooling/config/eslint.config.mjs` |
| Enhetstester | `bun test` (2 pass, `run-tests.ts`) | `bunfig.toml`, `test/unit/`, `test/integration/`, `test/scripts/` |
| Komponenttester (DOM) | `bun test` + happy-dom + Testing Library | `test/setup/happy-dom-register.ts`, `test/setup/preload.ts` |
| E2E-tester | Playwright (Chromium) — OIDC-login, demo-smoke, keep-both-konflikt; demo-E2E kör också WebKit med iPhone och iPad (`demo-touch-devices`) | `tooling/config/playwright*.config.ts`, `test/e2e/` |
| Kodtäckning | `bun test --coverage` (lcov) + ratchet-skript | `tooling/scripts/run-tests.ts` (`--coverage`) |
| Duplikatdetektering (DRY) | jscpd | `tooling/config/jscpd.json` |
| Bundle-size-budget | gzip-summa av klient-chunks + ratchet (körs i `demo-build`) | `tooling/scripts/check-bundle-size.ts` |
| Arkitektur (SOLID/lager) | dependency-cruiser | `tooling/config/dependency-cruiser.cjs` |
| Död kod / oanvända exports | knip | `tooling/config/knip.json` |
| Moduler som bara tester använder | `knip --production` + ratchet (`bun run knip:production`) | `tooling/scripts/knip-production-ratchet.ts`, `tooling/config/knip-production-baseline.json` |
| Säkerhet (SAST) | CodeQL (JS/TS). `dependency-review` saknas fortfarande — se noten nedan | `.github/workflows/security.yml` |
| Sårbara beroenden (CVE) | `bun audit` + ratchet — `low` i båda arbetsytorna | `.github/workflows/security.yml`, `overrides` i båda `package.json` |
| Beroende-uppdateringar | Dependabot (npm + github-actions) | `.github/dependabot.yml` |
| Pre-commit | husky + lint-staged | `.husky/pre-commit`, `package.json` |
| CI | GitHub Actions (DRY toolchain-composite) | `.github/workflows/`, `.github/actions/bun-setup/` |

## Mått och tröskelvärden

### Kodtäckning (`bun run test:cov`)

Sedan vitest→bun test-migrationen (#92) körs hela sviten med
`bun test --parallel --coverage` och `tooling/scripts/run-tests.ts` summerar
lcov över `src/` och faller om täckningen sjunker under golvet. Sedan #318 körs
det i **två pass** (parallell-säkra tester parallellt + de realgit-tunga
integrationstesterna seriellt) vars lcov union-merge:as (rader exakt via DA,
funktioner per-fil-max av FNF/FNH) → eliminerar `--parallel`-flaken.

> **OBS 1:** bun:test rapporterar bara **rader + funktioner**, inte
> branches/statements (som vitest+V8 gjorde). Branch-/statement-grindarna
> är därmed borta — en medveten tradeoff vid migrationen (#92).
>
> **OBS 2:** vi kör `--parallel` (inte `--isolate`) eftersom `--isolate`
> kraschar på CI-linux (`epoll_ctl EEXIST`). `--parallel` ger korrekt
> isolering men under-rapporterar coverage något (bun aggregerar löst över
> workers) — deterministiskt, så golvet är giltigt.

Ratchet-golven lever i [`tooling/scripts/run-tests.ts`](../tooling/scripts/run-tests.ts)
(`COVERAGE_SCOPES`) — flyttas BARA uppåt. **Två mätområden med var sitt golv**
(#1025): appen och AI-ytan skalar för olika för att dela en siffra — `src/` är
~40 000 rader, `tooling/ava-cli/` ~540, så en gemensam procent skulle låta hela
AI-ytan tappa sin täckning utan att totalen rörde sig mätbart.

| Område | Golv rader | Golv funktioner | Faktisk (lcov, --parallel) |
|---|---|---|---|
| `src/` | 95.0 % | 95.0 % | ~98.7 % / ~96.4 % |
| `tooling/ava-cli/` (CLI + MCP) | 95.0 % | 92.0 % | 96.1 % / 93.7 % |
| Outlook-tillägget (`src/lib/client/addin/` + `office-addin/`) | 94.0 % | 97.0 % | 95.1 % / 100 % (enprocess 99.3 %) |
| `tooling/scripts/` | 76.5 % | 78.0 % | — |

AI-ytans golv ankrades först konservativt (93,0/88,0) eftersom det var okänt
hur mycket pass A:s `--parallel` underrapporterar (OBS 2). Nu är det mätt: CI
rapporterade **exakt** samma siffra som en enprocess-körning för det området
(#1027) — underrapporteringen gäller inte en yta vars tester laddar samma
moduler i samma worker. Golven är därför åtdragna mot uppmätt. Kvarvarande
marginal är kvantiseringen: 63 funktioner betyder att EN funktion är 1,6
procentenheter, och funktions-golvet lämnar plats för exakt en.

Coverage-rapporten skrivs till `coverage/` (lcov). `helper-ui` har en egen
coverage-ratchet i [`helper-ui/bunfig.toml`](../helper-ui/bunfig.toml)
(`coverageThreshold`, line 0.90 / function 0.85).

#### Outlook-tillägget i CI

Outlook kan inte köras i CI. Allt utom själva Outlook-värden testas, i lager:

1. **Paketet** (`test/unit/office-addin/addin-package.test.ts`): manifestet
   (id, version, Mailbox 1.5, behörighet, HTTPS, att ikonerna finns), att
   task-panens HTML har alla element controllern slår upp, och att bundlen
   bygger för webbläsaren.
2. **Fake-Office** (`test/helpers/office-fake.ts`): typad mot `OfficeLike`,
   delad av enhetstesterna och E2E:n.
3. **E2E i Chromium + WebKit** (`bun run e2e:addin`, CI-jobbet `addin-e2e`):
   den byggda task-panen med fake-Office mot
   `tooling/scripts/addin-e2e-server.ts`. WebKit motsvarar Outlook på Mac.
4. **Kontrakt mot servern** (`test/unit/tooling/addin-e2e-server.test.ts`):
   tilläggets riktiga klient mot den riktiga tRPC-handlern. Det sparade
   mejlets bytes och tidsposten kontrolleras på serversidan.
5. **Eget täckningsgolv** (tabellen ovan).

Det enda som inte täcks är att Outlooks riktiga Office.js beter sig som
`OfficeLike` antar. Det kräver en Outlook-värd (README:ns manuella checklista).

#### Vilken grind ser vilken katalog

Luckan som #1025 stängde var osynlig just för att omfånget inte stod skrivet
någonstans. Håll tabellen aktuell när en ny katalog tillkommer:

| Katalog | Coverage | `deps:check` | knip |
|---|---|---|---|
| `src/` | ✅ eget golv | ✅ | ✅ |
| `tooling/ava-cli/` | ✅ eget golv | ✅ | ✅ (via `package.json`-scripten `ava` / `ava:mcp`) |
| `tooling/scripts/` | ✅ eget golv (#1100) | ❌ | ✅ (entry-mönster) |
| `helper-ui/` | ✅ egen ratchet (`bunfig.toml`) | ✅ | ✅ |
| `office-addin/` + `src/lib/client/addin/` | ✅ eget golv | ✅ | ✅ |
| `test/` | — | ✅ | ✅ |

### Komplexitet (`bun run lint`)

Alla struktur-regler är `error` (inte `warn`). CI kör `bun run lint --max-warnings 0`.

| Mått | Gräns | Nivå |
|---|---|---|
| Cyclomatic complexity per funktion | 8 | error |
| Maxdjup (nested blocks) | 4 | error |
| Rader per funktion | 100 (200 i `tooling/scripts/`) | error |
| Parametrar per funktion | 5 | error |
| Nästade callbacks | 4 | error |

#### `src/lib` + `src/app` + `src/components` strikt på complexity (#40 + #199)

`complexity@8` gäller globalt, men kunde kringgås med inline-disable eller en
post i `eslint-suppressions.json`. **`src/lib/**` (ren logik, #40) samt
`src/app/**` + `src/components/**` (UI, #199) hålls nu helt fritt från
complexity-undantag** — `bun run lint:complexity-strict`
([`check-complexity-strict.ts`](../tooling/scripts/check-complexity-strict.ts))
faller om någon återinför en complexity-disable eller -suppression i något av
dessa träd. Den körs i CI:s static-jobb. Bryt ut hjälpfunktioner/sub-komponenter
i stället (alla 23 lib-offenders refaktorerades i #40; UI-offenders i #199).

**Ingen lösare tröskel för UI.** JSX-grenar (`{cond && <X/>}`, optional chaining)
räknas mot komplexiteten precis som annan kod — lösningen är att bryta ut
sub-komponenter/hjälpare, inte ett högre tak. UI-kod är up for refactoring som
vilken annan kod som helst (#199).

#### max-lines-cap & ventil (#41)

Tidigare låg lint på `--max-warnings 45` med struktur-reglerna som `warn` —
**noll marginal** (45/45). En orelaterad ny funktion > 100 rader rödfärgade
bygget tills den bröts ut, och den delade budgeten gjorde att vilken ny warning
som helst kunde spränga taket. Den frös skulden utan att beta av den.

Nu: struktur-reglerna är `error` och dagens skuld ligger som en
**baseline** i [`eslint-suppressions.json`](../eslint-suppressions.json) i
repo-roten — ESLint 10:s inbyggda
[bulk-suppressions](https://eslint.org/docs/latest/use/suppressions). Det ger:

> **Dubbel-castar** (`x as unknown as T` / `x as any as T`) omfattas också:
> `no-restricted-syntax` är `error` (de raderar typsäkerheten helt). Den
> befintliga skulden är baselinead och avvecklas i #562 (ADR 0026); **nya**
> dubbel-castar fäller CI direkt. Använd riktiga typer i stället — branda
> drizzle-kolumner + `asId`, zod-parse extern data, eller typa seamen.


- **Ventil** — orelaterat arbete blockeras aldrig av gammal skuld. Det finns
  ingen delad warning-budget kvar att spränga; bara *nya* brott fäller bygget.
- **Hårdare ratchet** — en ny funktion > 100 rader (eller för djup/för många
  parametrar) är ett `error`, inte en warning bland 45.
- **Mekanisk nedtrappning mot 0** — när en lång funktion bryts ut kör man
  `bun run lint:prune` som tar bort dess post ur baseline:n. Filen krymper i git;
  diffen visar exakt vilken skuld som betats. Posterna får **bara** minska.

Arbetsflöde:

```bash
bun run lint:prune     # efter en refaktorering: ta bort betalda poster ur baseline
bun run lint:suppress  # ENDAST om en helt ny, oundviklig long-fn måste in (motivera i PR)
```

`bun run lint:suppress` lägger till i baseline:n och ska behandlas som en
ratchet-loosening — undvik den; bryt hellre ut funktionen. Antalet poster i
`eslint-suppressions.json` är skuldräknaren (mål: 0).

#### Typskärpning (#1469)

Steg 1 (inga nya suppressions): `tsconfig.json` har `verbatimModuleSyntax`,
`noUncheckedSideEffectImports`, `noUnusedLocals` och `noUnusedParameters`
(`test/` + `helper-ui/` ärver dem). ESLint kräver uttömmande `switch` över
unioner (`switch-exhaustiveness-check`, en `default` räknas inte) och förbjuder
att `any` läcker i `src/**` (`no-unsafe-assignment/-call/-member-access/
-return/-argument`) — smalna med zod/typvakter. `test/` och `tooling/` väntar
på typade testhjälpare (uppföljning i #1469).

#### Typskärpning med baslinje (#1469, steg 2)

Ett urval ur typescript-eslints `strictTypeChecked` är `error` för alla
`*.ts(x)`: `no-deprecated`, `no-unnecessary-condition`, `no-non-null-assertion`,
`no-unnecessary-type-assertion`, `require-await`, `no-unnecessary-type-conversion`,
`no-misused-spread`, `no-dynamic-delete`, `prefer-promise-reject-errors`,
`no-redundant-type-constituents`, `only-throw-error`,
`use-unknown-in-catch-callback-variable`, `no-unnecessary-boolean-literal-compare`,
`no-unnecessary-template-expression`, `unified-signatures`,
`no-unnecessary-type-parameters`, `restrict-template-expressions` (bara tal
tillåts), `restrict-plus-operands` och `unbound-method`. Dagens skuld ligger i
`eslint-suppressions.json` och betas av med `lint:prune` — **nya** brott fäller
CI. Två saker baselineades INTE utan rättades: `no-base-to-string` (riktiga
"[object Object]"-buggar; använd `primitiveText`/`requestUrl`/`requestBodyText`
i `src/lib/shared/`) och direkt `JSON.parse` i src (förbjudet via
`no-restricted-syntax`; använd `parseJsonWith`/`safeParseJsonWith` i
`src/lib/shared/parse-json.ts` så texten alltid valideras med zod).

#### Kalenderdag = Stockholmsdagen (#1677)

En kalenderdag i AVA är ALLTID dagen i Europe/Stockholm. Servern kör i UTC, så
processens tidszon ger fel dag mellan 00 och 01 (02 sommartid) svensk tid —
på nyårsnatten fel år. Använd `stockholmDay`/`stockholmTime`/`stockholmYear`
i `src/lib/shared/stockholm-time.ts` eller `toIsoDate`/`toLocalTime` i
`src/lib/shared/iso-date.ts`. `no-restricted-syntax` spärrar
`toISOString().slice/split/substring` i hela `src/`, och i
`src/lib/{server,shared}/` även `toLocaleDateString`/`toLocaleTimeString`/
`Intl.DateTimeFormat` utan `timeZone`. Ett ställe som medvetet räknar i
UTC-dygn stänger av regeln på raden med `-- UTC med avsikt: <varför>`.
Tester använder absoluta tidpunkter (`Z`/offset), inte `new Date(år, mån, dag)`:
CI kör i UTC och utvecklarna i Stockholm.

#### Statusmängder bor hos sin enum (#2005)

En mängd statusar (utställd, avslutad, levande …) skrivs en gång, bredvid sin
enum, som `Record<Status, boolean>` + predikat: fakturans i
`src/lib/shared/billing/invoice-state-machine.ts` (`isIssued`, `isTerminal`,
`isLive`, `isSendable`, och övergången `isCancellation`) och ärendets i
`src/lib/shared/matter-status.ts` (ADR 0015). Kompilatorn kräver då att en ny
status tas ställning till. `no-restricted-syntax` (`RESTRICTED_STATUS_SETS`)
spärrar i hela `src/` en `new Set` med minst två statuslitteraler i versaler
(typargumentet eller variabelns `Set`-typ slutar på `Status`, eller variabelns
namn innehåller `STATUS`) och en `||`/`&&`-kedja där båda leden jämför `status`
med en litteral i versaler. **Gränsen:** selektorerna ser bara syntax, så "samma
fält" betyder "fältet heter `status` på båda sidor". Kedjor på andra fält som
slutar på `Status` (t.ex. `kostnadsrakningStatus`) fångas inte.

#### Byggflaggan är inte runtime-läget (#1914)

`NEXT_PUBLIC_DEMO_BUILD` betyder bara "statisk export" och är sann även i
self-hosted. Läget (demo eller self-hosted) väljs med `isDemoTier()` eller
`useCapabilities()` (ADR 0027). `no-restricted-properties` spärrar flaggan i hela
`src/`, också som sträng-index och destrukturering. Den enda godkända läsaren
är `src/lib/client/demo/demo-data-base.ts`. Undantag görs i lintkonfigen
(`tooling/config/eslint.config.mjs`), inte med `eslint-disable`.

### Duplikat (`bun run duplicates`)

| Mått | Gräns |
|---|---|
| Duplicerade kodblock | ≥ 8 rader / ≥ 80 tokens |
| Procent duplikat | < 1.5 % av kodbasen |

### Bundle-size (`bun run size`, #14)

Browser-bundeln är tung (LLM opt-in, pdfjs/exceljs/mammoth, Temporal-polyfill).
[`check-bundle-size.ts`](../tooling/scripts/check-bundle-size.ts) summerar alla
statiska JS-chunks i demo-exporten (`out/`, kräver `bun run build:demo` först)
**gzip-komprimerat** och faller om summan överstiger budgeten.

| Mått | Gräns |
|---|---|
| Total klient-JS (gzip) | `BUDGET_KB` i skriptet (nu 3400 KB; baslinje ~3223 KB) |

Budgeten är en **ratchet** (samma anda som coverage/complexity): den ligger
strax över dagens siffra. Höj `BUDGET_KB` BARA när en ökning är medveten —
lazy-loada annars tunga libs. CI kör `bun run size` direkt efter `build:demo`
(återanvänder samma `out/`, ingen extra build).

### Demo-E2E är hermetiskt (#932)

Demo-specarna (`demo-login`, `demo-invoice-document`, `demo-smoke`,
`kebab-verify`, `matters-employee-filter`) kör mot en **lokalt serverad `out/`**
som `playwright-demo.config.ts` startar själv. Live-demon nås bara på uttrycklig
begäran (`AVA_DEMO_BASE_URL=https://…`).

Att bara peka Playwright mot localhost räckte inte: appen HÄRLEDDE sin datakälla
ur repo-strängen (`ulrik-s/ava` → `https://ulrik-s.github.io/ava`), så en lokalt
serverad demo navigerade lokalt men hämtade data över nätet. Numera avgör
`demoDataBaseUrl` basen utifrån var appen faktiskt kör.

Vakten i [`test/e2e/_demo-test.ts`](../test/e2e/_demo-test.ts) gör antagandet
testbart: **varje HTTP-förfrågan utanför testets egen origin blockeras och fäller
testet**, med hela listan i felmeddelandet. AVA Helper-trafiken hanteras av
helper-isoleringen nedan. Lägg nya demo-specar under `playwright-demo.config.ts`
och importera `test` från `_demo-test` — inte från `@playwright/test`.

**Egen port per worktree (#1261).** `playwright-demo.config.ts` serverar `out/`
på en port härledd ur worktreens sökväg (8800–8999, se
[`tooling/config/demo-e2e-port.ts`](../tooling/config/demo-e2e-port.ts)) och
startar alltid sin egen server (`reuseExistingServer: false`). Parallella
worktrees testar därför sina egna byggen; är porten upptagen fälls körningen i
stället för att tyst testa någon annans `out/`. `DEMO_PORT=<port>` väljer porten
själv.

### Ingen test når den riktiga AVA Helper (#1368)

Webbappen probar helpern på loopback (`127.0.0.1:48761` / `localhost:48762`). På
en utvecklardator svarar den RIKTIGA helpern — e2e:t öppnade Mail.app via
`/compose-mail` och dokument via `/open`. Två spärrar:

- **E2E:** alla specar (demo, konflikt, OIDC, Fortnox) importerar `test` från
  [`test/e2e/_helper-isolation.ts`](../test/e2e/_helper-isolation.ts) (direkt
  eller via `_demo-test`). Den skriver `localStorage["ava.helperBase"]` =
  `http://127.0.0.1:9` (död port) innan appen kör, och avbryter + fäller varje
  förfrågan till standardportarna. En spec som testar helper-flöden sätter
  `test.use({ helperBase: "http://127.0.0.1:<port>" })` och fejkar helpern där
  (se `conflict/helper-config-retry.spec.ts`). `demo-helper-isolation.spec.ts`
  är skyddstestet.
- **Enhetstester:** preloaden lindar `fetch`
  ([`test/setup/helper-network-guard.ts`](../test/setup/helper-network-guard.ts)):
  ett anrop mot helper-portarna avvisas och fäller testet efteråt, även om
  produktionskoden sväljer felet. Stubba `fetch` (t.ex. `vi.stubGlobal`) eller
  mocka `use-helper` i testet.

### Sårbara beroenden (`bun audit`)

`security.yml` kör `bun audit` mot **båda** arbetsytorna — roten och
`helper-ui`, som har egen lockfil. Nivån är en **ratchet**:

| Arbetsyta | `--audit-level` | Undantag |
|---|---|---|
| roten | `low` | 1 namngiven advisory (se nedan) |
| `helper-ui` | `low` | inga |

Transitiva sårbarheter åtgärdas med **`overrides` i `package.json`**, inte genom
att sänka nivån. Varje override är en rad med en advisory bakom sig och ska tas
bort så snart det direkta beroendet självt pekar på en fixad version — `bun
audit` säger till om den fortfarande behövs. Bun stöder **inte** nästlade
overrides, så en override gäller hela trädet; när två major-linjer av samma
paket är installerade tvingas båda till samma version, och det valet ska
motiveras i kommentaren.

Undantag skrivs som `--ignore <GHSA-id>` med ett skäl i workflowen — aldrig som
en sänkt nivå. Ett undantag är legitimt bara när **ingen fixad version finns
uppströms** eller när advisoryn bevisligen inte gäller vår användning. Det enda
nuvarande — `esbuild`, vars advisory rör en dev-server vi aldrig startar — är
dokumenterat i `security.yml`.

Går undantaget inte att motivera är svaret att ta bort BEROENDET. `html-to-docx`
drog in ~13 transitiva paket — bl.a. `lodash`, `virtual-dom` och `image-size` med
två high-CVE:er utan fix uppströms — för att rendera tre HTML-element i
seed-datat. Det ersattes av en egen skrivare, ~120 rader OOXML (#970), som nu
ligger i `src/lib/shared/documents/docx/` och också ger dokumentmotorns Word (#2406).
Att äga lite kod är ibland billigare än att äga en beroendekedja.

### Migrationer (`bun run db:check-migrations`, #1251)

Migrationerna i `tooling/db/migrations/` skrivs för hand. Kontrollen körs i
**Static analysis** och som test (`test/unit/tooling/check-migrations.test.ts`).
Den fäller på:

- ett filnamn som inte har formen `NNNN_namn.sql`,
- två migrationer med samma nummer. Det hände med 0027, och ordningen mellan
  dem avgjordes då av resten av filnamnet.
- en skillnad mellan databasen och Drizzle-schemat, efter att alla migrationer
  applicerats på en tom Postgres (pglite). Kontrollen jämför tabeller,
  kolumner, typer och NOT NULL.

Ta nästa lediga nummer när du skriver en migration. Om kontrollen säger att
`main` redan har ditt nummer, byt nummer på din fil.

### Grindar som prövar betydelse (#1678)

Grindarna ovan kontrollerar struktur. De såg inte att `taxa_has_f_tax` hade
DEFAULT false medan koden antog true (#1675). Tre tester kontrollerar i stället
att samma begrepp betyder samma sak på alla ställen där det hanteras. De körs i
den vanliga testsviten:

| Grind | Test | Prövar |
|---|---|---|
| Drizzle ↔ zod | `test/unit/server/db/drizzle-zod-parity.test.ts` | Per kolumn: standardvärde, NOT NULL mot zod:s null, enum-värden (typnivå, fäller i `bun run typecheck`), kolumner utan zod-fält och tvärtom. Dessutom `x.fält ?? true/false` i `src/` som motsäger kolumnens standardvärde. |
| Synkregistren | `test/unit/server/sync/sync-registry-coverage.test.ts` | Varje synkad entitet är procedurägd eller radpush, exakt ett av dem. Registren nämner bara synkade entiteter. En köad procedur skriver en procedurägd entitet. Konfliktklassen följer skrivsättet. |
| Repo-kontraktet utanför CRUD | `test/unit/server/repositories/repository-list-contract.test.ts` | Samma scenarier mot minnesrepot och Drizzle (pglite eller `PG_TEST_URL`): svensk namnordning, null sist, mjukt raderade rader utanför listor, `%`/`_` som vanliga tecken. |

Varje grind är en **ratchet** med en lista över dagens kända avvikelser
(`tooling/scripts/ratchet.ts`). Varje post anger skälet och issuen som ska rätta
den. En ny avvikelse fäller testet. En listad avvikelse som inte längre finns
fäller också testet, och då ska posten strykas, precis som med `lint:prune`.
Listan får bara krympa. Lägg aldrig till en post för att få igenom ny kod.
Rätta i stället koden, eller skriv en issue och motivera posten i PR:en.

Rader som skapas i minnesrepot valideras inte med zod, så zod-schemats
standardvärden gäller inte där. Det standardvärde koden faktiskt använder i
minnesrepot är reservvärdet vid läsningen (`?? true`). Därför prövar
Drizzle ↔ zod-grinden också reservvärdena.

### Moduler som bara tester använder (`bun run knip:production`, #1764)

Vanliga `bun run knip` räknar testfilerna som ingångar, så en modul i `src/`
som bara ett test importerar räknas som använd. Spärren kör knip i
produktionsläget (`--production`): bara ingångarna märkta med `!` i
`tooling/config/knip.json` räknas (sidorna, routern, servern i `src/bin/`,
`ava`-verktygen, Outlook-tillägget och hjälpappen), och bara `src/` granskas.
`tooling/` omfattas inte.

Spärren är en **ratchet**. Modulerna som flaggades när den infördes står i
`tooling/config/knip-production-baseline.json`. En ny modul som bara tester
använder fäller kontrollen: radera den, eller använd den i produktionskoden.
En modul i baslinjen som inte längre flaggas fäller också, och då skärper
`bun run knip:production --update` baslinjen. `--update` tar bara bort poster
och lägger aldrig till någon.

Knips exitkod räknas inte, eftersom knip avslutar med 1 när den hittar filer
även när rapporten är giltig. Bara den lästa JSON-rapporten avgör. Går den inte
att läsa fäller kontrollen med knips felutskrift.

### Lasttest (`bun run load:test`, #1366)

Många samtidiga användare mot server-first i docker (Postgres 16 + pg-boss),
genom den riktiga synk-klienten: vanligt arbete, anslutningsstorm, samtidig
fakturering, dokument och samma mutation från flera flikar. Kraven (p95 < 500
ms, inga 5xx, köerna tomma inom 2/5 min, obrutna nummerserier, konvergens,
ingen låsväntan > 1 s, inga deadlocks) ger exit 1 när de bryts. Inte ett
PR-krav: workflow:et **Lasttest** kör 20 och 50 användare nattligt och
manuellt, med rapporten som artefakt. Se [`docs/load-testing.md`](load-testing.md).

### Synksimulering (`bun run test:sim`, #1268/#1358)

Seedade förlopp in-process (pglite + den riktiga tRPC-handlern): två byråer,
roller (också en degraderad användare med ADMIN cachat), webbläsare med flera
flikar över samma IndexedDB, samtidiga steg i seedad ordning, avbrott, tappade
svar, omstarter och manipulerade köposter. Invarianterna: ingen tyst förlust,
konvergens över alla synkade tabeller, byråavgränsning, roller, obrutna
nummerserier och seriell ekvivalens. Unit-passet kör sex seeds (budget: inte
långsammare än före #1358); `test:sim` och det nattliga workflow:et
**Synksimulering** kör den tunga varianten (`AVA_SIM_HEAVY=1`, många seeds).
Återskapa ett fel med `AVA_SIM_SEED=<seed>`. Avvikelser från kända, öppna
buggar rapporteras separat; `AVA_SIM_STRICT=1` räknar dem som fel.

### Arkitektur (`bun run deps:check`)

Hårda regler (severity `error`):

_Hygien_

- **`no-circular`** — inga cirkulära imports
- **`no-test-imports-from-prod`** — produktionskod får inte importera testfiler
- **`no-non-package-json`** — varje `import` måste finnas i `package.json`

_Lager- & kompositionsgränser (fitness functions)_

- **`shared-must-not-import-up`** — `src/lib/shared` får inte bero på `client/`
  eller `server/` (delad kod hör hemma neråt, inte uppåt).
- **`shared-must-be-framework-agnostic`** — `src/lib/shared` får inte importera
  `react`/`react-dom`/`next`/`@trpc`; det är ramverks-agnostisk domänkod som
  körs i alla lager.
- **`server-contracts-must-not-import-client`** — server-routrar/domänlogik får
  inte importera `client/` (undantag: git-backendens egen wiring i
  `adapters/`, `local-first/`).
- **`ui-imports-server-by-type-only`** — UI-lagret får bara `import type` från
  `server/` (tRPC-kontraktet); värde-importer endast i composition-root.
- **`no-git-cache-in-contracts`** — kontrakt-lagret + framtida Postgres-backend
  får inte importera git-backendens cache/sök-internals (gå via
  `IPorts.searchIndex`, [ADR 0001](./adr/0001-pluggbar-backend-bakom-idatastore.md)).
- **`routers-compose-via-app`** — tRPC-routrar får inte importera varandra;
  komponera top-level-routrar i `routers/_app.ts`.
- **`router-internals-private`** — en routers interna procedurgrupper i en
  subdir (t.ex. `routers/document/`) är privata: bara kompositionsfilen
  (`document.ts`) + syskon inom subdir:en får importera dem. Inga djupa
  cross-module-importer.

Den gamla Prisma-katalogen (`src/lib/server/db`) finns inte längre, så
`ui-not-direct-prisma`-regeln i dependency-cruiser är obsolet (kan tas bort).

Mjuka regler (`warn`):

- **`no-orphans`** — moduler som ingen importerar (kandidater för bortrensning)
- **`no-deprecated-core`** — använder en deprecierad Node-modul

## Vanliga kommandon

```bash
# Snabb feedback under utveckling (< 60s, hoppar över E2E)
bun run test:fast         # bara unit + komponenttester (~18s)
bun run quality:fast      # typecheck + lint + test:fast

# Hela testsviten — startar docker compose, kör allt inkl. E2E
bun run test:all

# Full kvalitetscheck som CI kör
bun run quality           # typecheck + lint + coverage + duplicates + deps + knip

# Bara rapporter (genererar utan att fail:a)
bun run quality:report    # coverage + jscpd + dep-graph

# Specifika verktyg
bun run test:cov          # tester + coverage-rapport (lcov i coverage/)
bun run size              # bundle-size-budget (kräver bun run build:demo först)
bun run e2e               # Playwright headless
bun run e2e:ui            # interaktiv Playwright
bun run duplicates        # jscpd, rapport i reports/jscpd/html/
bun run deps:check        # depcruise — fail:ar vid förbjudna importer
bun run deps:archi        # arkitekturdiagram (SVG, kräver Graphviz `dot`)
bun run knip              # oanvända filer/exporter
```

## Pipeline (CI)

Toolchain-setupen (Node 24 + **pinnad** Bun + cachead `--frozen-lockfile`) är
DRY:ad till composite-actionen
[`.github/actions/bun-setup`](../.github/actions/bun-setup/action.yml) — byt
bun-versionen där, gäller alla workflows. `ci.yml` har `concurrency`
(cancel-in-progress) + least-privilege `permissions: contents: read`.

`.github/workflows/ci.yml` definierar (Node 24):

1. **Commit messages** — commitlint mot Conventional Commits (endast på PR).
2. **Static analysis** — typecheck, lint (`--max-warnings 0`), `lint:complexity-strict`, depcruise, knip, jscpd. Inga tjänster.
3. **Unit / komponent / integration** — `bun test` (två pass, se ovan) med coverage-ratchet mot in-memory `DemoDataStore`.
4. **Repository (Postgres)** — Drizzle-repo-sviten mot RIKTIG Postgres i docker (fångar driver-/SQL-skillnader).
5. **Server-first (deploy E2E)** — bygger server-first-binären, kör som docker-container mot Postgres, synkar push/pull + dokument-pipeline + **faktureringskedjan** över HTTP. Faktureringsdelen (`billing-pipeline-e2e.ts`) täcker tid → slutfaktura (frysning, moms, OCR), avbetalning enligt plan (`INSTALLMENT_PLAN` → `PAID` + `COMPLETED`) och avbetalning som inte kommer i tid (DUE → OVERDUE, idempotent scan). Försenings-delen styrs av `asOf` i st.f. väggklockan, så jobbet är datum-oberoende. Kör lokalt med `bun run e2e:billing`. **Scenario-E2E:n** (`billing-scenarios-e2e.ts`, `bun run e2e:billing-scenarios`) lägger till byråns svårare fall: brottmål/familjemål med rättshjälp resp. rättsskydd där DOMSTOL/FÖRSÄKRING och KLIENTEN delar notan (två betalande, summan måste möta hela anspråket), samt en avbetalningsplan där posterna sätts ned till hälften och ibland uteblir helt. **Fortnox-bokföringen ligger utanför PR-matrisen men i det ordinarie flödet** (#1035): workflow:et *Fortnox E2E* körs på push till `main` och nattligt, mot en egen verifikatserie och ett eget räkenskapsår. Fortnox API kan inte ta bort ett verifikat, men GUI:t kan ta bort det sista i en serie och radera ett räkenskapsår som bara innehåller manuella verifikat — därför är CI-skräpet städbart. `withBookingWindow` avvisar allt daterat utanför CI-året innan det når nätet. Att den inte ligger på PR-commits beror på att secrets inte når fork-PR:er och att `concurrency` annars serialiserar matrisen; se [`docs/fortnox-e2e.md`](./fortnox-e2e.md).
6. **E2E (OIDC login)** — browser-inloggning mot Keycloak via oauth2-proxy (Playwright).
7. **Demo build** *(PR)* — statisk GH Pages-export + **bundle-size-ratchet** (`bun run size`).
8. **Demo E2E (browser-smoke)** *(PR)* — serverar `out/` och verifierar att demon LADDAR (inte bara bygger). Hermetiskt: specarna blockerar varje förfrågan utanför sin egen origin (#932), så jobbet kan inte längre bli rött för att GH Pages ligger nere.
9. **Keep-both konflikt-E2E** *(PR)* — 2-användar-konflikt mot full self-hosted-stack.

Jobben laddar upp sina rapporter som artefakter (coverage, jscpd, playwright-report).

Övriga workflows: **`deploy-demo.yml`** (GH Pages på push till `main`),
**`helper-ui-ci.yml`** (Electron-helperns logik + motor), **`load-test.yml`**
(lasttestet, nattligt + manuellt, [`load-testing.md`](load-testing.md)), **`security.yml`**
(CodeQL/SAST + `bun audit`-grinden på push/PR + veckovis schema) och
**`release.yml`**
(tag-triggad paket-release; samma `v*`-tagg plockas upp av serverns
`ava-deploy.timer` — *Deploy via tagg* i [`deploy-server-first.md`](deploy-server-first.md)). Beroenden hålls uppdaterade av
[`.github/dependabot.yml`](../.github/dependabot.yml) (npm root + helper-ui +
github-actions).

**Required checks på `main`** (branch protection, [#911](https://github.com/ulrik-s/ava/issues/911)):
Commit messages · Static analysis · Unit / komponent / integration ·
Server-first (deploy E2E) · **Demo build** · **Demo E2E (browser-smoke)**.

De två sista befordrades i #911: `demo-build` skyddar en *tyst* felmod (den
statiska exporten fallerar utan att något annat jobb märker det — #550/#552 slank
igenom just därför) och `demo-e2e` bevisar att demon LADDAR, inte bara bygger.

> **Not:** övriga jobb (`Repository (Postgres)`, `E2E (OIDC login)`,
> `Keep-both konflikt-E2E`, CodeQL, `bun audit`) kör på varje PR men är inte
> required. De ska ändå vara gröna före merge (AGENTS.md) — skillnaden är bara
> att GitHub inte blockerar merge-knappen på dem.

> **Not:** `dependency-review` togs bort ur `security.yml` (PR #912) när den föll
> på att repo:ts Dependency graph var av. [#915](https://github.com/ulrik-s/ava/issues/915)
> skulle slå på grafen och återinföra jobbet — issuen är stängd, men **jobbet är
> inte tillbaka**. Repo:t är numera publikt, så GHAS-blockeraren gäller inte
> längre; det som återstår är att lägga tillbaka jobbet (SHA-pinnat som övriga
> actions) och se att det kör grönt.

## Pre-commit

`husky` + `lint-staged` kör endast på filer som faktiskt ändrats:

- `eslint --fix` på alla `.ts`/`.tsx`
- `tsc --noEmit` (snabb även på stora repos)

Tunga checks (`bun test`, jscpd, depcruise) körs inte i pre-commit — de kör i CI istället.

## När tröskelvärden behöver höjas

Höj `LINE_FLOOR` / `FUNC_FLOOR` i
[`tooling/scripts/run-tests.ts`](../tooling/scripts/run-tests.ts) (coverage),
`BUDGET_KB` i [`check-bundle-size.ts`](../tooling/scripts/check-bundle-size.ts)
(bundle) resp. `coverageThreshold` i `helper-ui/bunfig.toml`. Stegvis höjning är
poängen — varje test-PR ska minst hålla nuvarande nivå. Gater tightnar bara.

## Mutationstestning (domänkärnan)

Täckningen mäter att en rad KÖRS, inte att testerna kontrollerar resultatet.
`bun run mutation` (Stryker + `@hughescr/stryker-bun-runner`, kräver Bun ≥ 1.4)
ändrar domänkärnans kod lite i taget — `>` → `>=`, `?? true` → `?? false`, tar
bort ett anrop — och kör de tester som når raden. En överlevande mutant är en
rad som inget test kontrollerar. Kärnan och testurvalet står i
[`stryker.conf.mjs`](../tooling/config/stryker.conf.mjs): taxor, kostnadsräkning,
moms, verifikat, fakturornas tillstånd och kalenderdagar. Rapporten hamnar i
`reports/mutation/`.

- **Ratchet:** `thresholds.break` ligger strax under dagens poäng och höjs bara.
- **Timeout är ingen dom:** router-testerna tar sekunder att ladda, därför
  `timeoutMS: 60_000` — med kortare gräns räknades mutanter som hann få timeout
  som fångade och poängen blev för hög.
- **Ekvivalenta mutanter** (som inte ändrar beteendet, t.ex. `x ?? true` → `x && true`
  när mottagaren själv har `true` som standard) går inte att döda; lämna dem.

## Referenser

- [bun test](https://bun.sh/docs/cli/test) / [bun coverage](https://bun.sh/docs/test/coverage)
- [Testing Library](https://testing-library.com/docs/react-testing-library/intro/)
- [Playwright](https://playwright.dev/)
- [jscpd](https://github.com/kucherenko/jscpd)
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser)
- [knip](https://knip.dev/)
