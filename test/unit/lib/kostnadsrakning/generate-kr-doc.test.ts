/**
 * Tester för generateKrDoc (#828 steg 4) — rättshjälpens KR-dokument:
 * bygger en non-taxa-kontext (timkostnadsnorm), renderar PDF och registrerar
 * ett document med typen KOSTNADSRAKNING (ADR 0038) så panelens doc-länk hittar det.
 */

import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { generateKrDoc } from "@/lib/client/kostnadsrakning/generate-kr-doc";
import { asId } from "@/lib/shared/schemas/ids";
import { stockholmDay } from "@/lib/shared/stockholm-time";
import { isUuid } from "@/lib/shared/uuid";

const renderAgencyKostnadsrakningPdf = vi.fn((_a: unknown, _date: Date, _agency: unknown) => Promise.resolve({ bytes: new Uint8Array([1, 2, 3, 4]), fallback: false }));
const persistGeneratedDoc = vi.fn(async () => {});

vi.mock("@/lib/client/kostnadsrakning/render-pdf", () => ({ renderAgencyKostnadsrakningPdf }));
vi.mock("@/lib/client/demo/persist-generated-doc", () => ({ persistGeneratedDoc }));

const registerMutateAsync = vi.fn(async (_input: unknown) => {});
/** Indata till den första `document.register`. */
const registered = (): Record<string, unknown> => (registerMutateAsync.mock.calls[0]?.[0] ?? {}) as Record<string, unknown>;
const utils = {
  document: {
    tree: { invalidate: vi.fn(async () => {}), refetch: vi.fn(async () => {}) },
    list: { invalidate: vi.fn(async () => {}) },
  },
  documentTemplate: { forEngineKey: { fetch: vi.fn((_input: { key: string }) => Promise.resolve({ content: "<document/>" })) } },
};

const baseArgs = {
  matterId: asId<"MatterId">("m1"),
  meta: { matterNumber: "Ä-2026-1", matterTitle: "Vårdnadstvist", defenderName: "Anna Advokat", clientName: "Klient AB", courtName: "Stockholms TR" },
  expenses: [{ id: "e1", date: "2026-03-01", description: "Ansökningsavgift", amount: 90000, billable: true }],
  timeEntries: [{ id: "t1", date: "2026-03-01", description: "Möte", minutes: 120, billable: true }],
  register: { mutateAsync: registerMutateAsync },
  utils,
};

beforeEach(() => { vi.clearAllMocks(); });

describe("generateKrDoc", () => {
  it("registrerar ett Kostnadsräkning-dokument + persisterar bytes:erna", async () => {
    expect(await generateKrDoc(baseArgs)).toBe("generated");
    expect(renderAgencyKostnadsrakningPdf).toHaveBeenCalled();
    expect(registerMutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      matterId: "m1", kinds: ["KOSTNADSRAKNING"], mimeType: "application/pdf", sizeBytes: 4,
    }));
    const arg = registered();
    expect(arg.fileName).toMatch(/^Kostnadsräkning Ä-2026-1/);
    // Servern lagrar bara uuid-nycklade rader — `kostn-…` synkades aldrig (2026-09-23).
    expect(isUuid(String(arg.id))).toBe(true);
    expect(persistGeneratedDoc).toHaveBeenCalled();
  });

  it("dokument-registreringen får DONE-analysstatus (ingen AI-körning behövs)", async () => {
    await generateKrDoc(baseArgs);
    expect(registerMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ analysisStatus: "DONE" }));
  });

  it("körningens egna frysta poster ingår; redan fakturerade (låsta) utelämnas (#1205)", async () => {
    const run = asId<"BillingRunId">("kr-1");
    await generateKrDoc({
      ...baseArgs,
      ownBillingRunId: run,
      timeEntries: [
        { id: "egen", date: "2026-03-02", description: "Inlaga", minutes: 90, billable: true, frozenAt: "2026-03-05", frozenByBillingRunId: run },
        { id: "radg", date: "2026-03-01", description: "Rådgivning", minutes: 60, billable: true, frozenAt: "2026-03-01" },
      ],
    });
    const arg = renderAgencyKostnadsrakningPdf.mock.calls[0]?.[0] as { result: { timeLines: Array<{ id: string }> } };
    expect(arg.result.timeLines.map((t: { id: string }) => t.id)).toEqual(["egen"]);
  });

  it("dokumentet länkas till körningen så att det försvinner om den ångras (#1230)", async () => {
    await generateKrDoc({ ...baseArgs, ownBillingRunId: asId<"BillingRunId">("kr-7") });
    expect(registerMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ billingRunId: "kr-7" }));
  });

  it("utan körning skickas ingen länk", async () => {
    await generateKrDoc(baseArgs);
    expect(registered()).not.toHaveProperty("billingRunId");
  });

  it("ritas med byråns kostnadsräkningsmall och dateras med yrkandet (#2315)", async () => {
    const before = Date.now();
    await generateKrDoc(baseArgs);
    expect(utils.documentTemplate.forEngineKey.fetch).toHaveBeenCalledWith({ key: "KOSTNADSRAKNING" });
    const [, date, agency] = renderAgencyKostnadsrakningPdf.mock.calls[0] ?? [];
    expect(agency).toEqual({ content: "<document/>" });
    expect(date?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("reserven: standardmallen ersatte byråns mall → utfallet säger det (#2315)", async () => {
    renderAgencyKostnadsrakningPdf.mockResolvedValueOnce({ bytes: new Uint8Array([1]), fallback: true });
    expect(await generateKrDoc(baseArgs)).toBe("generated-fallback");
    expect(registerMutateAsync).toHaveBeenCalled();
  });

  it("yrkandeDate (#2375) styr dokumentets datum, normåret och filnamnet; id:t och HUF förblir nu", async () => {
    const day = new Date("2027-01-15");
    const before = Date.now();
    // HUF-fälten och id:t följer inte yrkandet: de är tiden då dokumentet ritas.
    await generateKrDoc({ ...baseArgs, yrkandeDate: day });
    const [arg, date] = renderAgencyKostnadsrakningPdf.mock.calls[0] ?? [];
    expect(date).toBe(day);
    const ctx = (arg as { result: { templateContext: { today: string; hufStart: string } } }).result.templateContext;
    expect(ctx.today).toBe("2027-01-15");
    expect(ctx.hufStart.slice(0, 10)).toBe(stockholmDay(new Date(before)));
    const reg = registered();
    expect(reg.fileName).toBe("Kostnadsräkning Ä-2026-1 2027-01-15.pdf");
    expect(isUuid(String(reg.id))).toBe(true);
  });

  it("utan yrkandeDate: dagens datum i filnamnet, som förut", async () => {
    await generateKrDoc(baseArgs);
    expect(registered().fileName).toBe(`Kostnadsräkning Ä-2026-1 ${stockholmDay(new Date())}.pdf`);
  });
});
