<!-- GENERERAD av `bun run flow:gen` ur tooling/agents/flow.yaml — redigera inte för hand. -->
# Agentkedjans flöde

Varje sak har exakt ett tillstånd (en etikett). Flödesvakten
(`.github/workflows/agent-flow.yml`) stoppar otillåtna övergångar, tar bort det
gamla tillståndet och sköter timeouterna. Flaggor läggs ovanpå tillståndet.
CI som hänger mer än 60 minuter avbryts. Står en sak längre än 2h
i ett tillstånd med en agent startas agenten igen (knuffen, högst rutinens `parallel` starter per körning), utom i tillstånd som väntar på en annan sak (`waits`) och med `blockerad` eller `väntar-på-användaren` eller `auto-godkänn`.
Klockan stänger också dubblett-PR:er: två körningar som byggt samma issue (den mergade eller äldsta behålls).

## intake (`ulrik-s/ava-feedback`, issues)

En förfrågan från knappen i AVA.

```mermaid
stateDiagram-v2
  direction LR
  state "(ingen etikett)<br/>L1" as mottagen
  state "undersökt" as undersokt
  state "verifierad<br/>L2" as verifierad
  state "designas<br/>L2" as designas
  state "design-granskas<br/>L3" as design-granskas
  state "design-godkänd<br/>L2" as design-godkand
  state "nedbruten<br/>L2" as nedbruten
  state "levererad" as levererad
  state "finns-redan" as finns-redan
  state "dubblett<br/>L2" as dubblett
  state "uppdelad" as uppdelad
  [*] --> mottagen
  mottagen --> undersokt
  mottagen --> dubblett
  mottagen --> finns-redan
  mottagen --> uppdelad
  undersokt --> verifierad : Ulrik
  undersokt --> dubblett
  undersokt --> finns-redan
  verifierad --> nedbruten
  verifierad --> designas
  designas --> design-granskas
  design-granskas --> design-godkand
  design-granskas --> designas
  design-godkand --> nedbruten
  nedbruten --> levererad
  levererad --> [*]
  finns-redan --> [*]
  dubblett --> levererad
  uppdelad --> [*]
```

| Tillstånd | Etikett | Agent | Får gå till | Timeout |
|---|---|---|---|---|
| mottagen | — | L1 | undersokt, dubblett, finns-redan, uppdelad | — |
| undersokt | `undersökt` | — | verifierad (Ulrik), dubblett, finns-redan | — |
| verifierad | `verifierad` | L2 | nedbruten, designas | — |
| designas | `designas` | L2 | design-granskas | — |
| design-granskas | `design-granskas` | L3 | design-godkand, designas | — |
| design-godkand | `design-godkänd` | L2 | nedbruten | — |
| nedbruten | `nedbruten` | L2 | levererad | — |
| levererad | `levererad` | — | — | — |
| finns-redan | `finns-redan` | — | — | — |
| dubblett | `dubblett` | L2 | levererad | — |
| uppdelad | `uppdelad` | — | — | — |

| Flagga | Får sättas av | Timeout | Betyder |
|---|---|---|---|
| `user-request` | alla | — | Från knappen i AVA — användarens egen text |
| `bugg` | alla | — | Användaren rapporterar ett fel |
| `förslag` | alla | — | Användaren föreslår en förbättring |
| `ej-bekräftad` | alla | — | Verifieringsagenten kunde inte bekräfta buggen/behovet |
| `väntar-på-användaren` | alla | 7 d → tas bort | En fråga till användaren (i AVA) väntar på svar |
| `blockerad` | alla | — | Agenten behöver ett beslut av Ulrik |
| `agentstatus` | alla | — | Statussidan för agentkedjan (uppdateras av flödesvakten) |
| `prio-hög` | alla | — | Kan ge fel belopp, förlorad data, en säkerhetsrisk eller stoppa en användare |
| `prio-medel` | alla | — | Märks för användarna eller bromsar arbetet, men det finns en väg runt |
| `prio-låg` | alla | — | Internt städ, verktyg och utvecklartakt |
| `rek-godkänn` | alla | — | Loop 1 rekommenderar att den byggs |
| `rek-avböj` | alla | — | Loop 1 rekommenderar att den inte byggs |
| `rek-fråga` | alla | — | Loop 1 — Ulrik behöver avgöra något först |
| `auto-godkänn` | alla | — | Godkänns efter 10 minuter utan veto — allt utom ändrad arkitektur, eller en agents förslag |
| `intern` | Ulrik | — | Internt arbete (Ulrik eller en agent) — ingen användare att fråga |

## code-issue (`ulrik-s/ava`, issues)

En implementations-issue (eller ett refaktoriseringsförslag) i ava.

```mermaid
stateDiagram-v2
  direction LR
  state "(ingen etikett)" as ny
  state "att-granska<br/>L3" as att-granska
  state "behöver-ändras<br/>L3" as behover-andras
  state "granskad<br/>L4" as granskad
  state "pågår<br/>L4" as pagar
  [*] --> ny
  ny --> att-granska
  ny --> granskad : Ulrik
  att-granska --> granskad : Ulrik om refaktorisering
  att-granska --> behover-andras
  behover-andras --> att-granska
  granskad --> pagar
  granskad --> att-granska
  pagar --> granskad
  pagar --> att-granska
  pagar --> granskad : timeout 4 h
```

| Tillstånd | Etikett | Agent | Får gå till | Timeout |
|---|---|---|---|---|
| ny | — | — | att-granska, granskad (Ulrik) | — |
| att-granska | `att-granska` | L3 | granskad, behover-andras | — |
| behover-andras | `behöver-ändras` | L3 | att-granska | — |
| granskad | `granskad` | L4 | pagar, att-granska | — |
| pagar | `pågår` | L4 | granskad, att-granska | 4 h → granskad |

| Flagga | Får sättas av | Timeout | Betyder |
|---|---|---|---|
| `agent-task` | alla | — | Implementations-issue skapad av nedbrytningsloopen |
| `refaktorisering` | alla | — | Förslag från arkitekturgenomgången — byggs först när Ulrik satt granskad |
| `arkitektur-rapport` | alla | — | Veckans arkitekturgenomgång (loop 5) |
| `blockerad` | alla | — | Agenten behöver ett beslut av Ulrik |
| `människa-godkänd` | Ulrik | — | Ulrik tillåter att agent-PR:en rör skyddade sökvägar/migrationer |
| `auto-godkänn` | alla | — | Släpps efter 10 minuter utan veto — skyddade sökvägar utanför kärnan |
| `auto-godkänd` | Ulrik | — | Godkänd automatiskt — agent-PR:en får röra skyddade sökvägar utanför kärnan |
| `prio-hög` | Ulrik | — | Effektiv prioritet hög (egen eller ärvd från det som väntar på den) |
| `prio-medel` | Ulrik | — | Effektiv prioritet medel (egen eller ärvd från det som väntar på den) |
| `prio-låg` | Ulrik | — | Effektiv prioritet låg (egen eller ärvd från det som väntar på den) |

## code-pr (`ulrik-s/ava`, pulls)

En PR i ava — agentens egen, Dependabots eller Ulriks.

```mermaid
stateDiagram-v2
  direction LR
  state "(ingen etikett)<br/>L6" as ny
  state "att-granska<br/>L3" as att-granska
  state "behöver-ändras<br/>L4" as behover-andras
  state "granskad<br/>L3" as granskad
  [*] --> ny
  ny --> att-granska
  ny --> granskad
  ny --> behover-andras
  att-granska --> granskad
  att-granska --> behover-andras
  behover-andras --> att-granska
  behover-andras --> granskad
  granskad --> att-granska
  granskad --> behover-andras
```

| Tillstånd | Etikett | Agent | Får gå till | Timeout |
|---|---|---|---|---|
| ny | — | L6 | att-granska, granskad, behover-andras | — |
| att-granska | `att-granska` | L3 | granskad, behover-andras | — |
| behover-andras | `behöver-ändras` | L4 | att-granska, granskad | — |
| granskad | `granskad` | L3 | att-granska, behover-andras | — |

| Flagga | Får sättas av | Timeout | Betyder |
|---|---|---|---|
| `agent-pr` | alla | — | PR skapad av implementationsloopen |
| `människa-godkänd` | Ulrik | — | Ulrik tillåter att agent-PR:en rör skyddade sökvägar/migrationer |
| `auto-godkänd` | Ulrik | — | Godkänd automatiskt — agent-PR:en får röra skyddade sökvägar utanför kärnan |
| `blockerad` | alla | — | Agenten behöver ett beslut av Ulrik |

## Förhandsgodkända skrivningar

Agenterna skriver till GitHub med EXAKT de här formerna (N = numret, en etikett per kommando, inga
`--jq` eller `$(…)`). De är förhandsgodkända i `.claude/settings.json`, som ett test håller lika med
den här listan. `verifierad` och `människa-godkänd` sätter bara Ulrik.

```bash
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/agentstatus
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/auto-godk%C3%A4nn
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/blockerad
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/bugg
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/design-godk%C3%A4nd
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/design-granskas
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/designas
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/dubblett
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/ej-bekr%C3%A4ftad
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/f%C3%B6rslag
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/finns-redan
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/levererad
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/nedbruten
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/prio-h%C3%B6g
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/prio-l%C3%A5g
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/prio-medel
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/rek-avb%C3%B6j
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/rek-fr%C3%A5ga
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/rek-godk%C3%A4nn
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/unders%C3%B6kt
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/uppdelad
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/user-request
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/v%C3%A4ntar-p%C3%A5-anv%C3%A4ndaren
gh api -X DELETE repos/ulrik-s/ava-feedback/issues/N/labels/verifierad
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/agent-pr
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/agent-task
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/arkitektur-rapport
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/att-granska
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/auto-godk%C3%A4nn
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/beh%C3%B6ver-%C3%A4ndras
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/blockerad
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/granskad
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/p%C3%A5g%C3%A5r
gh api -X DELETE repos/ulrik-s/ava/issues/N/labels/refaktorisering
gh api -X POST repos/ulrik-s/ava-feedback/actions/workflows/flodesvakt.yml/dispatches -f ref=main
gh api -X POST repos/ulrik-s/ava/actions/workflows/agent-flow.yml/dispatches -f ref=main
gh api -X PUT repos/ulrik-s/ava/pulls/N/merge -f merge_method=squash -f sha=*
gh api repos/ulrik-s/ava-feedback/issues -F title=@* -F body=@* -f 'labels[]=user-request' -f 'labels[]=bugg'
gh api repos/ulrik-s/ava-feedback/issues -F title=@* -F body=@* -f 'labels[]=user-request' -f 'labels[]=förslag'
gh api repos/ulrik-s/ava-feedback/issues/N/comments -F body=@*
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=agentstatus'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=auto-godkänn'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=blockerad'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=bugg'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=design-godkänd'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=design-granskas'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=designas'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=dubblett'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=ej-bekräftad'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=finns-redan'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=förslag'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=levererad'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=nedbruten'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=prio-hög'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=prio-låg'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=prio-medel'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=rek-avböj'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=rek-fråga'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=rek-godkänn'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=release:v*'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=undersökt'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=uppdelad'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=user-request'
gh api repos/ulrik-s/ava-feedback/issues/N/labels -f 'labels[]=väntar-på-användaren'
gh api repos/ulrik-s/ava-feedback/issues/N/sub_issues -F sub_issue_id=*
gh api repos/ulrik-s/ava-feedback/labels -f name=release:v* -f color=0e8a16
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=agent-pr'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=agent-task'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=arkitektur-rapport'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=att-granska'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=auto-godkänn'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=behöver-ändras'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=blockerad'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=granskad'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=pågår'
gh api repos/ulrik-s/ava/issues/N/labels -f 'labels[]=refaktorisering'
```

## Rutiner

| Id | Rutin | Prompt | Startas av (utöver schemat) | Samtidigt |
|---|---|---|---|---|
| L1 | AVA - 1 - Verification - User Feedback | `tooling/agents/1-verifiering.md` | `GitHub: ava-feedback issues.opened`<br>`flödesvakten: användarens svar i AVA` | 1 |
| L2 | AVA - 2 - Breakdown - User Feedback | `tooling/agents/2-nedbrytning.md` | `intake.verifierad`<br>`intake.designas`<br>`intake.design-godkand`<br>`intake.dubblett`<br>`GitHub: ava release.published` | 1 |
| L3 | AVA - 3 - Review - User Feedback | `tooling/agents/3-granskning.md` | `intake.design-granskas`<br>`code-issue.att-granska`<br>`code-issue.behover-andras`<br>`code-pr.att-granska`<br>`code-pr.granskad` | 1 |
| L4 | AVA - 4 - Implementation - User Feedback | `tooling/agents/4-implementation.md` | `code-issue.granskad`<br>`code-pr.behover-andras` | 1 |
| L5 | AVA - 5 - Architecture - Weekly | `tooling/agents/5-arkitektur.md` | — | 1 |
| L6 | AVA - 6 - PR-vakt | `tooling/agents/6-pr-vakt.md` | — | 1 |
