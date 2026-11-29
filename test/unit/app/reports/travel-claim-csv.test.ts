/**
 * Reseräkningen som CSV (#2296): Period och Namn, en tom rad, kolumnerna,
 * km = mil × 10, kr/km = kr/mil ÷ 10, Att erhålla, Summa-raden, semikolon och
 * BOM, och inga flyttalsfel. Påhittade orter och belopp.
 */

import { describe, expect, it, vi } from "vitest-compat";
import {
  exportTravelClaimCsv, TRAVEL_CLAIM_COLUMNS, travelClaimCsvRows, travelClaimMonthName, travelClaimTotals, type TravelClaim,
} from "@/app/reports/_travel-claim-csv";
import { toCsv } from "@/lib/shared/csv";
import { asId } from "@/lib/shared/schemas/ids";

const downloadTextFile = vi.fn();
vi.mock("@/lib/client/download-text", () => ({ downloadTextFile }));

const trip = (id: string, date: string, mil: number, krPerMil: number, amountOre: number) => ({
  expenseId: asId<"ExpenseId">(id), date, matterNumber: "2026-0001", title: "Tvist",
  from: "Kontoret", to: "Tingsrätten", mil, krPerMil, amountOre,
});

const claim: TravelClaim = {
  user: { id: asId<"UserId">("u1"), name: "Anna" },
  period: { from: "2026-11-01", to: "2026-11-30" },
  trips: [trip("e1", "2026-11-03", 3.5, 25, 8_750), trip("e2", "2026-11-17", 0.1, 18.5, 185), trip("e3", "2026-11-18", 0.2, 25, 500)],
};

describe("travelClaimCsvRows", () => {
  it("hela filen med BOM, semikolon och CRLF", () => {
    const csv = toCsv(travelClaimCsvRows(claim));
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.replace(/^﻿/, "").split("\r\n")).toEqual([
      "Period;november 2026",
      "Namn;Anna",
      "",
      TRAVEL_CLAIM_COLUMNS.join(";"),
      "2026-11-03;2026-0001 — Tvist;Kontoret – Tingsrätten;35;2,5;87,50",
      "2026-11-17;2026-0001 — Tvist;Kontoret – Tingsrätten;1;1,85;1,85",
      "2026-11-18;2026-0001 — Tvist;Kontoret – Tingsrätten;2;2,5;5,00",
      "Summa;;;38;;94,35",
      "",
    ]);
  });

  it("kolumnerna", () => {
    expect(TRAVEL_CLAIM_COLUMNS).toEqual(["Datum", "Ärende", "Från – Till", "Antal km", "Kr per km", "Att erhålla"]);
  });

  it("summan av km har inga flyttalsfel (0,1 + 0,2 mil = 3 km)", () => {
    expect(travelClaimTotals(claim.trips.slice(1))).toEqual({ count: 2, km: 3, amountOre: 685 });
  });

  it("en tom månad har bara huvudet och en summa på noll", () => {
    const rows = toCsv(travelClaimCsvRows({ ...claim, trips: [] })).replace(/^﻿/, "").split("\r\n");
    expect(rows.slice(4)).toEqual(["Summa;;;0;;0,00", ""]);
  });

  it("månadens namn", () => {
    expect(travelClaimMonthName("2026-01-01")).toBe("januari 2026");
  });
});

describe("exportTravelClaimCsv", () => {
  it("laddar ner reserakning_<ÅÅÅÅ-MM>.csv som text/csv", () => {
    downloadTextFile.mockClear();
    exportTravelClaimCsv(claim);
    expect(downloadTextFile).toHaveBeenCalledWith("reserakning_2026-11.csv", toCsv(travelClaimCsvRows(claim)), "text/csv;charset=utf-8");
  });
});
