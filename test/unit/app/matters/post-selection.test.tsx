/**
 * Fakturans postlista (#2368): tidsposter och utlägg i en gemensam
 * datumordning, och kryssrutan Markera alla som växlar mellan allt (orört,
 * inga id:n) och inget (tomma id-listor).
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest-compat";
import { UnbilledPosts, usePostSelection, type PostSelection, type ProposalPosts } from "@/app/matters/[id]/_post-selection";

const PROPOSAL: ProposalPosts = {
  timeEntries: [
    { id: "t1", description: "Tid sent", valueOre: 10_000, billable: true, date: "2026-03-05" },
    { id: "t2", description: "Tid tidig", valueOre: 20_000, billable: true, date: "2026-03-01" },
    { id: "t3", description: "Tid samma dag A", valueOre: 30_000, billable: true, date: "2026-03-03" },
    { id: "t4", description: "Tid samma dag B", valueOre: 40_000, billable: true, date: "2026-03-03" },
  ],
  expenses: [
    { id: "e1", description: "Utlägg samma dag A", amount: 1_000, billable: true, date: "2026-03-03" },
    { id: "e2", description: "Utlägg äldst", amount: 2_000, billable: true, date: "2026-02-28" },
    { id: "e3", description: "Utlägg samma dag B", amount: 3_000, billable: true, date: "2026-03-03" },
  ],
};

/** Senaste valet, så att testerna kan läsa `ids` och `rows`. */
let last: PostSelection | undefined;
function capture(selection: PostSelection): void { last = selection; }

function Harness({ proposal, loading = false }: { proposal: ProposalPosts | undefined; loading?: boolean }) {
  const selection = usePostSelection(proposal);
  useEffect(() => capture(selection));
  return <UnbilledPosts selection={selection} loading={loading} />;
}

function current(): PostSelection {
  if (!last) throw new Error("ingen rendering");
  return last;
}

const allBox = (): HTMLInputElement => screen.getByRole<HTMLInputElement>("checkbox", { name: "Markera alla" });
const heading = (chosen: number, total: number): HTMLElement => screen.getByText(`Poster att fakturera (${chosen}/${total} valda)`);
const chosenValue = (): string => screen.getByText("Valt värde").nextElementSibling?.textContent ?? "";

describe("postlistan — gemensam datumordning (#2368)", () => {
  it("äldst först; samma dag tidsposter före utlägg, och serverns ordning inom varje slag", () => {
    render(<Harness proposal={PROPOSAL} />);
    expect(current().rows.map((r) => r.id)).toEqual(["ex-e2", "te-t2", "te-t3", "te-t4", "ex-e1", "ex-e3", "te-t1"]);
  });
});

describe("postlistan — Markera alla (#2368)", () => {
  it("orörd: ikryssad, allt valt och inga id:n", () => {
    render(<Harness proposal={PROPOSAL} />);
    expect(allBox().checked).toBe(true);
    expect(allBox().indeterminate).toBe(false);
    expect(heading(7, 7)).toBeInTheDocument();
    expect(current().ids).toEqual({});
  });

  it("delvis markerad när några är valda, tom när ingen är vald", () => {
    render(<Harness proposal={PROPOSAL} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Tid sent/ }));
    expect(allBox().checked).toBe(false);
    expect(allBox().indeterminate).toBe(true);
    fireEvent.click(allBox());
    fireEvent.click(allBox());
    expect(allBox().checked).toBe(false);
    expect(allBox().indeterminate).toBe(false);
    expect(current().allState).toBe("none");
  });

  it("ett tryck när alla är valda: 0 valda, Valt värde 0 och tomma id-listor", () => {
    render(<Harness proposal={PROPOSAL} />);
    fireEvent.click(allBox());
    expect(heading(0, 7)).toBeInTheDocument();
    expect(chosenValue()).toMatch(/^0,00/);
    expect(current().ids).toEqual({ timeEntryIds: [], expenseIds: [] });
  });

  it("ett tryck annars: allt valt och inga id:n", () => {
    render(<Harness proposal={PROPOSAL} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Tid sent/ }));
    fireEvent.click(allBox());
    expect(heading(7, 7)).toBeInTheDocument();
    expect(current().ids).toEqual({});
  });

  it("båda trycken tömmer Från och med och Till och med", () => {
    render(<Harness proposal={PROPOSAL} />);
    fireEvent.change(screen.getByLabelText("Från och med"), { target: { value: "2026-03-03" } });
    fireEvent.change(screen.getByLabelText("Till och med"), { target: { value: "2026-03-03" } });
    expect(heading(4, 7)).toBeInTheDocument();
    fireEvent.click(allBox());
    expect(screen.getByLabelText<HTMLInputElement>("Från och med").value).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("Till och med").value).toBe("");
    expect(heading(7, 7)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Till och med"), { target: { value: "2026-03-01" } });
    fireEvent.click(allBox());
    expect(screen.getByLabelText<HTMLInputElement>("Till och med").value).toBe("");
  });

  it("efter ett tryck: kryss per rad ger bara den postens id", () => {
    render(<Harness proposal={PROPOSAL} />);
    fireEvent.click(allBox());
    fireEvent.click(screen.getByRole("checkbox", { name: /Utlägg äldst/ }));
    expect(heading(1, 7)).toBeInTheDocument();
    expect(current().ids).toEqual({ timeEntryIds: [], expenseIds: ["e2"] });
  });

  it("ingen Markera alla vid laddning eller tom lista", () => {
    const { rerender } = render(<Harness proposal={PROPOSAL} loading />);
    expect(screen.getByText(/Laddar ofakturerade poster/)).toBeInTheDocument();
    expect(screen.queryByText("Markera alla")).toBeNull();
    rerender(<Harness proposal={{ timeEntries: [], expenses: [] }} />);
    expect(screen.getByText(/Inga ofakturerade poster/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
