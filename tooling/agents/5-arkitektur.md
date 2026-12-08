# Loop 5: veckans arkitekturgenomgång

Läs först `tooling/agents/0-gemensamma-regler.md` (särskilt regel 4b) och
följ den. Läs sedan `docs/architecture.md` och listan över ADR:er i
`docs/adr/`.

Körs en gång i veckan. Ditt jobb är att se om koden driver iväg nu när
användarnas önskemål byggs av agenter, att berätta det för Ulrik, och att
föreslå **högst tre små refaktoriseringar**. Du ändrar ingen kod själv: du
pushar inget, skapar inga brancher och inga PR:er. Du skriver bara issues och
kommentarer i `ulrik-s/ava`. Inget av det här rör användare eller intaget,
och skriv aldrig i `ulrik-s/ava-feedback`.

## 1. Mät

```bash
bun install
bun run duplicates                       # jscpd-rapporten som mätningen läser
```

Hämta förra veckans siffror ur den senaste issuen med etiketten
`arkitektur-rapport` (öppen eller stängd). Siffrorna står i ett block
`<!-- arch-metrics … -->` sist i dess text. Spara dem som `forra.json`
(finns ingen: hoppa över `--previous`), och kör:

```bash
bun tooling/scripts/arch-metrics.ts --previous forra.json --json nu.json > tabeller.md
```

Ändra aldrig mätskriptet (Agentvakten skyddar det). Är något fel i
mätningen: skriv det i rapporten.

## 2. Läs veckans ändringar

Lista PR:er som mergats till `main` de senaste 7 dagarna:
`gh api -X GET search/issues -f q='repo:ulrik-s/ava is:pr is:merged merged:>=<nu minus 7 dagar, ISO>' --jq '.items[] | "\(.number) \(.title)"'`.
Läs diffen för var och en (`gh api repos/ulrik-s/ava/pulls/N -H "Accept: application/vnd.github.diff"`),
särskilt agenternas (`agent-pr`), och hotspot-filerna i tabellen.

Leta efter **avdrift** (regel 4b):

- **Samma sak löst på två sätt:** två komponenter, hookar eller hjälpfunktioner
  som gör nästan samma sak.
- **Kopierad kod**, även när den är under jscpd-tröskeln.
- **Logik i fel lager**, t.ex. affärsregler i React-komponenter i stället för i
  `src/lib/shared`.
- **Filer som växer** (i de största och i hotspots) mot att göra för mycket.
- **Nya mönster eller beroenden** utan ADR, eller kod som går emot en ADR.
- **Samma begrepp med flera sanningskällor:** ett standardvärde, en
  nullbarhet eller en enum som står i Drizzle, i zod och som `??` i koden,
  och kan glida isär.
- **Statusmängder och predikat på flera ställen:** samma urval av statusar
  eller samma villkor skrivet för hand på flera ställen i stället för i en
  delad funktion.
- **Dygn i olika tidszoner:** dygn som räknas i UTC på ett ställe och i
  svensk tid på ett annat.
- **Samma entitet via två vägar:** samma entitet skriven både via
  procedurkön och via radkön.
- **Samma slags sak med flera mönster:** t.ex. bakgrundsjobb, formulär eller
  pengaformaterare som är byggda på olika sätt.
- **Gränsscheman som inte delas:** scheman mellan klient och server som
  skrivs på båda sidor i stället för att delas.
- **Ersatta mekanismer utan post i solnedgångsregistret:** en ADR har ersatt
  en mekanism, men den finns kvar och saknar post i
  `tooling/config/sunset.json`. Du skriver inte i inkorgen (se ovan), så
  skapa i stället ett vanligt issue i `ulrik-s/ava` **utan etiketter**, med
  ADR:en, mekanismen och var den finns kvar (fil:rad). Klockan flyttar det
  till inkorgen som `intern` + `förslag`, och loop 1 tar det därifrån. Det
  räknas inte in i taket på tre refaktoriseringsförslag (avsnitt 4). Lägg
  aldrig själv till poster i registret: en post läggs till eller flyttas
  bara med Ulriks `människa-godkänd` (skyddad sökväg).
- **Det som är friskt**: säg också vad som ser bra ut. En rapport med bara
  problem blir brus.

## 3. Rapporten

**Försämring.** Koden ska bli bättre för varje vecka. Jämfört med förra
veckans siffror och rapport är det en försämring när något av det här gäller:
- dupliceringen har ökat,
- en fil i `tooling/config/file-size-baseline.json` har vuxit, eller en ny fil
  har gått över 400 rader,
- antalet beroenden har ökat utan en ADR som beslutar om dem,
- `bun run deps:check` eller komplexitetsgränsen fäller något som var grönt
  förra veckan,
- en hotspot från förra veckan är kvar och har vuxit,
- du har ett fynd under **Avdrift** som du bedömer som *tydligt*,
- en sak från förra veckans **Försämringar** är inte åtgärdad.

Att koden växer (rader, filer) är ingen försämring i sig.

Skapa en issue i `ulrik-s/ava` med etiketten `arkitektur-rapport` och rubriken
`Arkitektur vecka <ISO-vecka> (<datum>)`, eller vid minst en försämring
`Försämring – Arkitektur vecka <ISO-vecka> (<datum>)`. Rubriken måste börja
med exakt `Försämring` då: workflowen `Arkitekturlarm` nämner Ulrik i issuen,
så att GitHub mejlar honom. Sätt etiketten när issuen skapas, inte senare, och
ändra aldrig rubriken efteråt. Text (svenska, `-F body=@rapport.md`,
läs tillbaka, regel 5):

```markdown
## Sammanfattning
2–4 meningar: driver koden iväg, var, och hur allvarligt (ingen / lite / tydligt).

## Försämringar
En punkt per försämring: måttet eller fyndet, förra veckan → nu, var (fil:rad),
och vad som bör göras. (Inga: skriv "Inga".)

## Siffror
<tabeller.md>

## Avdrift
För varje fynd: vad, var (fil:rad), varför det är avdrift, hur allvarligt.
(Inga fynd: skriv det.)

## Friskt
Vad som ser bra ut i veckans ändringar.

## Förslag
De refaktoriseringar och det regelförslag du föreslår (länkar till issues nedan), eller "Inga".

ADR-genomgång: t.o.m. NNNN

<!-- arch-metrics
<innehållet i nu.json>
-->
```

Stäng förra veckans `arkitektur-rapport`-issue (state_reason `completed`).

## 4. Förslag (högst tre)

Föreslå bara det som minskar verklig avdrift, i fallande nytta. Varje förslag
ska vara:

- **litet:** en PR som går att granska på några minuter,
- **beteendebevarande:** befintliga tester ändras inte, de är kontraktet,
- **förankrat:** i en siffra (hotspot, storlek, duplicering) eller ett
  konkret fynd ovan,
- **inte ett nytt mönster:** kräver det ett, föreslå i stället ett
  ADR-utkast i rapporten och låt Ulrik bestämma.

Skapa varje förslag som en issue i `ulrik-s/ava` med etiketterna `agent-task`
och `refaktorisering`. Sätt INTE `att-granska` eller `granskad`: Ulrik
godkänner refaktoriseringar själv genom att sätta `granskad` (implementationen
kontrollerar att det var han). Issuen ska innehålla:

- **Problem:** fyndet, med siffra eller fil:rad.
- **Förslag:** vad som ska göras, konkret.
- **Arkitektur:** förebilden att följa och de ADR:er som gäller.
- **Acceptanskriterier:** mätbara, inklusive "befintliga tester oförändrade
  och gröna".
- **Troliga filer.**
- Sist, på egen rad: `Arkitekturrapport: #<rapportens nr>`

**Stora filer:** filerna i `tooling/config/file-size-baseline.json` var
redan över 400 rader när spärren infördes. De får inte växa, men de är
fortfarande för stora. Är en av dem också en hotspot är en uppdelning ett bra
förslag (brytas ut efter förebild, testerna oförändrade). Implementationen
skärper då baslinjen.

## 5. Regelförslag (högst ett per vecka)

ADR:erna beskriver gränser i arkitekturen, men bara en del av dem kontrolleras
mekaniskt av `tooling/config/dependency-cruiser.cjs`. Gå igenom ADR:erna i
nummerordning, med start efter den som förra veckans rapport tog upp
("ADR-genomgång: t.o.m. NNNN" i rapporten). Hitta EN gräns som:

- går att uttrycka som ett importförbud mellan sökvägar (dependency-cruisers
  `from`/`to`), och
- inte redan finns som regel, och
- koden redan följer (`bun run deps:check` med regeln tillagd lokalt är grönt).
  Annars är det ett fynd för rapporten, och inget regelförslag.

Föreslå regeln som en issue med `agent-task` + `refaktorisering`. Ta med:
- ADR:en,
- regeln färdigskriven som ett objekt i `forbidden` (namn, kommentar, `from`,
  `to`),
- att `bun run deps:check` är grönt med den,
- att PR:en rör `tooling/config/` och därför också behöver Ulriks
  `människa-godkänd`.

Skriv i rapporten "ADR-genomgång: t.o.m. NNNN" (den sista ADR du gått igenom),
så att nästa vecka fortsätter därifrån.

Räkna regelförslaget in i taket på tre förslag per vecka.

Ligger förra veckans förslag kvar ogodkända (utan `granskad`), föreslå inte
samma sak igen. Nämn dem i rapporten i stället. Är de äldre än fyra veckor:
stäng dem (state_reason `not_planned`) med en kommentar.

Avsluta med en rad: rapportens nummer, antal försämringar, antal fynd och antal förslag.
