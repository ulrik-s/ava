/**
 * Tester för `buildKostnadsrakningContext`.
 */

import { describe, it, expect } from "vitest-compat";
import { buildKostnadsrakningContext, diffMinutes } from "@/lib/shared/billing/kostnadsrakning";
import { asId } from "@/lib/shared/schemas/ids";

const baseInput = {
  matter: { matterNumber: "2026-0016", title: "Brottmål — rattfylleri", clientName: "Falk" },
  defender: { name: "Anna Advokat", email: "anna@firma.local" },
  organization: { name: "Firma AB", orgNumber: "556999-9999", address: "Storgatan 1" },
  courtName: "Stockholms tingsrätt",
  hufStart: new Date("2026-05-25T09:00:00"),
  hufEnd: new Date("2026-05-25T10:35:00"), // 95 min
  taxaLevel: 1 as const,
  isTaxeArende: true,
  hasFTax: true,
  expenses: [],
};

describe("diffMinutes", () => {
  it("räknar minuter mellan start och slut", () => {
    expect(diffMinutes(new Date("2026-05-25T09:00:00"), new Date("2026-05-25T10:35:00"))).toBe(95);
  });
  it("negativ tid → 0", () => {
    expect(diffMinutes(new Date("2026-05-25T10:00:00"), new Date("2026-05-25T09:00:00"))).toBe(0);
  });
  it("samma tid → 0", () => {
    const d = new Date();
    expect(diffMinutes(d, d)).toBe(0);
  });
});

describe("buildKostnadsrakningContext — utan utlägg, 95 min nivå 1", () => {
  const r = buildKostnadsrakningContext(baseInput);

  it("räknar HUF = 95 min", () => {
    expect(r.huvudforhandlingMinutes).toBe(95);
  });

  it("hamnar i intervallet '1 tim 30 min - 1 tim 44 min'", () => {
    expect(r.taxa.kind).toBe("taxa-applies");
    expect(r.taxa.intervalLabel).toBe("1 tim 30 min - 1 tim 44 min");
  });

  it("ersättning = 5 635 kr exkl moms = 563 500 öre", () => {
    expect(r.arvodeExclVat).toBe(563500);
  });

  it("+25 % moms avrundad till hela kronor (#1218): 1 408,75 → 1 409 kr, 7 044 kr inkl", () => {
    expect(r.arvodeMoms).toBe(140900);
    expect(r.arvodeInclVat).toBe(704400);
  });

  it("inga utlägg → 0", () => {
    expect(r.expenseLines).toEqual([]);
    expect(r.expenseSummary).toEqual({ exclVat: 0, vat: 0, inclVat: 0 });
  });

  it("totalInclVat = arvodeInclVat när inga utlägg finns", () => {
    expect(r.totalInclVat).toBe(r.arvodeInclVat);
  });
});

describe("buildKostnadsrakningContext — med utlägg", () => {
  const r = buildKostnadsrakningContext({
    ...baseInput,
    expenses: [
      // Domstolsavgift 125 kr momsfritt
      { id: "e1", date: "2026-05-20", description: "Domstolsavgift", amount: 12500, vatRate: 0, vatIncluded: true, billable: true },
      // Tåg 450 kr inkl 6 %
      { id: "e2", date: "2026-05-22", description: "Tåg", amount: 45000, vatRate: 600, vatIncluded: true, billable: true },
      // Icke-debiterbar — ska EJ ingå
      { id: "e3", date: "2026-05-23", description: "Privat kaffe", amount: 5000, vatRate: 1200, vatIncluded: true, billable: false },
    ],
  });

  it("filtrerar bort icke-debiterbara utlägg", () => {
    expect(r.expenseLines.map((l) => l.id).sort()).toEqual(["e1", "e2"]);
  });

  it("delar upp varje utlägg: byråns moms räknas av, 25 % debiteras (#975), varje rad i hela kronor (#1438)", () => {
    const e1 = r.expenseLines.find((l) => l.id === "e1")!;
    // 125 kr × 25 % = 31,25 → 31 kr.
    expect(e1).toMatchObject({ exclVat: 12500, vat: 3100, inclVat: 15600, vatRate: 2500 });
    const e2 = r.expenseLines.find((l) => l.id === "e2")!;
    // 450 kr inkl 6 % = 424,53 kr netto → 425 kr; moms 106,25 → 106 kr.
    expect(e2).toMatchObject({ exclVat: 42500, vat: 10600, inclVat: 53100 });
  });

  it("expenseSummary: utläggsraden avrundad till hela kronor (#1218)", () => {
    // Totalt: exkl 5 635 + 550 = 6 185 kr, moms 1 546,25 → 1 546 kr. Arvodets moms
    // 1 409 kr; utläggen bär resten (137 kr) så delsummorna går ihop med yrkandet.
    expect(r.expenseSummary).toEqual({ exclVat: 55000, vat: 13700, inclVat: 68700 });
    expect(r.totalInclVat).toBe(618500 + 154600);
  });

  it("äkta utlägg vidarefaktureras utan moms", () => {
    const p = buildKostnadsrakningContext({
      ...baseInput,
      expenses: [{ id: "p", date: "2026-05-20", description: "Ansökningsavgift", amount: 90000, vatRate: 0, vatIncluded: false, passThrough: true }],
    });
    expect(p.expenseLines[0]).toMatchObject({ exclVat: 90000, vat: 0, vatRate: 0, passThrough: true });
    // Moms bara på arvodet: 563 500 × 25 % = 140 875 → 140 900.
    expect(p.totalInclVat).toBe(563500 + 90000 + 140900);
    expect(p.document.totals.vatLabel).toBe("Moms");
  });

  it("totalInclVat = arvodeInclVat + expenseSummary.inclVat", () => {
    expect(r.totalInclVat).toBe(r.arvodeInclVat + r.expenseSummary.inclVat);
  });
});

describe("buildKostnadsrakningContext — HUF överstiger taxa-tak", () => {
  const r = buildKostnadsrakningContext({
    ...baseInput,
    hufEnd: new Date("2026-05-25T13:00:00"), // 4 tim = 240 min, > 225
  });

  it("taxa.kind = exceeds-max", () => {
    expect(r.taxa.kind).toBe("exceeds-max");
  });

  it("arvode = 0 (UI:n får visa varning + räkna manuellt)", () => {
    expect(r.arvodeExclVat).toBe(0);
  });
});

describe("templateContext — formaterad data för Handlebars", () => {
  const r = buildKostnadsrakningContext({
    ...baseInput,
    expenses: [{ id: "x", date: "2026-05-20", description: "Tåg", amount: 45000, vatRate: 600, vatIncluded: true, billable: true }],
  });

  it("har alla nyckelfält för mallen", () => {
    const c = r.templateContext;
    expect(c.matterNumber).toBe("2026-0016");
    expect(c.defenderName).toBe("Anna Advokat");
    expect(c.courtName).toBe("Stockholms tingsrätt");
    expect(c.huvudforhandlingFormatted).toBe("1,58 h");
    expect(c.taxaApplies).toBe(true);
    expect(c.arvodeInclFormatted).toContain("kr");
    expect(c.totalInclFormatted).toContain("kr");
  });

  it("expenseLines har formaterade belopp + vatRateLabel", () => {
    const lines = (r.templateContext.expenseLines as Array<Record<string, unknown>>);
    expect(lines[0]!.vatRateLabel).toBe("25 %");
    expect(lines[0]!.inclVatFormatted).toMatch(/531,00\s+kr/);
  });
});

describe("buildKostnadsrakningContext — icke-taxa-ärende (timkostnadsnorm)", () => {
  // isTaxeArende=false → arvode = timkostnadsnorm × (billable tid + HUF),
  // INTE brottmålstaxan. Täcker timkostnadsnormResult + resolveTaxa-grenen.
  const r = buildKostnadsrakningContext({
    ...baseInput,
    isTaxeArende: false,
    timeEntries: [
      { id: "t1", date: "2026-05-20", description: "Genomgång förundersökning", minutes: 120, billable: true },
      { id: "t2", date: "2026-05-22", description: "Klientmöte", minutes: 30, billable: true },
      { id: "t3", date: "2026-05-23", description: "Intern admin", minutes: 45, billable: false },
    ],
  });

  it("billable tid summeras (exkl HUF), icke-debiterbar filtreras bort", () => {
    expect(r.billableArbetsMinutes).toBe(150); // 120 + 30, ej 45
    expect(r.timeLines.map((t) => t.id).sort()).toEqual(["t1", "t2"]);
  });

  it("totalArbetsMinutes = billable tid + HUF", () => {
    expect(r.totalArbetsMinutes).toBe(150 + 95); // 245
  });

  it("arvode = timkostnadsnorm (1 626 kr/h) × 245 min, ej brottmålstaxan", () => {
    expect(r.taxa.kind).toBe("taxa-applies");
    expect(r.taxa.intervalLabel).toBe("Timkostnadsnorm");
    // 245 min × 1 626 kr/h = 6 639,50 → 6 640 kr (hela kronor per rad, #1218).
    expect(r.arvodeExclVat).toBe(664000);
    expect(r.arvodeMoms).toBe(166000);
    expect(r.arvodeInclVat).toBe(830000);
  });

  it("noten beskriver timkostnadsnorm-beräkningen (á-pris per rad, #891)", () => {
    expect(r.taxa.notes.join(" ")).toMatch(/Icke-taxa/i);
    expect(r.taxa.notes.join(" ")).toMatch(/timkostnadsnorm/i);
    // Á-pris ligger per rad (arbete/tidsspillan olika taxor) — inte en enda kr/h i noten.
    expect((r.templateContext.timeLines as Array<{ rateOrePerH: number }>).every((l) => l.rateOrePerH === 162_600)).toBe(true);
  });

  it("icke-taxa utan F-skatt → lägre timkostnadsnorm (1 237 kr\/h)", () => {
    const noFtax = buildKostnadsrakningContext({
      ...baseInput,
      isTaxeArende: false,
      hasFTax: false,
      timeEntries: [{ id: "t1", date: "2026-05-20", description: "Arbete", minutes: 60, billable: true }],
    });
    // 60 + 95 = 155 min × 1237 kr/h — per-rad-normen (arbete) är no-FTax-normen (#891).
    expect(noFtax.arvodeExclVat).toBe(Math.round((155 * 123700) / 6000) * 100);
    expect((noFtax.templateContext.timeLines as Array<{ rateOrePerH: number }>)[0]!.rateOrePerH).toBe(123_700);
  });
});

describe("buildKostnadsrakningContext — timeLines i taxa-ärende", () => {
  // I taxa-ärenden visas tidsposterna som information men påverkar inte arvodet.
  const r = buildKostnadsrakningContext({
    ...baseInput,
    timeEntries: [{ id: "t1", date: "2026-05-20", description: "Förberedelse", minutes: 90, billable: true }],
  });

  it("timeLines visas och formateras i templateContext", () => {
    const lines = r.templateContext.timeLines as Array<Record<string, unknown>>;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.minutesFormatted).toBe("1,5 h");
    expect(r.templateContext.billableArbetsFormatted).toBe("1,5 h");
  });

  it("arvodet styrs fortfarande av taxan (oförändrat mot utan tidsposter)", () => {
    expect(r.arvodeExclVat).toBe(563500); // samma som 95 min nivå 1
  });
});

describe("vatRateLabel — debiterad sats via templateContext (#975)", () => {
  const r = buildKostnadsrakningContext({
    ...baseInput,
    expenses: [
      { id: "v0", date: "2026-05-20", description: "Äkta utlägg", amount: 10000, vatRate: 0, vatIncluded: true, billable: true, passThrough: true },
      { id: "v12", date: "2026-05-20", description: "Mat 12 %", amount: 10000, vatRate: 1200, vatIncluded: true, billable: true },
      { id: "v25", date: "2026-05-20", description: "Standard (default 25 %)", amount: 10000, vatIncluded: true, billable: true },
    ],
  });

  it("äkta utlägg 0 %, övriga debiteras 25 % oavsett byråns egen sats", () => {
    const byId = new Map(
      (r.templateContext.expenseLines as Array<Record<string, unknown>>).map((l) => [l.id, l.vatRateLabel]),
    );
    expect(byId.get("v0")).toBe("0 %");
    expect(byId.get("v12")).toBe("25 %");
    expect(byId.get("v25")).toBe("25 %"); // vatRate utelämnad → default 2500
  });
});

describe("buildKostnadsrakningContext — rådgivningstimme (#383)", () => {
  it("radgivningPaid=true → textrad i templateContext (utan belopp)", () => {
    const r = buildKostnadsrakningContext({
      ...baseInput,
      matter: { ...baseInput.matter, radgivningPaid: true },
    });
    const notice = r.templateContext.radgivningNotice as string | null;
    expect(notice).toMatch(/rådgivningstimme/i);
    expect(notice).toMatch(/ingår ej/i);
    expect(notice).not.toMatch(/kr|öre|\bSEK\b/i); // inget belopp domstolen ska betala
  });

  it("default (ej satt) → ingen textrad", () => {
    const r = buildKostnadsrakningContext(baseInput);
    expect(r.templateContext.radgivningNotice).toBeNull();
  });

  it("rådgivningstimmen påverkar inte arvode/totaler (dubbelräknas ej mot domstolen)", () => {
    const withR = buildKostnadsrakningContext({ ...baseInput, matter: { ...baseInput.matter, radgivningPaid: true } });
    const without = buildKostnadsrakningContext(baseInput);
    expect(withR.templateContext.arvodeInclVat).toBe(without.templateContext.arvodeInclVat);
    expect(withR.templateContext.totalInclVat).toBe(without.templateContext.totalInclVat);
  });

  it("icke-taxa (rättshjälp) + radgivningPaid → registrerad tid dras INTE av (#1205)", () => {
    const input = {
      ...baseInput,
      isTaxeArende: false,
      hufStart: new Date("2026-05-25T09:00:00"), hufEnd: new Date("2026-05-25T09:00:00"), // ingen HUF
      timeEntries: [{ id: "t1", date: "2026-05-20", description: "Möte", minutes: 120, billable: true }],
    };
    const without = buildKostnadsrakningContext(input);
    const withR = buildKostnadsrakningContext({ ...input, matter: { ...input.matter, radgivningPaid: true } });
    // 120 min × timkostnadsnorm (F-skatt 1 626 kr/h) = 325 200 — med eller utan
    // rådgivning. Rådgivningstimmen är en egen, låst post; den äter inte annan tid.
    expect(without.arvodeExclVat).toBe(325_200);
    expect(withR.arvodeExclVat).toBe(325_200);
    expect(withR.templateContext.isTimkostnadsnorm).toBe(true);
    expect(withR.billableArbetsMinutes).toBe(120);
  });

  it("regression #1205: 6,5 h arbete + 42 min tidsspillan utan rådgivningspost → exakt det registrerade + notisen", () => {
    const r = buildKostnadsrakningContext({
      ...baseInput,
      matter: { ...baseInput.matter, radgivningPaid: true },
      isTaxeArende: false,
      hufStart: new Date("2026-05-25T09:00:00"), hufEnd: new Date("2026-05-25T09:00:00"),
      yrkandeDate: "2026-05-25",
      timeEntries: [
        { id: "a1", date: "2026-05-10", description: "Klientmöte", minutes: 150, billable: true, kind: "ARBETE" },
        { id: "ts", date: "2026-05-12", description: "Resa till tingsrätten", minutes: 42, billable: true, kind: "TIDSSPILLAN" },
        { id: "a2", date: "2026-05-20", description: "Inlaga", minutes: 240, billable: true, kind: "ARBETE" },
      ],
    });
    const arbete = r.timeLines.filter((l) => !l.isTidsspillan).reduce((s, l) => s + l.minutes, 0);
    const tidsspillan = r.timeLines.filter((l) => l.isTidsspillan).reduce((s, l) => s + l.minutes, 0);
    expect(arbete).toBe(390); // 6,5 h
    expect(tidsspillan).toBe(42);
    expect(r.billableArbetsMinutes).toBe(432);
    expect(r.templateContext.radgivningNotice).toBe(
      "Rådgivningstimme (1 tim) har redan fakturerats klienten separat enligt rättshjälpstaxan och ingår ej i denna kostnadsräkning.",
    );
  });

  it("låsta (redan fakturerade) poster ingår aldrig — t.ex. rådgivningstimmens låsta post (#1205)", () => {
    const r = buildKostnadsrakningContext({
      ...baseInput,
      matter: { ...baseInput.matter, radgivningPaid: true },
      isTaxeArende: false,
      hufStart: new Date("2026-05-25T09:00:00"), hufEnd: new Date("2026-05-25T09:00:00"),
      timeEntries: [
        { id: "radg", date: "2026-05-10", description: "Rådgivning", minutes: 60, billable: true, frozenAt: "2026-05-10" },
        { id: "arb", date: "2026-05-20", description: "Inlaga", minutes: 90, billable: true },
      ],
    });
    expect(r.timeLines.map((l) => l.description)).toEqual(["Inlaga"]);
    expect(r.billableArbetsMinutes).toBe(90);
  });

  it("poster som kostnadsräkningens EGEN körning frös är dess underlag; andra körningars utelämnas (#1205)", () => {
    const own = asId<"BillingRunId">("run-own");
    const other = asId<"BillingRunId">("run-other");
    const r = buildKostnadsrakningContext({
      ...baseInput,
      isTaxeArende: false,
      hufStart: new Date("2026-05-25T09:00:00"), hufEnd: new Date("2026-05-25T09:00:00"),
      ownBillingRunId: own,
      timeEntries: [
        { id: "egen", date: "2026-05-10", description: "Egen", minutes: 60, frozenAt: "2026-05-24", frozenByBillingRunId: own },
        { id: "tidigare", date: "2026-04-10", description: "Tidigare KR", minutes: 30, frozenAt: "2026-04-24", frozenByBillingRunId: other },
      ],
    });
    expect(r.timeLines.map((l) => l.description)).toEqual(["Egen"]);
  });
});

/**
 * Brottmålstaxans årgång i kostnadsräkningen (#1004).
 *
 * Taxebeloppet ska väljas på YRKANDEDATUMET, precis som timkostnadsnormen redan
 * gjorde (#980) — övergångsbestämmelserna knyter ersättningen till när räkningen
 * framställs, inte till när förhandlingen hölls. Testet räknar samma förhandling
 * två gånger, med yrkandedatum på var sin sida om ett årsskifte.
 */
describe("buildKostnadsrakningContext — taxans årgång (#1004)", () => {
  /** Huvudförhandling i december 2025: 95 min, nivå 1. Bara yrkandedatumet skiljer. */
  const decemberHuf = {
    ...baseInput,
    hufStart: new Date("2025-12-15T09:00:00"),
    hufEnd: new Date("2025-12-15T10:35:00"),
    timeEntries: [],
  };

  it("yrkande före årsskiftet → 2025 års taxa (5 495 kr)", () => {
    const r = buildKostnadsrakningContext({ ...decemberHuf, yrkandeDate: "2025-12-20" });
    expect(r.taxa.kind).toBe("taxa-applies");
    expect(r.arvodeExclVat).toBe(549_500);
  });

  it("yrkande efter årsskiftet → 2026 års taxa (5 635 kr), samma förhandling", () => {
    const r = buildKostnadsrakningContext({ ...decemberHuf, yrkandeDate: "2026-01-10" });
    expect(r.arvodeExclVat).toBe(563_500);
  });

  it("momsen räknas på årets belopp, inte på ett fastfruset", () => {
    const r2025 = buildKostnadsrakningContext({ ...decemberHuf, yrkandeDate: "2025-12-20" });
    const r2026 = buildKostnadsrakningContext({ ...decemberHuf, yrkandeDate: "2026-01-10" });
    expect(r2025.arvodeMoms).toBe(Math.round(549_500 * 0.25 / 100) * 100);
    expect(r2026.arvodeMoms).toBe(Math.round(563_500 * 0.25 / 100) * 100);
    expect(r2026.totalInclVat).toBeGreaterThan(r2025.totalInclVat);
  });
});

/*
 * #1840: mallens textfält. Ett fält som saknas blir "" — aldrig undefined, som
 * Handlebars annars skriver ut som tom text eller "undefined" beroende på mall.
 */
describe("templateContext — byråns och försvararens textfält (#1840)", () => {
  const full = buildKostnadsrakningContext({
    ...baseInput,
    matter: { ...baseInput.matter, clientName: "Falk" },
    defender: { name: "Anna Advokat", email: "anna@firma.local", title: "Advokat" },
    organization: {
      name: "Firma AB", orgNumber: "556999-9999", address: "Storgatan 1",
      phone: "08-123 45 67", email: "info@firma.local", bankgiro: "123-4567",
    },
  }).templateContext;
  const empty = buildKostnadsrakningContext({
    ...baseInput,
    matter: { matterNumber: "2026-0016", title: "Brottmål — rattfylleri" },
    defender: { name: "Anna Advokat" },
    organization: {},
  }).templateContext;
  const { organization: _omitted, ...withoutOrg } = baseInput;
  const noOrg = buildKostnadsrakningContext(withoutOrg).templateContext;

  const orgFields = [
    ["organizationName", "Firma AB"],
    ["organizationOrgNumber", "556999-9999"],
    ["organizationAddress", "Storgatan 1"],
    ["organizationPhone", "08-123 45 67"],
    ["organizationEmail", "info@firma.local"],
    ["organizationBankgiro", "123-4567"],
  ] as const;

  it("byråns fält bär de ifyllda värdena", () => {
    for (const [key, value] of orgFields) expect([key, full[key]]).toEqual([key, value]);
  });

  it("byråns fält är \"\" när de saknas", () => {
    for (const [key] of orgFields) expect([key, empty[key]]).toEqual([key, ""]);
  });

  it("byråns fält är \"\" när organisationen saknas helt", () => {
    for (const [key] of orgFields) expect([key, noOrg[key]]).toEqual([key, ""]);
  });

  it("försvararens titel och e-post samt klientens namn bär de ifyllda värdena", () => {
    expect([full.defenderTitle, full.defenderEmail, full.clientName]).toEqual(["Advokat", "anna@firma.local", "Falk"]);
  });

  it("försvararens titel och e-post samt klientens namn är \"\" när de saknas", () => {
    expect([empty.defenderTitle, empty.defenderEmail, empty.clientName]).toEqual(["", "", ""]);
  });
});

/*
 * #1840: tidsradernas á-pris och belopp i mallen. Facit ur timkostnadsnormen
 * 2026 med F-skatt (Domstolsverkets föreskrifter): 1 626 kr/h.
 *   120 min × 1 626 kr/h = 2 h × 1 626 = 3 252 kr
 *    30 min × 1 626 kr/h = 0,5 h × 1 626 = 813 kr
 * I taxeärende täcker taxan arbetet: raden visar bara tiden.
 */
describe("templateContext — tidsradernas á-pris och belopp (#1840)", () => {
  type Row = { id: string; rateFormatted: string; amountFormatted: string };
  const rowsOf = (isTaxeArende: boolean): Row[] =>
    buildKostnadsrakningContext({
      ...baseInput,
      isTaxeArende,
      timeEntries: [
        { id: "t1", date: "2026-05-20", description: "Genomgång förundersökning", minutes: 120, billable: true },
        { id: "t2", date: "2026-05-22", description: "Klientmöte", minutes: 30, billable: true },
      ],
    }).templateContext.timeLines as Row[];
  const byId = (rows: Row[], id: string): Row | undefined => rows.find((r) => r.id === id);

  it("löpande räkning: á-pris och belopp formaterade per rad", () => {
    const rows = rowsOf(false);
    expect(byId(rows, "t1")?.rateFormatted).toMatch(/^1\s626,00\s+kr\/h$/);
    expect(byId(rows, "t1")?.amountFormatted).toMatch(/^3\s252,00\s+kr$/);
    expect(byId(rows, "t2")?.rateFormatted).toMatch(/^1\s626,00\s+kr\/h$/);
    expect(byId(rows, "t2")?.amountFormatted).toMatch(/^813,00\s+kr$/);
  });

  it("taxeärende: á-pris och belopp är tomma för arbetsraderna", () => {
    const rows = rowsOf(true);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect([r.id, r.rateFormatted, r.amountFormatted]).toEqual([r.id, "", ""]);
  });
});
