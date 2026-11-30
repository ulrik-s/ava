/**
 * Jävskontrollens dokumenterade bedömning i ärendet (#1354): vem, när, varför.
 */
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest-compat";
import { ConflictReviewInfo } from "@/components/watchlist/conflict-review-info";
import { asId } from "@/lib/shared/schemas/ids";
import { never } from "../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../helpers/trpc-seeded";

let matter: Record<string, unknown> | undefined;
let users: Array<{ id: string; name: string }> | undefined;

/** Renderar med ärendet och användarlistan i cachen; det som inte är satt laddas aldrig. */
function renderInfo(): SeededTrpcRender {
  return renderWithSeededTrpc(<ConflictReviewInfo matterId={M} />, { "matter.getById": never, "user.list": never }, (t, qc) => {
    if (matter) seedQuery(qc, t.matter.getById.queryKey({ id: M }), matter);
    if (users) seedQuery(qc, t.user.list.queryKey(), { users });
  });
}

const M = asId<"MatterId">("m1");
const REVIEW = {
  conflictCheckStatus: "REVIEWED",
  conflictReviewedById: "u-anna",
  conflictReviewedAt: "2026-10-01T12:05:00.000Z",
  conflictReviewNote: "Samma namn, annan person.",
};
beforeEach(() => { matter = { ...REVIEW }; users = [{ id: "u-anna", name: "Anna Advokat" }]; });

describe("ConflictReviewInfo", () => {
  it("visar granskaren, tidpunkten (svensk tid) och motiveringen", () => {
    renderInfo();
    const note = screen.getByRole("note", { name: "Jävskontrollens bedömning" });
    expect(note).toHaveTextContent("Jävskontrollen bedömd av Anna Advokat 2026-10-01 14:05");
    expect(note).toHaveTextContent("Samma namn, annan person.");
  });

  it("efter nya träffar står bedömningen kvar som den senaste", () => {
    matter = { ...REVIEW, conflictCheckStatus: "HITS" };
    renderInfo();
    expect(screen.getByRole("note")).toHaveTextContent("Senaste bedömningen av jävskontrollen av Anna Advokat");
  });

  it("okänd granskare (t.ex. borttagen användare, eller listan inte laddad)", () => {
    users = undefined;
    renderInfo();
    expect(screen.getByRole("note")).toHaveTextContent("av okänd användare");
  });

  it("utan bedömning visas ingenting", () => {
    matter = { conflictCheckStatus: "HITS" };
    const { container } = renderInfo();
    expect(container).toBeEmptyDOMElement();
  });

  it("innan ärendet laddats visas ingenting", () => {
    matter = undefined;
    const { container } = renderInfo();
    expect(container).toBeEmptyDOMElement();
  });
});
