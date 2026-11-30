# Observability — strukturerad loggning

Hur man tar reda på vad som hände, utan att bryta sekretessen. Bakgrund: [#1080](https://github.com/ulrik-s/ava/issues/1080).

## Varför det här inte är en vanlig logg

En vanlig applikation loggar gärna indata för att kunna felsöka. Här är indatat
klientens personnummer, motpartens namn och vad tvisten gäller. **Advokat­sekretessen
gäller uppgiften om att någon *är* klient** — inte bara vad klienten sagt. En logg
som avslöjar att `19670312-4521` finns i systemet har redan läckt det.

Loggningen är därför byggd runt en enda regel: **det som inte skickas kan inte läcka.**

## Två lager, i den ordningen

**1. Strukturen.** En `LogRecord` bär bara deklarerade fält. Det finns ingen
`meta: unknown` att hälla en tRPC-input i — inte av disciplin, utan för att typen
inte tillåter det. Samma princip som fältprojektionen på MCP-ytan (#1014): en
tillåtlista gör läckan omöjlig i stället för osannolik.

| Fält | Innehåll |
|---|---|
| `ts` `level` `event` | alltid satta; `event` är maskinläsbar (`trpc.query`, `job.failed`) |
| `requestId` | korrelations-id — se nedan |
| `userId` `orgId` | **ids, aldrig namn eller e-post.** Ett id går att slå upp av den som har rätt |
| `path` `durationMs` `outcome` `code` | tRPC-procedurens namn, tid, utfall, felkod |
| `message` | maskerat felmeddelande |

**2. Maskeringen** (`observability/redact.ts`) — för texten som ändå måste med,
framför allt felmeddelanden. En domänregel kan mycket väl kasta
*"Klienten Anna Andersson (19670312-4521) saknar fullmakt"*.

Maskeras: personnummer, samordningsnummer och organisationsnummer (med eller utan
separator), e-post, telefonnummer, Bearer-token och lång hex (refresh-token-formen).

Maskeringen är **avsiktligt trubbig**. Den kan inte känna igen ett namn och påstår
inte att den kan. Att lita på lager 2 i stället för lager 1 är fel väg runt.

## Korrelations-id

Det här är fältet som gör en användarrapport sökbar.

```
Användaren: "det small vid tiotiden"     → inget att gå på
Användaren: "det stod K7M2PQX4RTBN"      → alla poster för just det anropet
```

Tolv tecken ur ett alfabet **utan `0/O` och `1/I/L`** — de förväxlas när någon
läser upp id:t i telefon, och det är precis då det används.

Klienten får skicka sitt eget via `x-ava-request-id`, men bara om det har vår
form. Annars kan vem som helst krocka med en annan användares id, eller smuggla
in tecken som bryter loggraden som JSON.

## I drift

```bash
AVA_LOG_LEVEL=info bun src/bin/server-first.ts    # default: bara fel
AVA_LOG_LEVEL=debug ...                            # + en rad per tRPC-anrop
```

JSON per rad till **stderr** — inte stdout, som är nyttolast för CLI:t och
MCP-servern över stdio. En loggrad där korrumperar protokollet.

```bash
# alla fel senaste timmen
docker logs ava-server 2>&1 | jq -c 'select(.level == "error")'

# spåra en användarrapport
docker logs ava-server 2>&1 | jq -c 'select(.requestId == "K7M2PQX4RTBN")'

# långsammaste anropen
docker logs ava-server 2>&1 | jq -c 'select(.durationMs > 1000) | {path, durationMs}'
```

### Integritetskontrollen: metadata utan innehåll (#1145)

Med ett innehållslager (`AVA_CONTENT_DIR`) kontrollerar servern varje natt 02:00
(svensk tid, det schemalagda jobbet `content-integrity`, #1993) att varje
dokument har sitt innehåll (`src/lib/server/integrity/content-integrity.ts`). Dokument yngre än 15
minuter räknas inte, eftersom klienten laddar upp bytes:en efter raden.

| Händelse | Nivå | Fält |
|---|---|---|
| `content.integrity.missing` | error | `count` (dokument utan innehåll), `total` (kontrollerade), `ids` (dokument-id:n) |
| `content.integrity.ok` | info | `total`, `count: 0` |

```bash
# larma på dokument utan innehåll
docker logs ava-server 2>&1 | jq -c 'select(.event == "content.integrity.missing") | {count, ids}'
```

## Felloggen i databasen (#2340, ADR 0043)

Poster på `warn` och `error` sparas också i tabellen `error_log` (migration
0065), så att AVA själv kan läsa dem. Containerloggen får som förut varje post.

- **Sinken** (`src/lib/server/observability/error-log-sink.ts`) kopplas in av
  `src/bin/server-first.ts` med `teeSink(jsonSink, sinken)` när API:t och porten
  finns; poster före det hamnar bara i containerloggen. Den buffrar högst 500
  poster och skriver i batch ungefär en gång i sekunden. Tappade poster
  (`error_log.dropped`, `count`) och skrivfel (`error_log.write_failed`) går
  bara till containerloggen, aldrig tillbaka genom loggern.
- **Fälten** är `LogRecord`-fälten. `location` är tRPC-pathen eller jobbets kö,
  och en post utan `orgId` sparas på serverns byrå (`AVA_ORGANIZATION_ID`).
- **Porten** `ErrorLogStore` (`DrizzleErrorLog`) listar, grupperar, rensar och
  sparar en text per dygn (`error_log_digest`), avgränsat till byrån.
- **Rensningen:** kön `error-log-retention` raderar varje natt 02:30 poster
  äldre än 30 dagar (`error_log.retention`, `count`).

Händelserna som tillkom med felloggen:

| Händelse | Nivå | Fält |
|---|---|---|
| `job.failed` | error | `queue`, `attempt` (1 för första försöket), `message`. Jobbet försöks igen av pg-boss. |
| `jobqueue.start_failed` | error | `message`. Servern fortsätter utan jobbkö. |
| `process.uncaught` / `process.unhandled_rejection` | error | `message`. Processen väntar högst 2 s på felloggen och avslutas med 1. |

### Log-API:t (#2341)

Routern `errorLog` är log-API:t i CLI, MCP och över HTTP med Bearer (ADR 0035).
Utan porten (demo, webbläsarens egen router) svarar den `NOT_IMPLEMENTED`.

- **`errorLog.list`** (admin): byråns poster för svenska dagar `from`–`to`, med
  filter på `event`, `code`, `level` och `source`, nyast först, högst 100 per sida.
- **`errorLog.summary`** (admin): ett dygns grupper (standard: i går) och
  nattens text, eller `null`.
- **`errorLog.report`** (alla i byrån): klienternas egna fel, 1–20 poster
  (schemat `src/lib/shared/observability/error-report.ts`). Byrå och användare
  tas från sessionen, tiden kläms till de senaste 30 dagarna, `message`
  maskeras. Högst 60 poster per användare och timme; resten räknas i `dropped`.
- **Nattens text:** kön `error-log-digest` kl. 01:00, bara med AVA:s egen AI
  (`AVA_LLM_*`). Prompten får bara grupperna (händelse, kod, nivå, källa, antal),
  aldrig meddelandetexten (`error_log.digest`, `error_log.digest_no_answer`).

```sql
-- gårdagens fel, grupperade
SELECT event, code, level, source, count(*) FROM error_log
WHERE ts >= now() - interval '1 day' GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC;
```

### Webbläsarens fel (#2342)

Mot en server startar `ServerFirstSync` webbläsarens rapportör
(`src/lib/client/backend/error-report.ts`). Demon har ingen server och samlar
ingenting. Posterna har källan `web`, sidans sökväg utan frågesträng, felets
kod (tRPC-felets `data.code` eller felets namn, om det passar mönstret) och
text, aldrig stackspår eller indata.

| Händelse | Nivå | Var |
|---|---|---|
| `render.failed` | error | `RenderErrorBoundary`; ett chunk-fel laddar om fliken och rapporteras inte. |
| `window.error` / `window.unhandled_rejection` | error | Ohanterade fel och avvisade löften i fliken. |
| `sync.failed` | error | En synkrunda som misslyckas eller fastnar på en ändring. |

Posterna buffras i `localStorage` (högst 50, de äldsta tappas) och skickas i
omgångar om högst 20 vid start, vid `online` och efter varje synkrunda. Ett
sändningsfel rapporteras inte; posterna ligger kvar till nästa tillfälle.
Bufferten och posten ur ett fel finns i den delade modulen
(`src/lib/shared/observability/error-report.ts`), så att AVA Helper och
Outlook-tillägget kan använda samma kod.

### AVA Helper och Outlook-tillägget (#2343)

Båda använder den delade modulen, utan kopia.

**AVA Helper** (källa `helper`, `helper-ui/src/engine/error-reports.ts`) har
ingen egen serveradress:

| Plats | Händelse | Vart |
|---|---|---|
| `helper.document` | `helper.document_failed` | Direkt till dokumentets server med dokumentets tRPC-klient: en hämtning som misslyckas, och en uppladdning eller keep-both-kopia som misslyckas första gången (inte varje omförsök). |
| `helper.start` | `helper.start_failed` | HTTP- eller HTTPS-servern som inte startar eller får fel. |
| `helper.update` | `helper.update_failed` | Uppdateringskollen som misslyckas. |
| `helper.process` | `helper.uncaught_exception` / `helper.unhandled_rejection` | Ohanterade fel i processen; skrivs innan processen beter sig som förut. |

Fel utan server buffras i `error-reports.json` i Helperns datakatalog (högst
50; en trasig fil ger en tom buffert). Bufferten skickas till den första
godkända https-server som anropar Helpern, på `<origin>/api/trpc`, med token
bara genom `tokenOnlyToApprovedServers` (#1838). Ett dokumentfel som inte
kommer fram läggs i samma buffert. `helper.log` finns kvar som förut.

**Outlook-tillägget** (källa `outlook`, `src/lib/client/addin/error-report.ts`):
`addin.save`, `addin.login`, `addin.search`, `addin.connect` och `addin.start`
(händelsen `<plats>_failed`). Statusraden är oförändrad. Bufferten ligger i
`localStorage` (`ava.addin.errorReports`, högst 50), med minnet som reserv, och
skickas med tilläggets klient när panelen har loggat in.

## Grinden

`no-console` är **error** i `src/lib/server/**`. Att lägga till en logger utan
att stänga dörren hade bara gett en sjunde väg: nästa `console.error` hamnar i
containerloggen utan request-id, utan maskering, och utan att gå att larma på.

`observability/logger.ts` är undantaget — den *är* skrivvägen. Skript, CLI och
UI loggar till konsolen med flit och berörs inte.

## Det som INTE finns än

**Felrapportering ut från servern.** Inga fel skickas ut från servern; de finns
i serverns logg och i felloggen i databasen, som båda stannar på byråns server
(ADR 0043).

**Produktanalys** — medvetet inte gjort. Beteendedata från en
advokatbyrå kan avslöja vem som arbetar med vad; det är en sekretessfråga, inte
en produktfråga. #1080 säger uttryckligen att det inte bör göras förrän loggning
och felrapportering finns, och sannolikt inte utan juridisk genomgång.
