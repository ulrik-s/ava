/**
 * `MoveToMatterDialog` (#2043) — flytta något till ett annat ärende: texten med
 * antal och substantiv, det nuvarande ärendet inte valbart, **Flytta** kräver
 * ett ärende, och fält under ärendet via `children`. Dialogen hämtar själv de
 * aktiva ärendena.
 */

import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest-compat";
import { MoveToMatterDialog, type MoveToMatterDialogProps } from "@/components/matter/move-to-matter-dialog";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../../helpers/trpc-both-fake";
import { never } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type TrpcProxy } from "../../../helpers/trpc-seeded";

const MATTERS = [
  { id: asId<"MatterId">("m1"), matterNumber: "2026-0001", title: "Vårdnad" },
  { id: asId<"MatterId">("m2"), matterNumber: "2026-0002", title: "Arvskifte" },
];

const ACTIVE = { pageSize: 500, status: "ACTIVE" } as const;

/** De aktiva ärendena i cachen, som efter första hämtningen. */
const seedMatters = (t: TrpcProxy, qc: QueryClient): void => {
  seedQuery(qc, t.matter.list.queryKey(ACTIVE), { matters: MATTERS });
};

function renderDialog(over: Partial<MoveToMatterDialogProps> = {}, seed: typeof seedMatters = seedMatters) {
  const props: MoveToMatterDialogProps = {
    open: true, onClose: vi.fn(), count: 3, noun: "tidsposter", onMove: vi.fn(), ...over,
  };
  const view = renderWithSeededTrpc(<MoveToMatterDialog {...props} />, { "matter.list": never }, seed);
  return { ...view, props };
}

const matterInput = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("3 tidsposter flyttas till:");
const options = (container: HTMLElement): string[] =>
  Array.from(container.ownerDocument.querySelectorAll("datalist option")).map((o) => o.getAttribute("value") ?? "");

describe("MoveToMatterDialog", () => {
  it("visar antal och substantiv, och alla ärenden utan excludeMatterId", () => {
    const { container } = renderDialog();
    expect(screen.getByRole("dialog", { name: "Flytta till ärende" })).toBeInTheDocument();
    expect(matterInput()).toBeInTheDocument();
    expect(options(container)).toEqual(["2026-0001 — Vårdnad", "2026-0002 — Arvskifte"]);
  });

  it("hämtar själv de aktiva ärendena", async () => {
    const { fake } = renderDialog({}, () => {});
    await waitFor(() => expect(callsTo(fake, "matter.list")).toEqual([ACTIVE]));
  });

  it("utan svar än: inga ärenden att välja", () => {
    const { container } = renderDialog({}, () => {});
    expect(options(container)).toEqual([]);
  });

  it("excludeMatterId finns inte bland valen", () => {
    const { container } = renderDialog({ excludeMatterId: asId<"MatterId">("m1") });
    expect(options(container)).toEqual(["2026-0002 — Arvskifte"]);
  });

  it("Flytta kräver ett valt ärende och ger onMove med dess id", () => {
    const { props } = renderDialog();
    const flytta = screen.getByRole<HTMLButtonElement>("button", { name: "Flytta" });
    expect(flytta.disabled).toBe(true);
    fireEvent.submit(flytta.closest("form") as HTMLFormElement);
    expect(props.onMove).not.toHaveBeenCalled();
    fireEvent.change(matterInput(), { target: { value: "2026-0002 — Arvskifte" } });
    expect(flytta.disabled).toBe(false);
    fireEvent.click(flytta);
    expect(props.onMove).toHaveBeenCalledWith("m2");
  });

  it("Flytta är avstängd medan flytten pågår, och ett fel visas", () => {
    renderDialog({ isPending: true, error: "posten är låst" });
    fireEvent.change(matterInput(), { target: { value: "2026-0001 — Vårdnad" } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Flytta" }).disabled).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent("Kunde inte flytta: posten är låst");
  });

  it("children visas under ärendet", () => {
    renderDialog({ children: <label>Mapp<input /></label> });
    expect(screen.getByLabelText("Mapp")).toBeInTheDocument();
  });

  it("onMatterChange får det valda ärendet, och \"\" när Avbryt glömmer det (#2045)", () => {
    const onMatterChange = vi.fn();
    renderDialog({ onMatterChange });
    fireEvent.change(matterInput(), { target: { value: "2026-0002 — Arvskifte" } });
    expect(onMatterChange).toHaveBeenLastCalledWith("m2");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onMatterChange).toHaveBeenLastCalledWith("");
  });

  it("Avbryt stänger och glömmer valet", () => {
    const { props, rerender } = renderDialog();
    fireEvent.change(matterInput(), { target: { value: "2026-0002 — Arvskifte" } });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(props.onClose).toHaveBeenCalledOnce();
    rerender(<MoveToMatterDialog {...props} />);
    expect(matterInput().value).toBe("");
  });

  it("stängd: renderar inget", () => {
    renderDialog({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
