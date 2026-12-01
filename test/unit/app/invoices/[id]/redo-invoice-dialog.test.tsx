/**
 * "Fel på fakturan?"-dialogen (#2260): rätt förklaring och rätt åtgärd per
 * fakturans läge, och att kreditera och gör om öppnar faktureringen.
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import { RedoInvoiceDialog, dialogOption, redoBillingShortcut, redoCopy, type RedoDialogInvoice } from "@/app/invoices/[id]/_redo-invoice-dialog";
import { SETTLEMENT_REDO_REASON, type RedoFacts, type RedoOption } from "@/lib/shared/billing/invoice-redo";
import { asId } from "@/lib/shared/schemas/ids";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const inv: RedoDialogInvoice = {
  matterId: "m1", invoiceNumber: "F-2026-0042", amount: 125_000, status: "SENT", invoiceType: "FINAL",
  creditNote: null, deductedOnFinals: [],
};

interface RenderOpts { paidOre?: number; writtenOffOre?: number; plan?: boolean; error?: string; settlement?: RedoOption | null }

function renderDialog(over: Partial<RedoDialogInvoice> = {}, opts: RenderOpts = {}) {
  const onVoid = vi.fn(async () => {});
  const onCredit = vi.fn(async (_notes: string | undefined) => {});
  const onRedoSettlement = vi.fn(async (_notes: string | undefined) => {});
  const onClose = vi.fn();
  render(
    <RedoInvoiceDialog inv={{ ...inv, ...over }} paidOre={opts.paidOre ?? 0} writtenOffOre={opts.writtenOffOre ?? 0}
      hasActivePlan={opts.plan ?? false} isPending={false} error={opts.error ?? null} settlementOption={opts.settlement}
      onVoid={onVoid} onCredit={onCredit} onRedoSettlement={onRedoSettlement} onClose={onClose} />,
  );
  return { onVoid, onCredit, onRedoSettlement, onClose };
}

/** Slutregleringens faktura (#2360): en levande körning pekar på kostnadsräkningen. */
const settledInv: Partial<RedoDialogInvoice> = {
  status: "DRAFT", settlementBreakdown: { x: 1 }, billingRuns: [{ type: "FINAL", status: "SENT", krBillingRunId: "kr-1" }],
};
const pair = (payerWay: "void" | "credit"): RedoOption => ({
  kind: "settlement",
  parts: [
    { invoiceId: asId<"InvoiceId">("i-p"), invoiceNumber: "F-2026-0042", way: payerWay },
    { invoiceId: asId<"InvoiceId">("i-k"), invoiceNumber: "F-2026-0043", way: "void" },
  ],
});

beforeEach(() => { push.mockClear(); });

describe("redoCopy", () => {
  const input = { invoiceNumber: "F-1", amount: 100_000, hasActivePlan: false, origin: { kind: "none" } } as const;
  const kr = { ...input, origin: { kind: "kostnadsrakning" } } as const;

  it("makulera: numret behålls och posterna kommer tillbaka", () => {
    const copy = redoCopy({ kind: "void" }, input);
    expect(copy.confirm).toBe("Makulera faktura F-1");
    expect(copy.points.join(" ")).toMatch(/nummer F-1, som inte används igen.*tillbaka under Fakturera/);
  });

  it("kreditera: kreditfakturan hänvisar till originalet; en plan avbryts", () => {
    expect(redoCopy({ kind: "credit" }, input).points.join(" ")).not.toMatch(/Avbetalningsplanen/);
    const copy = redoCopy({ kind: "credit" }, { ...input, hasActivePlan: true });
    expect(copy.confirm).toBe("Kreditera faktura F-1 och gör om");
    expect(copy.points.join(" ")).toMatch(/hänvisar till faktura F-1.*Avbetalningsplanen avbryts.*Faktureringen öppnas/);
  });

  it("ur en kostnadsräkning (#2359): tillbaka till Beslutad, prutningen bort, rätta beslutet och Skapa faktura", () => {
    const voided = redoCopy({ kind: "void" }, kr);
    expect(voided.confirm).toBe("Makulera faktura F-1");
    expect(voided.points.join(" ")).toMatch(/annullerad.*nummer F-1.*tillbaka till Beslutad.*Prutningen enligt dom tas bort.*rätta beslutet.*Skapa faktura/);
    expect(voided.points.join(" ")).not.toMatch(/under Fakturera/);
    const credited = redoCopy({ kind: "credit" }, kr);
    expect(credited.confirm).toBe("Kreditera faktura F-1 och gör om");
    expect(credited.points.join(" ")).toMatch(/kreditfaktura.*hänvisar till faktura F-1.*tillbaka till Beslutad.*Prutningen.*fakturering öppnas.*Skapa faktura/);
  });

  it("gör om slutregleringen (#2360): båda fakturorna med nummer och väg, och punkterna", () => {
    const copy = redoCopy(pair("credit"), { ...input, origin: { kind: "settlement" } });
    expect(copy.confirm).toBe("Gör om slutregleringen");
    expect(copy.lead).toMatch(/Fakturorna F-2026-0042 och F-2026-0043 .*slutreglerades/);
    expect(copy.points.join(" ")).toMatch(
      /F-2026-0042 krediteras.*F-2026-0043 makuleras.*aconton som klientfakturan drog av dras av igen.*prutningspost tas bort.*tillbaka till Beslutad.*Slutreglera \(dom\)/,
    );
  });

  it("ingen väg: bara skälet, ingen bekräftelse", () => {
    expect(redoCopy({ kind: "blocked", reason: "Nej." }, input)).toEqual({ lead: "Nej.", points: [] });
  });
});

describe("redoBillingShortcut", () => {
  const none = { kind: "none" } as const;
  it("ett aconto görs om som aconto, allt annat som faktura", () => {
    expect(redoBillingShortcut("ACCONTO", none)).toBe("ACCONTO");
    expect(redoBillingShortcut("FINAL", none)).toBe("FINAL");
    expect(redoBillingShortcut("STANDARD", none)).toBe("FINAL");
  });

  it("ur en kostnadsräkning öppnas bara Fakturering (#2359, #2360)", () => {
    expect(redoBillingShortcut("FINAL", { kind: "kostnadsrakning" })).toBe("1");
    expect(redoBillingShortcut("FINAL", { kind: "settlement" })).toBe("1");
  });
});

describe("dialogOption (#2360)", () => {
  const facts: RedoFacts = {
    origin: { kind: "settlement" }, status: "DRAFT", invoiceType: "FINAL", purpose: null, hasSettlementBreakdown: true,
    ledgerRef: null, hasCreditNote: false, paidOre: 0, writtenOffOre: 0, liveDeductingFinals: [],
  };
  it("slutreglering: parets svar; medan det hämtas ingen väg; utan par dagens skäl", () => {
    expect(dialogOption(facts, pair("void"))).toEqual(pair("void"));
    expect(dialogOption(facts, undefined)).toEqual({ kind: "blocked", reason: expect.stringMatching(/^Hämtar/) });
    expect(dialogOption(facts, null)).toEqual({ kind: "blocked", reason: SETTLEMENT_REDO_REASON });
  });
  it("annat ursprung: regeln för en ensam faktura, parets svar spelar ingen roll", () => {
    expect(dialogOption({ ...facts, origin: { kind: "none" }, hasSettlementBreakdown: false }, pair("void"))).toEqual({ kind: "void" });
  });
});

describe("RedoInvoiceDialog per läge", () => {
  it("utkast: Makulera anropar onVoid och navigerar inte", async () => {
    const { onVoid, onCredit } = renderDialog({ status: "DRAFT" });
    fireEvent.click(screen.getByRole("button", { name: "Makulera faktura F-2026-0042" }));
    await waitFor(() => expect(onVoid).toHaveBeenCalledTimes(1));
    expect(onCredit).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/Anledning/)).not.toBeInTheDocument();
  });

  it("bokfört utkast: krediteras i stället för att makuleras", () => {
    renderDialog({ status: "DRAFT", ledgerRef: "A/7" });
    expect(screen.getByRole("button", { name: "Kreditera faktura F-2026-0042 och gör om" })).toBeInTheDocument();
  });

  it("skickad aconto: kreditera med anledning, sedan öppnas acontodialogen för ärendet", async () => {
    const { onCredit } = renderDialog({ invoiceType: "ACCONTO" });
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: "  Fel belopp " } });
    fireEvent.click(screen.getByRole("button", { name: "Kreditera faktura F-2026-0042 och gör om" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/matters/__shell__/?id=m1&fakturera=ACCONTO"));
    expect(onCredit).toHaveBeenCalledWith("Fel belopp");
  });

  it("utan anledning skickas ingen", async () => {
    const { onCredit } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /och gör om/ }));
    await waitFor(() => expect(onCredit).toHaveBeenCalledWith(undefined));
  });

  it("betald: förklaringen, ingen åtgärd, Stäng stänger", () => {
    const { onClose } = renderDialog({ status: "PAID" }, { paidOre: 125_000 });
    expect(screen.getByText(/tillgodohavande/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Kreditera|Makulera/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("utkast ur en kostnadsräkning: Makulera med kostnadsräkningens punkter (#2359)", async () => {
    const { onVoid } = renderDialog({ status: "DRAFT", billingRuns: [{ type: "KOSTNADSRAKNING" }] });
    expect(screen.getByText(/går tillbaka till Beslutad/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Makulera faktura F-2026-0042" }));
    await waitFor(() => expect(onVoid).toHaveBeenCalledTimes(1));
    expect(push).not.toHaveBeenCalled();
  });

  it("skickad ur en kostnadsräkning: kreditera, sedan öppnas ärendets Fakturering utan fakturadialog (#2359)", async () => {
    renderDialog({ billingRuns: [{ type: "KOSTNADSRAKNING" }] });
    fireEvent.click(screen.getByRole("button", { name: "Kreditera faktura F-2026-0042 och gör om" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/matters/__shell__/?id=m1&fakturera=1"));
  });

  it("slutreglering med två utkast: ingen anledning, Gör om slutregleringen, sedan Fakturering (#2360)", async () => {
    const { onRedoSettlement, onVoid } = renderDialog(settledInv, { settlement: pair("void") });
    expect(screen.queryByLabelText(/Anledning/)).not.toBeInTheDocument();
    expect(screen.getByText(/F-2026-0043 makuleras/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gör om slutregleringen" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/matters/__shell__/?id=m1&fakturera=1"));
    expect(onRedoSettlement).toHaveBeenCalledWith(undefined);
    expect(onVoid).not.toHaveBeenCalled();
  });

  it("slutreglering där en faktura krediteras: anledningen visas och skickas med (#2360)", async () => {
    const { onRedoSettlement } = renderDialog(settledInv, { settlement: pair("credit") });
    fireEvent.change(screen.getByLabelText(/Anledning/), { target: { value: "Fel beslut" } });
    fireEvent.click(screen.getByRole("button", { name: "Gör om slutregleringen" }));
    await waitFor(() => expect(onRedoSettlement).toHaveBeenCalledWith("Fel beslut"));
  });

  it("slutreglering blockerad: skälet med den andra fakturans nummer, ingen åtgärd (#2360)", () => {
    renderDialog(settledInv, { settlement: { kind: "blocked", reason: "Faktura F-2026-0043 i samma slutreglering: betald." } });
    expect(screen.getByText(/F-2026-0043 i samma slutreglering/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gör om slutregleringen" })).not.toBeInTheDocument();
  });

  it("slutreglering som misslyckas: ingen navigering (#2360)", async () => {
    const onRedoSettlement = vi.fn(() => Promise.reject(new Error("nej")));
    render(
      <RedoInvoiceDialog inv={{ ...inv, ...settledInv }} paidOre={0} writtenOffOre={0} hasActivePlan={false} isPending={false}
        error={null} settlementOption={pair("void")} onVoid={vi.fn()} onCredit={vi.fn()} onRedoSettlement={onRedoSettlement} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Gör om slutregleringen" }));
    await waitFor(() => expect(onRedoSettlement).toHaveBeenCalled());
    expect(push).not.toHaveBeenCalled();
  });

  it("utan nummer och med serverfel: felet visas", () => {
    renderDialog({ invoiceNumber: null }, { error: "Servern nekade" });
    expect(screen.getByRole("alert")).toHaveTextContent("Servern nekade");
    expect(screen.getByRole("button", { name: "Kreditera faktura (utan nummer) och gör om" })).toBeInTheDocument();
  });
});
