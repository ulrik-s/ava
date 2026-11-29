# ADR 0024 — pg-boss som durabel jobb-kö (server-first)

Status: Accepterad (2026-06-19)
**Reviderad 2026-11-24 (#1900):** `singletonKey` stoppar bara dubbletter i en kö
med en policy, så e-post- och klassningskön byttes mot `email-dispatch-v2`
(`exclusive`) och `classify-document-v2` (`stately`); se [Idempotens](#idempotens).

## Kontext

#421 tog bort den gamla git-peer-runtimens jobb-system (peer-loop +
`compose-jobs`/`rules-job` + `filesystem-claim-store`/`filesystem-event-log`)
och därmed dess durabilitet. Server-first (`bin/server-first.ts`, ADR 0016)
behöver server-sidiga jobb — e-postutskick (`email-dispatch`),
dokumentklassificering (`classify-document`, #518), Fortnox-sync, regelmotor,
Outlook-spegling — som **tål en server-restart** och varken tappas eller
dubbelkörs.

#504 formulerade kravet som en **egen** Postgres-backad kö: en `jobs`-tabell +
`JobQueueRepository` med claim/lease (`SELECT … FOR UPDATE SKIP LOCKED`),
retry/backoff, idempotens och status-fält.

Sedan #504 skrevs har dock **pg-boss** redan wirats in i server-first-runtimen
(`src/lib/server/jobs/job-queue.ts`, `startJobRuntime`). pg-boss är ett moget
bibliotek som gör *exakt* det #504 beskriver, byggt på samma Postgres-
primitiver.

## Beslut

**pg-boss ÄR den durabla jobb-kön. Vi bygger ingen egen `jobs`-tabell/-kö.**
Att underhålla en andra kö-implementation parallellt med pg-boss vore ett brott
mot DRY och en onödig underhållsbörda, utan funktionell vinst.

Varje krav i #504 mappas mot pg-boss:

| #504-krav | pg-boss |
|-----------|---------|
| Claim/lease, ingen dubbelkörning | `fetch` använder `FOR UPDATE SKIP LOCKED`; en kraschad workers lease löper ut → jobbet återtas |
| Retry/backoff, `maxAttempts` | `createQueue(name, { retryLimit, retryBackoff: true, ...JOB_QUEUE_OPTIONS[name] })` (`startJobQueue`, retryLimit 5; köns policy och retention ur `JOB_QUEUE_OPTIONS`) |
| `runAfter` (fördröjd/schemalagd) | `send(name, data, { startAfter })`; cron via `schedule()` |
| Dead-letter | inbyggt `failed`-state efter uttömda retries |
| Status `queued/running/done/failed` | pg-boss jobb-state-maskin |
| Durabelt, inget körande tillstånd i processen | allt committat i Postgres (eget `pgboss`-schema, skilt från drizzle-`public`) |
| Idempotens (UUIDv7, ADR 0017) | se nedan |

### Idempotens

Två lager, i linje med ADR 0017 ("server upsertar på id → ingen dubbel-skapande
vid omspelning"):

1. **Enqueue-dedupe (`singletonKey`):** anrop till `send` förses med en stabil
   nyckel, och kön har en policy som gör nyckeln unik: `exclusive` ger som mest
   ett köat eller pågående jobb per nyckel, `stately` som mest ett köat och ett
   pågående. Upprepade triggers (reconcile-replay, dubbelklick,
   at-least-once-anrop uppströms) skapar då inte dubbletter.
   Med standardpolicyn gör `singletonKey` ingenting. En kös policy kan inte
   bytas efter att kön skapats, så ett byte görs med en ny kö (`-v2`), och
   samma handler tömmer den gamla. Så gjordes det med de gamla köerna utan
   policy: de tömdes av samma handler och togs sedan bort ur koden (#1900,
   #2191). Nästa policybyte görs på samma sätt.
   - `classify-document-v2` (`stately`): `singletonKey = documentId`. En
     dubblett tappas bara när ett jobb redan väntar, och det väntande jobbet
     läser dokumentets aktuella state. Ändras dokumentet medan ett jobb pågår
     köas ett nytt.
   - `email-dispatch-v2` (`exclusive`): `singletonKey = <byrå>:<idempotencyKey>`
     när anroparen anger en nyckel (t.ex. påminnelsens
     `payment.due:<plan>:<månad>`). Nyckeln identifierar ETT mejl (en mottagare
     och ett innehåll) och spärrar för alltid: samma nyckel skickas högst en
     gång per byrå, även långt efter att jobbet är klart (lager 2 nedan). Utan
     nyckel får jobbet en slumpad nyckel (`uuidv7()`), så att mejl utan nyckel
     inte stoppar varandra; den loggas aldrig.

2. **Idempotenta handlers:** varje handler ska kunna köras om utan biverkningar
   (classify skriver samma `documentType`; metadata-uppdateringar är upsertande).
   Detta är handler-design, inte kö-infrastruktur. För mejl är lager 2
   `email_dispatch_log` (#1901): byrå + nyckel skrivs efter ett lyckat utskick,
   och en nyckel som redan finns där skickas inte igen. Kraschar servern mellan
   utskick och loggning skickas mejlet igen vid omförsöket (ett tappat mejl är
   värre än ett dubbelt).

### Avgränsning

pg-boss kör sin egen schema-migration (`boss.start()`) i sitt `pgboss`-schema —
det ligger utanför drizzle-toolchainen (ADR 0019) med flit; de delar bara
Postgres-instans, inte schema. `fromDrizzle`-adaptern används INTE (antar
`pg`-resultatformen, krockar med postgres-js/pglite) → pg-boss får egen
connection mot samma DB.

## Konsekvenser

- **#504 stängs** — durabilitetskravet är uppfyllt av pg-boss; den egna kön
  byggs inte.
- Nya server-jobb läggs till genom att (a) lägga ett namn i `JOB_QUEUES`, (b)
  registrera en handler i `buildServerFirstJobHandlers`, (c) enqueue:a via en
  port (`QueueBackedEmailSender`/`QueueBackedDocumentAnalyzer`-mönstret) med en
  `singletonKey` när idempotens behövs. `createQueue` får köns optioner ur
  `JOB_QUEUE_OPTIONS`, och en ny kö som använder `singletonKey` får en policy där.
- Portarnas enhetstester mockar `boss.send` och verifierar payload +
  `singletonKey`, men köernas dubblettstopp testas mot riktig pg-boss
  (`PG_TEST_URL`).
- **Bakåtrullning (#1900):** backas servern till en tagg från före köbytet
  väntar mejl och dokumentanalyser i `email-dispatch-v2` och
  `classify-document-v2` tills en nyare tagg körs igen. Efter 14 dagar tar
  pg-boss bort dem.
- Om vi någon gång vill bort från pg-boss-beroendet får en egen kö övervägas på
  nytt — men först när ett konkret skäl finns (denna ADR supersedas då).

## Relaterat

ADR 0016 (server-first), ADR 0017 (idempotens/UUIDv7), ADR 0019 (Postgres-
schema/toolchain), ADR 0020 (repository-söm). Ersätter durabiliteten som
försvann i #421. Stänger #504.
