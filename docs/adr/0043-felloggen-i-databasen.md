# ADR 0043 — Felloggen i databasen: serverns och klienternas fel i 30 dagar

**Status:** Antagen · **Datum:** 2026-11-30 · **Issue:** #2340 · **Intag:** ava-feedback#159
**Bygger på:** [ADR 0024](0024-pg-boss-som-durabel-jobbko.md) (jobbkön),
[ADR 0020](0020-typat-repository-i-stallet-for-prisma-formad-seam.md) (porten på kontexten),
[ADR 0019](0019-postgres-schema-och-db-toolchain.md) (additiva migrationer),
`docs/observability.md` (#1080)

## Kontext

Serverns fel finns i dag bara som JSON-rader i containerloggen (`jsonSink`,
#1080). Där rensas de aldrig, och AVA kan inte läsa dem själv: den som vill
veta vad som gick fel måste in på servern med `docker logs`. Ett bakgrundsjobb
som kastar loggas inte alls, jobbköns startfel skrivs bara med `console.log`,
och ohanterade undantag i serverprocessen går förbi loggern.

Klienternas fel (webbläsaren, AVA Helper, Outlook-tillägget) rapporteras inte
alls.

## Beslut

- **Tabellen.** Poster på `warn` och `error` sparas också i den serverinterna
  tabellen `error_log` (migration 0065), genom en andra sink bakom samma
  `LogRecord`: `teeSink(jsonSink, databas-sinken)`. Containerloggens innehåll
  ändras inte. Tabellen synkas aldrig och står inte i synkregistret.
  `error_log_digest` håller en text per byrå och dygn.
- **Porten.** `ErrorLogStore` (`src/lib/server/observability/`) skriver i
  batch, listar, grupperar, rensar och sparar dygnstexten, allt avgränsat till
  byrån. Bara server-first-runtimen har en (`DrizzleErrorLog`); demon och
  webbläsarens egen router saknar den.
- **Sinken.** Buffrar högst 500 poster i minnet och skriver i batch utanför
  anropet; är bufferten full tappas de äldsta och antalet skrivs till
  containerloggen. Den kastar aldrig, och ett skrivfel går bara till
  containerloggen, aldrig tillbaka genom loggern.
- **Klienterna** rapporterar via `errorLog.report` (senare arbetsorder), med
  tak per användare. Deras `event`, `code`, `location` och `requestId` är
  maskinläsbara. Bara `message` är fri text: den maskeras med `redactMessage`
  och sparas med högst 500 tecken.
- **Läsning.** Bara ADMIN läser, via routern `errorLog` (ADR 0035).
- **Rensning.** Poster äldre än 30 dagar raderas varje natt 02:30 (kön
  `error-log-retention`, ADR 0024).
- **Inget lämnar byråns server.** AI:n (ADR 0027) får bara grupperade rader
  (händelse, kod, nivå, källa, antal), aldrig meddelandetexten.

## Alternativ

- **Containerloggen som i dag.** Gratis, men AVA kan inte läsa den, den rensas
  aldrig, och klienternas fel kommer inte dit.
- **Extern felrapportering** (GlitchTip, #1080). Färdiga vyer och larm, men
  felen lämnar byråns server, och ett felmeddelande kan bära klientuppgifter.
- **pg-boss tabeller eller `change_log`.** Finns redan, men har fel form och
  fel livslängd: jobbtabellerna rensas efter pg-boss regler, och `change_log`
  driver synken till klienterna.

## Konsekvenser

- En ny tabell som följer med i säkerhetskopiorna (ADR 0039). En post kan
  därför finnas kvar i en säkerhetskopia efter 30 dagar.
- Skrivningen får aldrig fälla eller fördröja ett anrop: bufferten, batchen
  och reserven till containerloggen finns för det.
- Taket på bufferten (och senare per användare) skyddar mot felloopar.
- Ett felmeddelande kan innehålla ett namn som maskeringen inte fångar
  (`redact.ts` känner bara igen säkra former). Därför läser bara ADMIN, och
  AI:n får aldrig texten.
- Poster utan byrå (jobb, processfel) sparas på serverns byrå
  (`AVA_ORGANIZATION_ID`).
