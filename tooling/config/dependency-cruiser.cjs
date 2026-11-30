/**
 * dependency-cruiser regler för AVA.
 *
 * Mål:
 *   - Inga cirkulära imports (fångar dålig modulisering)
 *   - Inga "föräldraknark" — tester får importera prod-kod, ej tvärtom
 *   - Inga orphan-moduler (filer ingen importerar — kandidater för bortrensning)
 *
 * Kör: `bun run deps:check`
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Cirkulära beroenden indikerar dålig modulisering. Bryt cykeln.",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-orphans",
      severity: "warn",
      comment:
        "Modul som ingen importerar — antingen oanvänd (ta bort) eller saknad referens.",
      from: {
        orphan: true,
        pathNot: [
          "(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$",
          "\\.d\\.ts$",
          "(^|/)tsconfig\\.json$",
          // Registrerar happy-dom globalt (bunfig preload) — importeras aldrig.
          "^test/setup/happy-dom-register\\.ts$",
          // Webpack-stub (next.config NODE_STUB) — aliasas in i browser-
          // bundle:n via resolve.alias, importeras aldrig direkt. Per design
          // orphan i import-grafen.
          "(^|/)lib/shared/stubs/.+",
          "src/app/.+/(page|layout|loading|error|not-found|route)\\.tsx?$",
        ],
      },
      to: {},
    },
    {
      name: "no-deprecated-core",
      severity: "warn",
      from: {},
      to: { dependencyTypes: ["deprecated"] },
    },
    {
      name: "no-test-imports-from-prod",
      severity: "error",
      comment: "Produktionskod får inte importera testfiler.",
      from: { pathNot: "\\.test\\.tsx?$" },
      to: { path: "\\.test\\.tsx?$" },
    },
    {
      name: "no-non-package-json",
      severity: "error",
      comment: "Importer av paket som inte finns i package.json.",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      // ADR 0001: backend-pluggbarhet. Git-backendens cache/sök-internals
      // (in-memory content-cache, in-process search-index, klient-sidig
      // text-extraktion) FINNS INTE i Postgres-läget. Kontrakt-lagret
      // (IDataStore/IPorts-interfaces, routrar, shared) och Postgres-
      // backenden i src/lib/server/repositories/ (ADR 0020) MÅSTE gå via
      // IPorts.searchIndex-porten och får ALDRIG importera dessa git-moduler
      // direkt.
      // (GitBackendRuntime/buildGitPorts FÅR — de ÄR git-backendens wiring.)
      name: "no-git-cache-in-contracts",
      severity: "error",
      comment:
        "Kontrakt-lagret + Postgres-backenden (src/lib/server/repositories/) " +
        "får inte importera git-" +
        "backendens cache/sök-internals (document-content-cache, demo-search-" +
        "index, jobs/extract-text). Gå via IPorts.searchIndex-porten (ADR 0001).",
      from: {
        path: [
          "^src/lib/server/data-store/IDataStore\\.ts$",
          "^src/lib/server/ports\\.ts$",
          "^src/lib/server/routers/",
          "^src/lib/shared/",
          "^src/lib/server/repositories/",
        ],
      },
      to: {
        path: [
          "^src/lib/client/demo/document-content-cache\\.ts$",
          "^src/lib/server/adapters/demo-search-index\\.ts$",
          "^src/lib/client/jobs/extract-text",
        ],
      },
    },
    {
      // Lager-gräns (docs/architecture.md §"Tre lager"): `shared` är delad kod
      // (Zod-scheman, domän-helpers) synlig för alla lager. Den får därför
      // INTE bero på vare sig UI- (`client`) eller backend-lagret (`server`) —
      // annars är den inte längre delbar. Enums/domänlogik som både client och
      // server behöver hör hemma här, inte i client/.
      name: "shared-must-not-import-up",
      severity: "error",
      comment:
        "src/lib/shared får inte importera från client/ eller server/. Flytta " +
        "delad kod (enums, domän-helpers) till shared istället för att låta " +
        "shared bero uppåt.",
      from: { path: "^src/lib/shared/" },
      to: { path: "^src/lib/(client|server)/" },
    },
    {
      // Lager-gräns: backendens kontrakt-/domänlager (routrar, data-store,
      // events, regler, auth, trpc) får inte bero på UI-lagret (`client`).
      // Undantag: de två demo-adaptrarna (demo-document-analyzer, demo-search-
      // index) är git-backendens egen wiring, KÖR klient-sidigt och får röra
      // client-cachen — den gränsen vaktas i stället av
      // `no-git-cache-in-contracts` ovan.
      name: "server-contracts-must-not-import-client",
      severity: "error",
      comment:
        "Server-routrar/domänlogik får inte importera från client/. Ren " +
        "domänlogik som servern behöver hör hemma i shared/.",
      from: {
        path: "^src/lib/server/",
        pathNot: "^src/lib/server/adapters/demo-(document-analyzer|search-index)\\.ts$",
      },
      to: { path: "^src/lib/client/" },
    },
    {
      // Lager-gräns: UI-lagret (app/, components/, lib/client) får referera
      // backend-lagret BARA via typer (tRPC `AppRouter`-kontraktet etc) —
      // aldrig dra in körbar server-kod. Undantag: composition-root:en där
      // backend faktiskt wire:as ihop in-process i browsern (browser ÄR
      // runtime, se architecture.md). Håll den listan kort. (Klientens lokala
      // lager `lib/client/local-store/` undantas här men vaktas snävare av
      // `local-store-imports-only-in-memory-core` nedan, #2179.)
      name: "ui-imports-server-by-type-only",
      severity: "error",
      comment:
        "UI-lagret får bara type-only-importera från server/ (tRPC-kontrakt). " +
        "Värde-importer av server-kod är tillåtna endast i composition-root: " +
        "lib/client/backend/, in-process-link, demo-bootstrap.",
      from: {
        path: "^src/(app|components)/|^src/lib/client/",
        pathNot:
          "^src/(lib/client/(backend/|local-store/|demo/in-process-link\\.ts$)|components/shell/demo-bootstrap\\.tsx$)",
      },
      to: {
        path: "^src/lib/server/",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      // Lager-gräns (#2179, docs/architecture.md §"Klientens lokala lager"):
      // `lib/client/local-store/` är webbläsarens lokala lager (IndexedDB,
      // BroadcastChannel, mutations-kö, reconcile). Det kör aldrig på servern
      // och använder webbläsar-API:er, inte importer — därför en uttrycklig
      // regel: servern och dess binärer får inte dra in det.
      name: "server-must-not-import-local-store",
      severity: "error",
      comment:
        "src/lib/server/ och src/bin/ får inte importera klientens lokala lager " +
        "(lib/client/local-store/: IndexedDB, BroadcastChannel). Delade scheman " +
        "och protokolltyper hör hemma i server/data-store/in-memory/ eller shared/.",
      from: { path: "^src/(lib/server|bin)/" },
      to: { path: "^src/lib/client/local-store/" },
    },
    {
      // Motsatt riktning (#2179): det lokala lagret bygger på den rena
      // in-memory-kärnan (LocalStore, delegater, köpostens schema, synk-
      // protokollets typer) men får inte dra in server-only-moduler (routrar,
      // repositories/Drizzle, db, server-synk, jobb). Tillåtelselista: bara
      // `server/data-store/in-memory/` och `server/queued-call.ts`.
      name: "local-store-imports-only-in-memory-core",
      severity: "error",
      comment:
        "lib/client/local-store/ får från server/ bara importera in-memory-kärnan " +
        "(server/data-store/in-memory/) och queued-call.ts — aldrig routrar, " +
        "repositories, db eller annan server-only-kod.",
      from: { path: "^src/lib/client/local-store/" },
      to: {
        path: "^src/lib/server/",
        pathNot: "^src/lib/server/(data-store/in-memory/|queued-call\\.ts$)",
      },
    },
    {
      // Lager-gräns (docs/architecture.md §"Tre lager"): `shared` är delad
      // domänkod (Zod-scheman, rena helpers) som körs i ALLA lager — server,
      // klient, tester, build-skript. Den måste därför vara framework-agnostisk:
      // ingen import av react/next/@trpc. Ramverks-beroende kod hör hemma i
      // client/ (UI) eller server/ (tRPC), inte i shared/. (`shared-must-not-
      // import-up` vaktar grannskapet — egna lager; den här vaktar uppåt mot
      // npm-ramverken.) node_modules-löven react/react-dom/next/@trpc hålls
      // kvar i grafen av exclude-undantaget längst ned just för denna regel.
      name: "shared-must-be-framework-agnostic",
      severity: "error",
      comment:
        "src/lib/shared får inte importera react/react-dom/next/@trpc. Det är " +
        "framework-agnostisk delad domänkod (scheman, helpers) — lägg " +
        "ramverks-beroende kod i client/ eller server/.",
      from: { path: "^src/lib/shared/" },
      to: { path: "node_modules/(react|react-dom|next|@trpc)(/|$)" },
    },
    {
      // Gränsen åt andra hållet (#2321): helpern är en egen process med egen
      // certifikatinfrastruktur (lokal CA, ADR 0006). Webbappen och Office-
      // tillägget pratar med den över loopback via kontraktet i
      // src/lib/shared/helper/ och drar aldrig in helperns kod.
      name: "app-must-not-import-helper",
      severity: "error",
      comment:
        "Webbappen och Office-tillägget pratar med helpern över loopback " +
        "(HTTP/HTTPS, ADR 0006) via kontraktet i src/lib/shared/helper/ " +
        "och importerar aldrig helper-ui/ (motorn, den lokala CA:n). ADR 0006, ADR 0030.",
      from: { path: "^(src|office-addin)/" },
      to: { path: "^helper-ui/" },
    },
    {
      // Lager-gräns (#85): helper-paketet (@ava/helper-ui — Electron-skal +
      // in-process-motor, ADR 0030) är ett separat build-target (egen bundler)
      // som delar kod med web-appen ENBART via det framework-agnostiska shared-
      // lagret (protocol-kontrakt, scheman, node-http-adapter). Den får aldrig
      // dra in UI- (client/) eller backend- (server/) kod — det skulle koppla en
      // fristående process till Next-appens interna lager och vore första steget
      // mot att tvingas bryta ut ett @ava/core-paket (#85 är deferred just för
      // att den här gränsen räcker som REGEL, utan paket). Samma gräns gäller
      // framtida add-ins (lägg till from-path per target).
      name: "helper-ui-only-imports-shared",
      severity: "error",
      comment:
        "helper-ui får bara importera från src/lib/shared/ (delad, framework-" +
        "agnostisk kärna) — aldrig client/. server/ får type-only-importeras " +
        "(AppRouter), se nästa regel. (Se #85.)",
      from: { path: "^helper-ui/" },
      to: { path: "^src/lib/client/" },
    },
    {
      // Helpern är en TUNN tRPC-over-HTTP-klient (ADR 0031), precis som Office-
      // add-ins (ADR 0013). Den får referera backend-lagret ENBART via TYPER
      // (AppRouter-kontraktet) — aldrig dra in körbar server-kod i bundlen.
      // Speglar `addin-imports-server-by-type-only`.
      name: "helper-ui-imports-server-by-type-only",
      severity: "error",
      comment:
        "helper-ui får bara type-only-importera src/lib/server/ (tRPC-kontraktet " +
        "AppRouter, ADR 0031) — aldrig värde-importera server-kod.",
      from: { path: "^helper-ui/" },
      to: { path: "^src/lib/server/", dependencyTypesNot: ["type-only"] },
    },
    {
      // Add-in-gräns (#72, ADR 0013): Outlook-add-in:en är en TUNN HTTP-klient.
      // Den återanvänder web-appens klient-lager (tRPC-add-in-klient + Graph-
      // helpers) men får bara referera backend-lagret via TYPER (AppRouter-
      // kontraktet) — aldrig dra in körbar server-kod i bundlen. Samma princip
      // som `ui-imports-server-by-type-only`, fast för add-in-target:et.
      name: "addin-imports-server-by-type-only",
      severity: "error",
      comment:
        "Office-add-in (office-addin/) får bara type-only-importera server/ " +
        "(tRPC-kontraktet AppRouter). Värde-importer av server-kod hör inte " +
        "hemma i en tunn HTTP-klient (ADR 0013).",
      from: { path: "^office-addin/" },
      to: { path: "^src/lib/server/", dependencyTypesNot: ["type-only"] },
    },
    {
      // Pluggbar ledger/faktura (ADR 0011, #234): faktura-domänen — det
      // framework-agnostiska shared-lagret + billing-routrarna (invoice/
      // billingRun/reports) — är SYSTEMOBEROENDE. Den får importera PORTEN
      // (`integrations/ledger/`) men ALDRIG en konkret connector
      // (`integrations/<system>/`, t.ex. fortnox). Det bevisar att
      // fakturamodulen är fristående och utbytbar. Wiring av en connector hör
      // hemma i composition-root:en (`src/bin/server-runtime.ts`), inte i
      // domänen. (shared kan ändå inte importera server alls — vaktas av
      // `shared-must-not-import-up`; raden här fångar billing-routrarna.)
      name: "invoice-domain-not-import-connector",
      severity: "error",
      comment:
        "Faktura-domänen (shared + billing-routrar) får importera ledger-" +
        "PORTEN (integrations/ledger/) men aldrig en connector " +
        "(integrations/<system>/). Wire connectorer i server-runtime, inte i " +
        "domänen (ADR 0011, #234).",
      from: {
        path: [
          "^src/lib/shared/",
          "^src/lib/server/routers/(invoice|billingRun|reports|ledger)\\.ts$",
          "^src/lib/server/routers/billingRun/",
        ],
      },
      to: {
        path: "^src/lib/server/integrations/",
        pathNot: "^src/lib/server/integrations/ledger/",
      },
    },
    {
      // Kompositions-disciplin: varje top-level-router (`routers/<x>.ts`)
      // exporterar EN `xRouter` och komponeras ihop i `_app.ts`. Routrar får
      // inte importera varandra — det skapar implicit koppling, cykler och gör
      // att de inte längre går att resonera om/testa isolerat. Delad
      // domänlogik hör hemma i shared/ eller server-interna helpers, inte i en
      // grann-router. `_app.ts` är undantaget — det ÄR kompositionsroten.
      // (Subdir-filer som routers/document/core.ts är INTE top-level-routrar;
      // de matchar inte to-mönstret nedan och får komponeras fritt inom sin
      // modul — den gränsen vaktas av `router-internals-private`.)
      name: "routers-compose-via-app",
      severity: "error",
      comment:
        "tRPC-routrar får inte importera varandra. Komponera top-level-routrar " +
        "i routers/_app.ts; dela domänlogik via shared/ eller server-interna " +
        "helpers, inte via en grann-router.",
      from: {
        path: "^src/lib/server/routers/",
        pathNot: "^src/lib/server/routers/_app\\.ts$",
      },
      to: { path: "^src/lib/server/routers/[^/]+\\.ts$" },
    },
    {
      // Inga djupa cross-module-importer: en router som splittas i flera filer
      // lägger sina interna delar i en subdir (`routers/document/` →
      // core/folders/suggestions/events/shared). Den publika ytan är
      // kompositionsfilen `document.ts` (exporterar `documentRouter`); de
      // interna procedurgrupperna är privata. Bara `document.ts` + syskon inom
      // `document/` får importera dem — alla andra ska konsumera documentRouter
      // via _app, inte djupimportera interna grupper. Samma mönster gäller
      // varje framtida `routers/<x>/`-submodul (lägg till en rad per submodul).
      name: "router-internals-private",
      severity: "error",
      comment:
        "Djup cross-module-import förbjuden: routers/document/ är document-" +
        "routerns privata procedurgrupper. Bara document.ts (+ syskon i " +
        "document/) får importera dem; andra moduler går via documentRouter/_app.",
      from: { pathNot: "^src/lib/server/routers/document(/|\\.ts$)" },
      to: { path: "^src/lib/server/routers/document/" },
    },
    {
      // Samma gräns som `router-internals-private`, för billingRun-routerns
      // undermapp (#1766): `billingRun.ts` komponerar procedurgrupperna i
      // `routers/billingRun/`, som bara den och syskonen får importera.
      name: "billingRun-router-internals-private",
      severity: "error",
      comment:
        "Djup cross-module-import förbjuden: routers/billingRun/ är billingRun-" +
        "routerns privata procedurgrupper. Bara billingRun.ts (+ syskon i " +
        "billingRun/) får importera dem; andra moduler går via billingRunRouter/_app.",
      from: { pathNot: "^src/lib/server/routers/billingRun(/|\\.ts$)" },
      to: { path: "^src/lib/server/routers/billingRun/" },
    },
    {
      // ADR 0005 §3: hemligheter lämnar aldrig servern. Valvet (secrets/) och
      // integrationernas token-store/oauth får bara importeras av server-koden,
      // inte ens type-only och inte från composition-root i browsern.
      name: "secrets-stay-on-server",
      severity: "error",
      comment:
        "Hemligheter och tokens (src/lib/server/secrets/, integrations/*token-store, " +
        "*/oauth) får bara importeras av server-koden (ADR 0005 §3). Klient, UI, " +
        "shared, helper-ui, office-addin och ava-cli går via tRPC.",
      from: { path: "^(src/(app|components|lib/(client|shared))|helper-ui|office-addin|tooling/ava-cli)/" },
      to: { path: "^src/lib/server/(secrets/|integrations/((fortnox|msgraph)/)?(token-store|oauth)\\.ts$)" },
    },
    {
      name: "routers-not-import-db-or-drizzle",
      severity: "error",
      comment:
        "ADR 0001 (regel 1) + ADR 0020: routrar läser/skriver bara via ctx.dataStore/ctx.repos. " +
        "De importerar aldrig Drizzle-schemat (server/db/) eller en Drizzle-implementation av ett repository.",
      from: { path: "^src/lib/server/routers/" },
      to: { path: "^src/lib/server/(db/|repositories/drizzle-)" },
    },
  ],
  options: {
    // Följ type-only-imports (`import type`). Utan detta räknas inte type-
    // kanter, vilket (a) får rena interface-/typ-moduler (IDataStore, IPorts,
    // AuthProvider …) att felaktigt flaggas som orphans, och (b) gör att
    // lager-reglernas `dependencyTypesNot: ["type-only"]` inte kan urskilja
    // type- från värde-importer. Påslaget löser bådadera.
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: [
        "(^|/)\\.next(/|$)",
        // node_modules utesluts ur grafen UTOM react/react-dom/next/@trpc.
        // De fyra hålls kvar som (icke-traverserade, via doNotFollow ovan)
        // löv-noder så att `shared-must-be-framework-agnostic` kan path-matcha
        // kanten src/lib/shared → ramverk. Övriga paket exkluderas som förr.
        "(^|/)node_modules/(?!(react|react-dom|next|@trpc)(/|$))",
      ],
    },
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      mainFields: ["main", "types"],
    },
    reporterOptions: {
      dot: { collapsePattern: "node_modules/(@[^/]+/[^/]+|[^/]+)" },
      archi: {
        collapsePattern:
          "^src/(app|components|lib/client|lib/server/(routers|repositories|data-store)|lib/shared/schemas)",
      },
    },
  },
};
