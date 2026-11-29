import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import importX from "eslint-plugin-import-x";

/**
 * ESLint-konfiguration med extra regler för kodkvalitet (alla HARD error):
 *   - complexity: cyklomatisk komplexitet ≤ 8 per funktion
 *   - max-depth: max 4 nivåer av nästade block
 *   - max-lines-per-function: 100 rader (200 i tooling/scripts/)
 *   - max-params: 5 parametrar per funktion
 *   - max-nested-callbacks: max 4 nästade callbacks
 *
 * Struktur-reglerna är `error`, inte `warn`: CI körs med `--max-warnings 0`
 * så NYA brott blockerar bygget. Befintlig skuld ligger som en baseline i
 * `eslint-suppressions.json` (genererad via `bun run lint:suppress`, en
 * ESLint-10-bulk-suppression) — den fungerar som ventil så orelaterat arbete
 * aldrig blockeras av gammal skuld, och betas av mekaniskt: när en lång
 * funktion refaktoreras kör `bun run lint:prune` bort dess post och filen krymper
 * i git. Se docs/quality.md ("max-lines-cap & ventil") och #41.
 */

/**
 * `no-restricted-syntax` för alla ts/tsx. En senare config-post som sätter
 * samma regel ERSÄTTER listan (ESLint slår inte ihop regel-options), så
 * snävare kataloger sprider in den här listan och lägger till sina egna.
 */
const RESTRICTED_SYNTAX_BASE = [
  // Förbjud dubbel-castar (`x as unknown as T` / `x as any as T`): de
  // kringgår typsystemet helt (raderar formen via unknown/any och påstår en
  // ny). Använd riktiga typer i stället — branda drizzle-kolumner + `asId`
  // vid gränsen, zod-parse extern data, eller typa seamen. Befintliga brott
  // är baselineade i `eslint-suppressions.json` och avvecklas i #562/ADR 0026;
  // NYA dubbel-castar fäller CI (Static analysis kör `lint` med --max-warnings 0).
  {
    selector:
      "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type=/^TS(Unknown|Any)Keyword$/]",
    message:
      "Dubbel-cast (`as unknown as` / `as any as`) är förbjuden — den raderar typsäkerheten. Använd riktiga typer: branda kolumner + asId, zod-parse, eller typa seamen (#562, ADR 0026).",
  },
  {
    selector:
      "TSTypeAssertion[expression.type='TSTypeAssertion']",
    message:
      "Dubbel-cast (`<T><U>x`) är förbjuden — den raderar typsäkerheten. Använd riktiga typer (#562, ADR 0026).",
  },
  {
    // Rå JSON.parse ger `any` som sedan castas. All extern text ska gå
    // genom zod: parseJsonWith/safeParseJsonWith i src/lib/shared/parse-json.ts (#1469).
    selector:
      "CallExpression[callee.type='MemberExpression'][callee.object.name='JSON'][callee.property.name='parse']",
    message:
      "Direkt JSON.parse är förbjuden — använd parseJsonWith(schema, text) / safeParseJsonWith(schema, text) från @/lib/shared/parse-json så värdet valideras med zod (#1469).",
  },
];

/**
 * En kalenderdag i AVA är ALLTID dagen i Europe/Stockholm (#1677). Ett datum
 * skuret ur `toISOString()` är UTC-dygnet: mellan 00 och 01 (02 sommartid)
 * svensk tid blir det gårdagen, och på nyårsnatten förra året. Gäller hela src/.
 * Ett ställe som MEDVETET räknar i UTC-dygn stänger av regeln på raden med
 * `-- UTC med avsikt: <varför>`.
 */
const RESTRICTED_UTC_DAY = [
  {
    selector:
      "CallExpression[callee.property.name=/^(slice|substring|substr|split)$/][callee.object.type='CallExpression'][callee.object.callee.property.name='toISOString']",
    message:
      "Ett datum ur toISOString() är UTC-dygnet, inte den svenska kalenderdagen (fel dag 00–02 svensk tid). Använd stockholmDay(d) från @/lib/shared/stockholm-time eller toIsoDate(d) från @/lib/shared/iso-date (#1677).",
  },
];

/**
 * Statusmängder bor hos sin enum (#2005, ADR 0015): som `Record<Status, boolean>`
 * + predikat i `src/lib/shared/billing/invoice-state-machine.ts` och
 * `src/lib/shared/matter-status.ts`, inte som en `new Set` med statuslitteraler
 * eller en `||`/`&&`-kedja av statusjämförelser utspridd i koden.
 * Gränsen: selektorerna ser bara syntax, så "samma fält" uttrycks som "fältet
 * heter `status` på båda sidor". Kedjor på andra fält som slutar på `Status`
 * (t.ex. `kostnadsrakningStatus`) fångas inte.
 */
const UPPER = "/^[A-Z][A-Z0-9_]+$/";
// Minst två strängliteraler i versaler direkt i arrayen. Nästlad :has med flit:
// esquery (1.7) matchar inte :has(> A > B).
const TWO_UPPER_LITERALS = `:has(> ArrayExpression:has(> Literal[value=${UPPER}] ~ Literal[value=${UPPER}]))`;
const STATUS_SET =
  `NewExpression[callee.name='Set']${TWO_UPPER_LITERALS}` +
  `:matches([typeArguments.params.0.typeName.name=/Status$/], ` +
  `VariableDeclarator[id.name=/STATUS/] > *, ` +
  `VariableDeclarator[id.typeAnnotation.typeAnnotation.typeArguments.params.0.typeName.name=/Status$/] > *)`;
const STATUS_SIDE = (side) =>
  `:matches([${side}.left.name='status'], [${side}.left.property.name='status'])` +
  `[${side}.operator=/^[!=]==$/][${side}.right.value=${UPPER}]`;
const STATUS_CHAIN = `LogicalExpression:matches([operator='||'], [operator='&&'])${STATUS_SIDE("left")}${STATUS_SIDE("right")}`;
const STATUS_SET_MESSAGE =
  "Statusmängder bor hos sin enum som Record<Status, boolean> + predikat (src/lib/shared/billing/invoice-state-machine.ts, src/lib/shared/matter-status.ts), inte som new Set eller ||/&&-kedja av statusjämförelser (#2005, ADR 0015).";
const RESTRICTED_STATUS_SETS = [
  { selector: STATUS_SET, message: STATUS_SET_MESSAGE },
  { selector: STATUS_CHAIN, message: STATUS_SET_MESSAGE },
];

/**
 * Datumformatering utan tidszon i kod som kör på servern (#1677): servern kör
 * i UTC, så `toLocaleDateString("sv-SE")` ger UTC-dygnet. Gäller server- och
 * delad kod; klientens visning kör i användarens (svenska) webbläsare.
 */
const RESTRICTED_TZLESS_FORMAT = [
  {
    selector:
      "CallExpression[callee.property.name=/^toLocale(Date|Time)String$/]:not(:has(Property[key.name='timeZone']))",
    message:
      "Datumformatering utan tidszon räknar i processens tidszon (UTC på servern). Använd toIsoDate/stockholmDay, eller ange { timeZone: \"Europe/Stockholm\" } (#1677).",
  },
  {
    selector:
      "NewExpression[callee.object.name='Intl'][callee.property.name='DateTimeFormat']:not(:has(Property[key.name='timeZone']))",
    message:
      "Intl.DateTimeFormat utan timeZone räknar i processens tidszon (UTC på servern). Ange { timeZone: \"Europe/Stockholm\" } (#1677).",
  },
];

/**
 * Arvodesformeln har EN plats (#2174): `timeEntryValueOre(minuter, taxa)` i
 * `src/lib/shared/billing/whole-kronor.ts`. Inline-formeln `(minuter / 60) * taxa`
 * fälls överallt annars, så avrundningen inte glider isär mellan fakturan,
 * rapporterna och kostnadsräkningen. Träffar en multiplikation där ena
 * operanden är en division med 60 — oavsett ordning.
 */
const RESTRICTED_FEE_FORMULA = [
  {
    selector: "BinaryExpression[operator='*'] > BinaryExpression[operator='/'][right.type='Literal'][right.value=60]",
    message:
      "Arvodesformeln `(minuter / 60) * taxa` skrivs inte inline — använd timeEntryValueOre(minuter, taxa) från @/lib/shared/billing/whole-kronor (#2174). Är det tid och inte pengar: ge omräkningen ett eget namn.",
  },
];

/** Formelns hem: den enda filen som får skriva den. */
const FEE_FORMULA_HOME = "src/lib/shared/billing/whole-kronor.ts";

/**
 * Byggflaggan `NEXT_PUBLIC_DEMO_BUILD` (#1914) betyder bara "statisk export" och
 * är sann även i self-hosted, så den har förväxlats med runtime-läget. Läget
 * väljs med `isDemoTier()` eller `useCapabilities()` (ADR 0027). Bara
 * `DEMO_BUILD_FLAG_HOME` läser flaggan. `no-restricted-properties` med bara
 * `property` fångar punkt, sträng-index och destrukturering.
 */
const RESTRICTED_DEMO_BUILD_FLAG = [
  {
    property: "NEXT_PUBLIC_DEMO_BUILD",
    message:
      "NEXT_PUBLIC_DEMO_BUILD betyder bara \"statisk export\" och är sann även i self-hosted. Välj läget med isDemoTier() eller useCapabilities() (ADR 0027). Bara src/lib/client/demo/demo-data-base.ts får läsa flaggan (#1914).",
  },
];

/** Flaggans enda godkända läsare (#1914). */
const DEMO_BUILD_FLAG_HOME = "src/lib/client/demo/demo-data-base.ts";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Typ-medveten linting (#9). projectService låter typescript-eslint hitta
    // närmaste tsconfig.json per fil → ger typinfo till reglerna nedan.
    // Kostar lint-tid (~14s → ~21s) men möjliggör enforcement-golv som rent
    // syntaktiska regler inte kan uttrycka. tsconfigRootDir = repo-rot eftersom
    // ESLint annars förankrar mot tooling/config/.
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname + "/../..",
      },
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      // consistent-type-imports tvingar `import type` för type-only-importer
      // → backar mekaniskt upp dependency-cruiser-regeln "UI importerar server
      // type-only" på källnivå (#9).
      "@typescript-eslint/consistent-type-imports": "error",
      // Ratchet (#47): all `any` eliminerad i src utom datalagrets flytande
      // query-yta (IDataStore.ts, block-disabled + dokumenterad). Skärper från
      // next/typescript:s `warn` → `error` så NYA `any` blockerar CI.
      "@typescript-eslint/no-explicit-any": "error",
      // Dubbel-castar + rå JSON.parse — se RESTRICTED_SYNTAX_BASE ovan.
      // Arvodesformeln inline — se RESTRICTED_FEE_FORMULA ovan.
      "no-restricted-syntax": ["error", ...RESTRICTED_SYNTAX_BASE, ...RESTRICTED_FEE_FORMULA],
      // Promise-säkerhet: oavsiktligt obevakade promises, async-callbacks i
      // synkron/void-kontext, och `await` på icke-thenables är vanliga
      // buggkällor som bara typinfo kan upptäcka (#9).
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      // Uttömmande switch (#1469): en switch över en union/enum måste täcka
      // alla medlemmar explicit (en `default` räknas inte som täckning). Att
      // lägga till en unionsmedlem blir då ett lint-fel på varje switch som
      // glömt den — i stället för en tyst fall-igenom i produktion.
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      // Utvärderade men uppskjutna (#9): no-unnecessary-condition (~105 brott)
      // och strict-boolean-expressions (~529) är för stora för ett svep —
      // ratchas per katalog i uppföljnings-issue. Typinfon ovan är redan på, så
      // de tillkommer utan extra parser-overhead när de aktiveras.
      // Underscore-prefix = avsiktligt oanvänd (signaturkrav, framtida bruk).
      // Skiljer medvetna platshållare från faktiskt bortglömd kod.
      // ── strictTypeChecked-urval med baslinje (#1469, steg 2) ──────────
      // Reglerna nedan är `error`; dagens skuld ligger i eslint-suppressions.json
      // (bulk-suppression) och betas av med `bun run lint:prune`. NYA brott
      // fäller CI. no-base-to-string och JSON.parse-förbudet baselineades
      // INTE — de rättades (riktiga "[object Object]"-buggar resp. ovaliderad
      // extern data).
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/no-deprecated": "error",
      "@typescript-eslint/no-unnecessary-condition": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/require-await": "error",
      "@typescript-eslint/no-unnecessary-type-conversion": "error",
      "@typescript-eslint/no-misused-spread": "error",
      "@typescript-eslint/no-dynamic-delete": "error",
      "@typescript-eslint/prefer-promise-reject-errors": "error",
      "@typescript-eslint/no-redundant-type-constituents": "error",
      "@typescript-eslint/only-throw-error": "error",
      "@typescript-eslint/use-unknown-in-catch-callback-variable": "error",
      "@typescript-eslint/no-unnecessary-boolean-literal-compare": "error",
      "@typescript-eslint/no-unnecessary-template-expression": "error",
      "@typescript-eslint/unified-signatures": "error",
      "@typescript-eslint/no-unnecessary-type-parameters": "error",
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: false, allowNullish: false, allowAny: false, allowNever: false, allowRegExp: false },
      ],
      "@typescript-eslint/restrict-plus-operands": "error",
      "@typescript-eslint/unbound-method": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      complexity: ["error", { max: 8 }],
      "max-depth": ["error", 4],
      "max-lines-per-function": [
        "error",
        { max: 100, skipBlankLines: true, skipComments: true, IIFEs: true },
      ],
      "max-params": ["error", 5],
      "max-nested-callbacks": ["error", 4],
    },
  },
  {
    // `any` får inte läcka in i produktionskoden (#1469): värden av typen
    // `any` (från otypade bibliotek, JSON.parse, `catch (e)` utan typ …) får
    // varken tilldelas, anropas, indexeras, returneras eller skickas vidare.
    // Smalna med zod/typvakter i stället. Gäller bara src/ tills vidare —
    // test/ och tooling/ har otypade testhjälpare som typas i en uppföljning
    // (se #1469).
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      // Kalenderdagen är Stockholmsdagen (#1677) — se RESTRICTED_UTC_DAY ovan.
      // Statusmängder bor hos sin enum (#2005) — se RESTRICTED_STATUS_SETS ovan.
      "no-restricted-syntax": [
        "error", ...RESTRICTED_SYNTAX_BASE, ...RESTRICTED_FEE_FORMULA, ...RESTRICTED_UTC_DAY, ...RESTRICTED_STATUS_SETS,
      ],
      // Byggflaggan är inte runtime-läget (#1914) — se RESTRICTED_DEMO_BUILD_FLAG ovan.
      "no-restricted-properties": ["error", ...RESTRICTED_DEMO_BUILD_FLAG],
    },
  },
  {
    // Byggflaggans enda godkända läsare (#1914): undantaget står här, inte som eslint-disable.
    files: [DEMO_BUILD_FLAG_HOME],
    rules: {
      "no-restricted-properties": "off",
    },
  },
  {
    // Server- och delad kod formaterar inte datum i processens tidszon (#1677).
    files: ["src/lib/server/**/*.ts", "src/lib/shared/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error", ...RESTRICTED_SYNTAX_BASE, ...RESTRICTED_FEE_FORMULA, ...RESTRICTED_UTC_DAY, ...RESTRICTED_TZLESS_FORMAT,
        ...RESTRICTED_STATUS_SETS,
      ],
    },
  },
  {
    // Arvodesformelns hem (#2174) — samma lista som ovan, utan formelförbudet.
    files: [FEE_FORMULA_HOME],
    rules: {
      "no-restricted-syntax": [
        "error", ...RESTRICTED_SYNTAX_BASE, ...RESTRICTED_UTC_DAY, ...RESTRICTED_TZLESS_FORMAT, ...RESTRICTED_STATUS_SETS,
      ],
    },
  },
  {
    // ── Import-hygien (#-import-lint) ────────────────────────────────
    // Arkitektur-GRÄNSERNA (cykler, lager, phantom-deps, router-komposition)
    // vaktas av dependency-cruiser (tooling/config/dependency-cruiser.cjs).
    // ESLint kompletterar med KÄLLNIVÅ-hygien som dep-cruiser inte uttrycker:
    // deterministisk ordning, inga dubbletter, konsekvent type-import-stil.
    // Alla `error` → CI (`--max-warnings 0`) fäller nya brott.
    files: ["**/*.{ts,tsx,mts}"],
    plugins: { "import-x": importX },
    rules: {
      // Deterministisk import-ordning: externa paket → interna (@/...) →
      // relativa. Inga blank-rader påtvingas (newlines-between: ignore) och
      // side-effect-importer flyttas inte → ingen runtime-risk. Alfabetisering
      // inom grupp håller diffar små vid nya importer.
      "import-x/order": [
        "error",
        {
          groups: ["builtin", "external", "internal", "parent", "sibling", "index", "object"],
          pathGroups: [{ pattern: "@/**", group: "internal", position: "after" }],
          pathGroupsExcludedImportTypes: ["builtin"],
          "newlines-between": "ignore",
          alphabetize: { order: "asc", caseInsensitive: true },
        },
      ],
      // Slå ihop flera importer från samma modul (vanlig merge-artefakt).
      "import-x/no-duplicates": "error",
      // En modul får inte importera sig själv.
      "import-x/no-self-import": "error",
      // `./foo/../bar` → `./bar`; städar onödiga path-segment.
      "import-x/no-useless-path-segments": ["error", { noUselessIndex: false }],
      // Importer ska ligga först i filen + ha en blank rad efter blocket.
      "import-x/first": "error",
      "import-x/newline-after-import": "error",
      // Exporterade bindningar får inte vara muterbara (let/var) → undvik
      // spökmutation av en annan moduls state.
      "import-x/no-mutable-exports": "error",
      // `import {} from "x"` (tomt namngivet block) är nästan alltid ett misstag.
      "import-x/no-empty-named-blocks": "error",
    },
  },
  {
    // Mjuka upp för testfiler — de tenderar vara längre med setup/teardown.
    files: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", "test/**/*.{ts,tsx}"],
    rules: {
      "max-lines-per-function": "off",
      complexity: "off",
      // bun:test:s `expect(...).resolves/.rejects`-matchers är async i runtime
      // men typas som icke-thenable i bun-types → `await` ger falska positiv.
      // Stäng av för tester (vi await:ar dem medvetet) (#92).
      "@typescript-eslint/await-thenable": "off",
    },
  },
  {
    // Scripts har naturligt mer setup-kod.
    files: ["tooling/scripts/**/*.ts"],
    rules: {
      "max-lines-per-function": ["error", { max: 200 }],
    },
  },
  {
    // Serverkoden loggar STRUKTURERAT, inte till konsolen (#1080).
    //
    // Före #1080 fanns sex `console.error` i hela serverkoden och inget annat.
    // Att lägga till en logger utan att stänga dörren hade bara gett en sjunde
    // väg: nästa `console.error` hamnar i containerloggen utan request-id, utan
    // maskering, och utan att gå att larma på.
    //
    // `observability/logger.ts` är undantaget — den ÄR skrivvägen, och skriver
    // avsiktligt JSON till stderr. Övriga områden (skript, CLI, UI) loggar till
    // konsolen med flit och berörs inte.
    files: ["src/lib/server/**/*.ts"],
    ignores: ["src/lib/server/**/*.test.ts"],
    rules: {
      "no-console": "error",
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "reports/**",
    ".claude/**",     // worktrees och personliga scratchfiler
    "src/shared/generated/**", // genererade Prisma-typer
    "next-env.d.ts",
    "office-addin/dist/**", // bygg-artefakt (taskpane.js/html)
    "helper-ui/dist/**",   // bygg-artefakt (main.cjs + dmg)
  ]),
]);

export default eslintConfig;
