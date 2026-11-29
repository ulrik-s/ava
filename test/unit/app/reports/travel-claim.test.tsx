/**
 * Reseräkningens knapp och dialog (#2296): avstängd utan jurist, månaden mellan
 * pilarna (förvald innevarande), summeringen, en tom månad och nedladdningen.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import { z } from "zod";
import { TravelClaimButton } from "@/app/reports/_travel-claim";
import { periodContaining, stepDay } from "@/lib/shared/calendar-periods";
import { asId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { fakeTrpcWrapper } from "../../../helpers/trpc-fake";

const downloadTextFile = vi.fn();
vi.mock("@/lib/client/download-text", () => ({ downloadTextFile }));

const LAWYER = { userId: asId<"UserId">("u1"), name: "Anna" };
const thisMonth = periodContaining(stockholmDay(new Date()), "month");
const nextMonth = periodContaining(stepDay(thisMonth.from, "month", 1), "month");

const trip = (id: string, mil: number, amountOre: number) => ({
  expenseId: id, date: thisMonth.from, matterNumber: "2026-0001", title: "Tvist",
  from: "Kontoret", to: "Tingsrätten", mil, krPerMil: 25, amountOre,
});

/** Frågans period ur länkens indata. */
const periodOf = (input: unknown) => z.object({ from: z.string(), to: z.string() }).parse(input);

/** Resor bara i innevarande månad. */
function travelClaim(input: unknown): unknown {
  const { from, to } = periodOf(input);
  const trips = from === thisMonth.from ? [trip("e1", 3.5, 8_750), trip("e2", 1, 2_500)] : [];
  return { user: { id: "u1", name: "Anna" }, period: { from, to }, trips };
}

function renderButton(lawyer: typeof LAWYER | null) {
  const w = fakeTrpcWrapper({ "reports.travelClaim": travelClaim });
  render(<TravelClaimButton lawyer={lawyer} />, { wrapper: w.wrapper });
  return w.fake;
}

beforeEach(() => downloadTextFile.mockClear());

describe("TravelClaimButton", () => {
  it("är avstängd utan jurist, med en förklaring", () => {
    renderButton(null);
    const button = screen.getByRole("button", { name: "Reseräkning" });
    expect(button).toBeDisabled();
    expect(button.getAttribute("title")).toBe("Välj en jurist i fältet Advokat");
  });

  it("öppnar dialogen för innevarande månad med summeringen, och laddar ner filen", async () => {
    const fake = renderButton(LAWYER);
    fireEvent.click(screen.getByRole("button", { name: "Reseräkning" }));
    expect(screen.getByRole("dialog", { name: "Reseräkning – Anna" })).toBeTruthy();
    expect(await screen.findByText("2 bilresor, 45 km, 112,50 kr att erhålla")).toBeTruthy();
    expect(fake.calls.find((c) => c.path === "reports.travelClaim")?.input).toEqual({ ...thisMonth, userId: "u1" });
    fireEvent.click(screen.getByRole("button", { name: "Ladda ner" }));
    expect(downloadTextFile.mock.calls[0]?.[0]).toBe(`reserakning_${thisMonth.from.slice(0, 7)}.csv`);
  });

  it("nästa månad saknar resor: texten säger det och Ladda ner är avstängd", async () => {
    const fake = renderButton(LAWYER);
    fireEvent.click(screen.getByRole("button", { name: "Reseräkning" }));
    await screen.findByText(/2 bilresor/);
    fireEvent.click(screen.getByRole("button", { name: "Nästa månad" }));
    expect(await screen.findByText("Inga bilresor med resefält den här månaden.")).toBeTruthy();
    expect(fake.calls.at(-1)?.input).toEqual({ ...nextMonth, userId: "u1" });
    const download = screen.getByRole("button", { name: "Ladda ner" });
    expect(download).toBeDisabled();
    fireEvent.click(download);
    expect(downloadTextFile).not.toHaveBeenCalled();
  });

  it("en enda resa heter bilresa, och Stäng stänger dialogen", async () => {
    const w = fakeTrpcWrapper({ "reports.travelClaim": (input) => {
      const { from, to } = periodOf(input);
      return { user: { id: "u1", name: "Anna" }, period: { from, to }, trips: [trip("e1", 2, 5_000)] };
    } });
    render(<TravelClaimButton lawyer={LAWYER} />, { wrapper: w.wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Reseräkning" }));
    expect(await screen.findByText("1 bilresa, 20 km, 50,00 kr att erhålla")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
