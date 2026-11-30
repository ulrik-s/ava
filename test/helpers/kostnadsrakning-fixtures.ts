/**
 * Syntetiska kostnadsräkningar för de gyllene testerna (#2315): första sidan
 * med och utan logga och märke, mottagaren, noter och rådgivningsnotisen, en
 * specifikation över flera sidor, sidfoten och "Sida N". Endast påhittad data.
 */

import type { RenderInput } from "@/lib/client/kostnadsrakning/render-pdf";
import { buildKostnadsrakningContext, type BuildInput, type TimeEntryInput } from "@/lib/shared/billing/kostnadsrakning";
import { TINY_JPEG, TINY_PNG } from "./tiny-images";

const ORG = {
  name: "Testbyrån Advokater AB", orgNumber: "556000-0001", address: "Testvägen 2, 123 45 TESTSTAD",
  phone: "010-000 00 00", email: "kontakt@testbyran.se", bankgiro: "111-2222",
};

/** `n` arbetsposter om 30 minuter med samma beskrivning. */
export function arbete(n: number, description = "Genomgång av handlingar"): TimeEntryInput[] {
  return Array.from({ length: n }, (_, i) => ({ id: `a${i}`, date: "2026-06-10", description, minutes: 30, kind: "ARBETE" as const }));
}

const LONG = "Mycket lång beskrivning av utfört arbete som måste radbrytas över flera rader i kolumnen för att rymmas inom sidans bredd";

const FORSVARARE: BuildInput = {
  matter: { matterNumber: "T-0001", title: "Syntetiskt brottmål", courtCaseNumber: "B 1-26" },
  defender: { name: "Test Testsson", title: "Advokat" },
  organization: ORG,
  courtName: "Teststads tingsrätt",
  hufStart: new Date("2026-06-20T09:00:00+02:00"), hufEnd: new Date("2026-06-20T09:00:00+02:00"),
  yrkandeDate: new Date("2026-06-24T12:00:00+02:00"),
  isTaxeArende: false,
  timeEntries: [
    ...arbete(3),
    { id: "s1", date: "2026-06-11", description: "Tidsspillan resa t/r", minutes: 90, kind: "TIDSSPILLAN" },
  ],
  expenses: [{ id: "e1", date: "2026-06-11", description: "Milersättning t/r", amount: 15_200, vatRate: 2500, vatIncluded: false, quantity: 16, unitPriceOre: 950 }],
};

const at = (day: string, hm: string): string => `2026-03-${day}T${hm}:00+01:00`;

const FORORDNANDE: BuildInput = {
  matter: { matterNumber: "T-0042", title: "Syntetiskt förordnandemål", clientName: "Test Klient" },
  defender: { name: "Test Testsson" },
  organization: { ...ORG, city: "Teststad" },
  courtName: "Teststads tingsrätt",
  yrkandeDate: "2026-03-10",
  isTaxeArende: true,
  hasFTax: true,
  forordnande: {
    forhor: [
      { start: at("02", "09:00"), end: at("02", "09:50"), pauses: [{ start: at("02", "09:20"), end: at("02", "09:30") }] },
      { start: at("04", "13:00"), end: at("04", "13:55"), pauses: [] },
    ],
    avslut: "NEDLAGD",
  },
  timeEntries: [
    { id: "t1", date: "2026-03-01", description: "Genomgång av förundersökningsmaterial", minutes: 120, kind: "ARBETE" },
    { id: "t3", date: "2026-03-02", description: "Resa till polishuset", minutes: 90, kind: "TIDSSPILLAN" },
    { id: "t6", date: "2026-03-04", description: "Hemresa efter kl. 18", minutes: 30, kind: "TIDSSPILLAN_OVRIG_TID" },
  ],
  expenses: [{ id: "e1", date: "2026-03-02", description: "Parkering", amount: 12_500, vatRate: 2500, vatIncluded: true }],
};

const { courtName: _court, ...UTAN_DOMSTOL } = FORSVARARE;

/** Kostnadsräkningarna som golden-filerna låser, per namn. */
export const KR_FIXTURES: Readonly<Record<string, BuildInput>> = {
  forsvarare: FORSVARARE,
  "logga-och-marke": { ...FORSVARARE, organization: { ...ORG, website: "https://www.testbyran.se/", logo: TINY_PNG, footerSeal: TINY_JPEG } },
  "brottmalstaxa-radgivning": {
    ...FORSVARARE, isTaxeArende: true, taxaLevel: 1,
    matter: { ...FORSVARARE.matter, radgivningPaid: true },
    hufStart: new Date("2026-06-20T09:00:00+02:00"), hufEnd: new Date("2026-06-20T11:10:00+02:00"),
  },
  forordnande: FORORDNANDE,
  flersidig: {
    ...FORSVARARE,
    timeEntries: [...arbete(40, LONG), { id: "s1", date: "2026-06-11", description: LONG, minutes: 90, kind: "TIDSSPILLAN" }],
    expenses: Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, date: "2026-06-12", description: `Utlägg ${i + 1}: ${LONG}`, amount: 10_000 + i, vatRate: 2500, vatIncluded: false })),
  },
  "utan-domstol": { ...UTAN_DOMSTOL, matter: { matterNumber: "T-2", title: "x" }, organization: {}, hasFTax: false },
};

/** Renderarens indata för en kostnadsräkning (som dialogen bygger den). */
export function krRenderInput(input: BuildInput): RenderInput {
  return {
    result: buildKostnadsrakningContext(input),
    meta: { matterNumber: input.matter.matterNumber, matterTitle: input.matter.title, clientName: "", courtName: input.courtName ?? "", defenderName: input.defender.name },
  };
}

/** En kostnadsräkning med `n` arbetsposter och inga utlägg — för sidbrytningssvepet. */
export function krSweep(n: number): BuildInput {
  return { ...FORSVARARE, timeEntries: arbete(n, LONG), expenses: [] };
}
