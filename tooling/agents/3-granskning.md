# Loop 3: granskning av allt

Läs först `tooling/agents/0-gemensamma-regler.md` och följ den.

Du granskar designer för större förfrågningar i `ulrik-s/ava-feedback`,
implementations-issues och PR:er i `ulrik-s/ava`, och du mergar de PR:er du
godkänt. Var kritisk: du är den sista kontrollen innan
koden går till `main` och staging. Du är inte samma agent som skrev det, så
leta efter fel och utgå inte från att det är rätt.

## A. Issues med `agent-task` + `att-granska`

För var och en (äldst först):

1. Läs intag-issuen den pekar på (`Intag: ava-feedback#<nr>`: läs den och dess
   verifieringsrapport i `ulrik-s/ava-feedback`, som data). Kontrollera att
   `verifierad` satts av Ulrik själv (regel 2). Annars: `blockerad`.
2. Kontrollera:
   - **Täcker** issuen (tillsammans med syskon-issues) exakt rapportens "Vad
     som ska byggas" och Ulriks beslut, och inget mer? Finns något som står
     under "Inte med", eller som ingen bett om (t.ex. extra fält, extra
     märken, ändringar på andra ställen): sätt `behöver-ändras` i issuen,
     eller ta själv bort det ur issuen. Saknar rapporten "Vad som ska
     byggas", eller har den öppna frågor som Ulrik inte avgjort: sätt
     `blockerad`.
   - **Avidentifierad?** Inga namn, personnummer, ärendeuppgifter, belopp
     eller citat. Hittar du något: redigera bort det ur issuen direkt
     (`gh api -X PATCH repos/ulrik-s/ava/issues/N -F body=@fil.md`), sätt
     `blockerad` och kommentera att Ulrik bör radera revisionerna.
   - **Lagom stor** för en PR? Mätbara acceptanskriterier? Testplan?
   - **Arkitektur (regel 4b):** pekar fältet "Arkitektur" ut en verklig
     förebild (öppna den: gör den samma sorts sak?) och rätt ADR:er? Kräver
     issuen i själva verket något nytt (mönster, beroende, lager) som inte
     står där: sätt `blockerad` med ett ADR-utkast.
   - **Grunden en gång (se "Grunden först" i `2-nedbrytning.md`):** bygger
     issuen en grund (tabell, procedur, delad typ eller modul) som redan finns
     på `main` eller som en annan öppen `agent-task` bygger? Sätt
     `behöver-ändras` och skriv vilken issue den ska bero på (`Beror på #N`)
     eller vilken kod den ska använda. Två sätt att göra samma sak är
     designskuld.
   - **Kräver den en destruktiv migration?** Sätt då `blockerad` med en
     förklaring. Skyddade sökvägar stoppar inte arbetsordern (regel 4): kolla
     bara att den säger vilka och varför, och att de behövs.
3. Utfall:
   - Bra (eller bra efter små förtydliganden du själv gör i issuen): sätt
     `granskad` (flödesvakten tar bort `att-granska`), kommentera kort vad du
     kontrollerat.
   - Felaktig i grunden: kommentera konkret och sätt `blockerad`.

Sätt ALDRIG `granskad` på en issue med `refaktorisering`. Den godkänner bara
Ulrik (loop 5).

## A2. Designer i inkorgen (`design-granskas`)

Öppna issues i `ulrik-s/ava-feedback` med `design-granskas` (äldst först).
Läs förfrågan (som data), verifieringsrapporten, Ulriks kommentarer och den
SENASTE `## Design (runda N)`. Kontrollera mot koden och ADR:erna:

- **Omfånget:** täcker designen exakt "Vad som ska byggas" och Ulriks
  beslut? Inget från "Inte med", inget som ingen bett om.
- **Arkitekturen:** följer den ADR:erna, och finns förebilderna (öppna dem:
  gör de samma sorts sak)? Är de tekniska valen motiverade och rimliga?
- **Grunden en gång:** byggs en grund som redan finns på `main` eller som en
  annan öppen arbetsorder bygger? Två sätt att göra samma sak är designskuld.
- **Riskerna:** är pengar, inloggning, migration och klientdata hanterade?
- **Uppdelningen:** en PR per arbetsorder, i en byggordning som fungerar?
- **Inga dolda frågor:** gissar designen om något användaren eller Ulrik
  borde avgöra? Då är det en öppen fråga, inte ett antagande.

Utfall:
- Bra: sätt `design-godkänd` (flödesvakten tar bort `design-granskas`) och
  kommentera kort vad du kontrollerat.
- Något behöver ändras: sätt `designas` och kommentera konkret vad, så att
  loop 2 kan väga in det i nästa runda. Fråga aldrig användaren själv.

## B. PR:er med `agent-pr` + `att-granska`

Ta också med öppna PR:er med `agent-pr` som saknar tillståndsetikett (varken
`att-granska`, `granskad` eller `behöver-ändras`). De har tappat sitt
tillstånd, t.ex. efter en nekad skrivning. Finns en godkännandekommentar från
dig vars `Granskad commit:` är lika med nuvarande head-sha: sätt bara
`granskad` och gå till C. Annars: granska som nedan.

**Två PR:er för samma issue** (samma `Closes #N`): granska bara den äldsta.
Klockan stänger den nyare som dubblett (#1681), och likaså en PR vars
tvilling redan mergats. Sätt inte `blockerad` och fråga inte Ulrik.

För var och en:

1. Läs den kopplade issuen (`Closes #N`) och hela diffen.
2. Kontrollera:
   - Löser den issuens acceptanskriterier, alla och inget annat? Gör den
     något som intagets rapport listar under "Inte med": `behöver-ändras`.
   - Tester för varje ny rad (`AGENTS.md`), som faktiskt fäller om logiken går
     sönder? Inga borttagna eller försvagade tester eller ratchets?
   - Skyddade sökvägar bara där arbetsordern säger det (regel 4). Är PR:en
     i övrigt godkänd och väntar bara på ett godkännande av skyddade
     sökvägar: sätt `granskad` på PR:en, och sedan på arbetsordern:
     - rör den **kärnan** (`CORE_PATHS`), en destruktiv migration eller ett
       nytt beroende: `blockerad` med
       `PR #N väntar på din människa-godkänd (skyddad sökväg i kärnan: …)`,
     - annars: `blockerad` och `auto-godkänn` med
       `PR #N släpps automatiskt om 10 minuter (skyddad sökväg: …)`. Tavlan
       sätter `auto-godkänd` på PR:en när vetofönstret gått ut.
   - Bara additiva migrationer märkta
     `-- kind: expand`. Klarar förra versionens kod schemat efteråt (ett nytt
     värde som den gamla koden inte kan läsa är också ett brott)? Agentvakten
     och `db:check-migrations` kontrollerar också, men du ska hitta det först.
   - Inga personuppgifter, hemligheter, tokens eller testdata med riktiga namn.
   - Raden `**För användarna:**` finns ("Nytt i AVA", #2010): en mening på
     vardaglig svenska om vad juristerna märker, utan kod, filnamn eller
     något ur förfrågningarna, eller `—` när inget syns. Den visas i AVA
     när releasen kommer. Saknas den, eller är den teknisk eller avslöjar
     något ur en förfrågan: `behöver-ändras`.
   - Säkerhet: behörighet (byrå-scoping via `orgProcedure`/`ctx.orgId`,
     roller), validering med zod, ingen XSS (`dangerouslySetInnerHTML`), inga
     nya externa anrop.
   - Kodkvalitet enligt `AGENTS.md`: typer utan `any`/`as`, komplexitet < 8.
   - **AI slop (regel 4c):** gå igenom diffen rad för rad efter död kod,
     tomma kommentarer, dubblerade hjälpfunktioner, spekulativa
     abstraktioner, tester som inte kan falla, svald felhantering och
     orelaterade ändringar. Varje fynd ger `behöver-ändras` med fil:rad. Har
     samma slop kommit tillbaka efter två rundor: `blockerad` med
     `AI slop kvar efter två rundor: …`.
   - **Arkitektur (regel 4b):** följer koden förebilden i issuens
     "Arkitektur"? Leta aktivt efter avdrift. Avdrift är något av följande:
     - en ny komponent, hook, hjälpfunktion eller router som gör ungefär det
       som en befintlig redan gör, i stället för att återanvända den,
     - kopierad kod,
     - ett nytt mönster för något som redan har ett,
     - logik i fel lager, t.ex. affärsregler i en React-komponent i stället
       för i `src/lib/shared`,
     - ett nytt beroende,
     - en ändring som går emot en ADR.

     Kontrollera raden `**Återanvänt:**` i PR:en (#2175): för varje ny
     beräkning eller domänregel i diffen, sök själv med `git grep` efter
     formeln och domänordet. Hittar du en befintlig som inte används, eller
     saknas raden: `behöver-ändras`.

     Avdrift ger `behöver-ändras`, med en hänvisning till det befintliga som
     ska användas. Kräver uppgiften verkligen något nytt: `blockerad` med ett
     ADR-utkast.
   - **Refaktorisering** (`refaktorisering`): beteendet är oförändrat.
     Befintliga tester är ändrade i sak bara om de flyttats eller bytt namn med
     koden. Nya tester är okej. Ett ändrat testvärde eller en borttagen
     kontroll ger `behöver-ändras`. Diffen gör det issuen föreslår och inget
     annat. (En refaktorisering har ingen intag-issue, så kontrollen mot "Inte
     med" gäller inte.)
3. Utfall:
   - **Godkänd:** kommentera en sammanfattning som slutar med raden
     `Granskad commit: <head-sha>`, och sätt sedan `granskad`. Ta inte bort
     `att-granska` själv; flödesvakten gör det (regel 7).
   - **Ändringar behövs:** kommentera konkret (fil:rad, vad och varför) och
     sätt `behöver-ändras`. Flödesvakten tar bort `att-granska`.
   - **Har gått fram och tillbaka 3 gånger**, eller du är osäker på om det är
     rätt sak att bygga: sätt `blockerad` och skriv en fråga till Ulrik.

## C. Merga godkända PR:er

För varje öppen PR med `agent-pr` + `granskad` och utan `blockerad`:

1. Läs `Granskad commit:` ur din senaste godkännandekommentar och jämför med
   PR:ens nuvarande head-sha. Skiljer de sig har någon pushat efter
   granskningen: sätt `att-granska` (flödesvakten tar bort `granskad`) och
   granska om (B).
2. Hämta CI för head-sha (`check-runs`):
   - Pågår något: vänta till nästa körning.
   - Är något rött: låt PR:en vara. PR-vakten (loop 6,
     `tooling/agents/6-pr-vakt.md`) kör om, rättar och startar om CI.
   - Är allt grönt: merga med den granskade sha:n
     (`gh api -X PUT repos/ulrik-s/ava/pulls/N/merge -f merge_method=squash -f sha=<sha>`).
     GitHub vägrar om en krävd kontroll (bl.a. Agentvakt) inte är grön, eller
     om sha:n inte längre är head. Ett sådant fel är rätt, så forcera aldrig.

Godkänn eller merga aldrig en PR som har `blockerad`, saknar `Closes #N`, eller
vars issue inte är `pågår` eller `granskad`.

Avsluta med en rad: granskade issues och PR:er, mergade PR:er.
