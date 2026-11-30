import { TRPCError } from "@trpc/server";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { organizationRouter } from "@/lib/server/routers/organization";
import { TINY_PNG } from "../../../helpers/tiny-images";
import { dataStoreFromMockPrisma, reposFromMockDataStore } from "../helpers/mock-data-store";

// ─── Helpers ─────────────────────────────────────────────────────

const mockPrisma = {
  organization: {
    findFirst: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
  },
  // #1640: updateSettings med markerade ärendetyper läser byråns ärenden.
  matter: {
    findMany: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
  },
  office: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
};

function makeCaller(orgId = "org-a", role: "ADMIN" | "LAWYER" | "ASSISTANT" = "ADMIN", queued = false) {
  const dataStore = dataStoreFromMockPrisma(mockPrisma);
  const ctx = {
    user: { id: "user-1", email: "a@b.com", name: "Test", role, organizationId: orgId },
    prisma: mockPrisma, dataStore,
    repos: reposFromMockDataStore(dataStore),
    ...(queued ? { queued: { mutationId: "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", at: Date.UTC(2026, 9, 1) } } : {}),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return organizationRouter.createCaller(ctx as any);
}

const MAIN_OFFICE = {
  id: "off-main",
  name: "Stockholm",
  address: "Storgatan 1, 111 23 Stockholm",
  phone: "08-123 456 78",
  email: "sthlm@byrå.se",
  isMain: true,
  organizationId: "org-a",
  createdAt: new Date("2024-01-01"),
  updatedAt: new Date("2024-01-01"),
};

const BRANCH_OFFICE = {
  id: "off-branch",
  name: "Göteborg",
  address: "Avenyn 10, 411 36 Göteborg",
  phone: "031-987 65 43",
  email: "gbg@byrå.se",
  isMain: false,
  organizationId: "org-a",
  createdAt: new Date("2024-02-01"),
  updatedAt: new Date("2024-02-01"),
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Register main office + branch office ───────────────────────

describe("organization.addOffice — registrera huvudkontor och filial", () => {
  it("registrerar ett huvudkontor (isMain: true)", async () => {
    mockPrisma.office.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.office.create.mockResolvedValue(MAIN_OFFICE);

    const result = await makeCaller("org-a").addOffice({
      name: "Stockholm",
      address: "Storgatan 1, 111 23 Stockholm",
      phone: "08-123 456 78",
      email: "sthlm@byrå.se",
      isMain: true,
    });

    expect(result.isMain).toBe(true);
    expect(result.name).toBe("Stockholm");
    expect(mockPrisma.office.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "Stockholm",
          isMain: true,
          organizationId: "org-a",
        }),
      })
    );
  });

  it("degraderar tidigare huvudkontor när nytt huvudkontor skapas", async () => {
    mockPrisma.office.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.office.create.mockResolvedValue(MAIN_OFFICE);

    await makeCaller("org-a").addOffice({
      name: "Stockholm",
      address: "Storgatan 1",
      isMain: true,
    });

    // Existing mains should be demoted before the new main is created
    expect(mockPrisma.office.updateMany).toHaveBeenCalledWith({
      where: { organizationId: "org-a", isMain: true },
      data: { isMain: false },
    });
    expect(mockPrisma.office.create).toHaveBeenCalled();
  });

  it("setup-id (demo-generatorn) följer med till repot från admin direkt", async () => {
    mockPrisma.office.create.mockResolvedValue(MAIN_OFFICE);
    await makeCaller("org-a").addOffice({ id: "o-sthlm", name: "Stockholm" });
    expect(mockPrisma.office.create.mock.calls.at(-1)?.[0].data.id).toBe("o-sthlm");
  });

  /** Id:t bestäms av servern (#1362): härlett ur anropet, aldrig valt av klienten. */
  it("utan id härleds det ur anropet — samma id i klientens körning och serverns omkörning", async () => {
    mockPrisma.office.create.mockResolvedValue(BRANCH_OFFICE);
    await makeCaller("org-a", "ADMIN", true).addOffice({ name: "Göteborg" });
    const first = mockPrisma.office.create.mock.calls.at(-1)?.[0].data.id;
    await makeCaller("org-a", "ADMIN", true).addOffice({ name: "Göteborg" });
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(mockPrisma.office.create.mock.calls.at(-1)?.[0].data.id).toBe(first);
  });

  it("ett eget id: nekas i kön (även för admin) och för icke-admin direkt (FORBIDDEN)", async () => {
    await expect(makeCaller("org-a", "ADMIN", true).addOffice({ id: "o-x", name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(makeCaller("org-a", "LAWYER").addOffice({ id: "o-x", name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockPrisma.office.create).not.toHaveBeenCalled();
  });

  it("registrerar en filial (isMain: false) utan att påverka huvudkontor", async () => {
    mockPrisma.office.create.mockResolvedValue(BRANCH_OFFICE);

    const result = await makeCaller("org-a").addOffice({
      name: "Göteborg",
      address: "Avenyn 10, 411 36 Göteborg",
      phone: "031-987 65 43",
      email: "gbg@byrå.se",
      isMain: false,
    });

    expect(result.isMain).toBe(false);
    expect(result.name).toBe("Göteborg");
    // Since isMain is false, no demotion should happen
    expect(mockPrisma.office.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.office.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: "Göteborg",
          isMain: false,
          organizationId: "org-a",
        }),
      })
    );
  });

  it("defaultar isMain till false när det utelämnas", async () => {
    mockPrisma.office.create.mockResolvedValue(BRANCH_OFFICE);

    await makeCaller("org-a").addOffice({ name: "Malmö" });

    expect(mockPrisma.office.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.office.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: "Malmö", isMain: false }),
      })
    );
  });

  it("tilldelar alltid anropande användarens organizationId", async () => {
    mockPrisma.office.create.mockResolvedValue({ ...BRANCH_OFFICE, organizationId: "org-x" });

    await makeCaller("org-x").addOffice({ name: "Uppsala" });

    expect(mockPrisma.office.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organizationId: "org-x" }),
      })
    );
  });

  it("avvisar tomt namn", async () => {
    await expect(makeCaller().addOffice({ name: "" })).rejects.toThrow();
    expect(mockPrisma.office.create).not.toHaveBeenCalled();
  });
});

// ─── Full flow: main + branch ────────────────────────────────────

describe("organization — komplett flöde: registrera huvudkontor och filial", () => {
  it("registrerar först huvudkontor och sedan en filial", async () => {
    // Step 1: create main office (no existing offices → demotion affects 0 rows)
    mockPrisma.office.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.office.create.mockResolvedValueOnce(MAIN_OFFICE);

    const main = await makeCaller("org-a").addOffice({
      name: "Stockholm",
      address: "Storgatan 1, 111 23 Stockholm",
      isMain: true,
    });

    expect(main.isMain).toBe(true);
    expect(main.name).toBe("Stockholm");

    // Step 2: create branch office
    mockPrisma.office.create.mockResolvedValueOnce(BRANCH_OFFICE);

    const branch = await makeCaller("org-a").addOffice({
      name: "Göteborg",
      address: "Avenyn 10, 411 36 Göteborg",
      isMain: false,
    });

    expect(branch.isMain).toBe(false);
    expect(branch.name).toBe("Göteborg");

    // Step 3: listOffices should return both, main first
    mockPrisma.office.findMany.mockResolvedValue([MAIN_OFFICE, BRANCH_OFFICE]);
    const list = await makeCaller("org-a").listOffices();

    expect(list).toHaveLength(2);
    expect(list[0]!.isMain).toBe(true);
    expect(list[0]!.name).toBe("Stockholm");
    expect(list[1]!.isMain).toBe(false);
    expect(list[1]!.name).toBe("Göteborg");

    // Verify the query filters on org and orders by isMain desc, then name asc
    expect(mockPrisma.office.findMany).toHaveBeenCalledWith({
      where: { organizationId: "org-a" },
      orderBy: [{ isMain: "desc" }, { name: "asc" }],
    });
  });
});

// ─── updateOffice ────────────────────────────────────────────────

describe("organization.updateOffice", () => {
  it("uppdaterar ett kontor i anropande organisation", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(BRANCH_OFFICE);
    mockPrisma.office.update.mockResolvedValue({ ...BRANCH_OFFICE, phone: "031-000 00 00" });

    const result = await makeCaller("org-a").updateOffice({
      id: "off-branch",
      phone: "031-000 00 00",
    });

    expect(result.phone).toBe("031-000 00 00");
    expect(mockPrisma.office.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "off-branch" } })
    );
  });

  it("degraderar tidigare huvudkontor när en filial befordras", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(BRANCH_OFFICE);
    mockPrisma.office.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.office.update.mockResolvedValue({ ...BRANCH_OFFICE, isMain: true });

    await makeCaller("org-a").updateOffice({ id: "off-branch", isMain: true });

    expect(mockPrisma.office.updateMany).toHaveBeenCalledWith({
      where: { organizationId: "org-a", isMain: true },
      data: { isMain: false },
    });
  });

  it("kastar NOT_FOUND när kontor tillhör annan organisation", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(null);

    await expect(
      makeCaller("org-a").updateOffice({ id: "off-branch", name: "Hijacked" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mockPrisma.office.update).not.toHaveBeenCalled();
  });

  it("kastar NOT_FOUND när kontor inte existerar", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(null);

    await expect(
      makeCaller("org-a").updateOffice({ id: "off-ghost", name: "X" })
    ).rejects.toBeInstanceOf(TRPCError);
  });
});

// ─── deleteOffice ────────────────────────────────────────────────

describe("organization.deleteOffice", () => {
  it("tar bort ett kontor i anropande organisation", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(BRANCH_OFFICE);
    mockPrisma.office.delete.mockResolvedValue(BRANCH_OFFICE);

    await makeCaller("org-a").deleteOffice({ id: "off-branch" });

    expect(mockPrisma.office.delete).toHaveBeenCalledWith({ where: { id: "off-branch" } });
  });

  it("kastar NOT_FOUND vid borttagning från annan organisation", async () => {
    mockPrisma.office.findFirst.mockResolvedValue(null);

    await expect(makeCaller("org-a").deleteOffice({ id: "off-branch" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mockPrisma.office.delete).not.toHaveBeenCalled();
  });
});

// ─── getSettings / updateSettings ────────────────────────────────

describe("organization.getSettings", () => {
  it("returnerar org-inställningar för anropande användares org", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({
      id: "org-a",
      name: "Advokat AB",
      orgNumber: "556123-4567",
      address: "Storgatan 1",
      phone: "08-123 456 78",
      email: "info@byrå.se",
      bankgiro: "123-4567",
      website: "https://www.byra.se",
    });

    const result = await makeCaller("org-a").getSettings();

    expect(result.name).toBe("Advokat AB");
    expect(result.bankgiro).toBe("123-4567");
    // Webbplats, logga och sidfotsmärke (#1218) — saknade bilder blir null.
    expect(result.website).toBe("https://www.byra.se");
    expect(result.logo).toBeNull();
    expect(result.footerSeal).toBeNull();
    expect(result.hourlyRates).toEqual({}); // inga byråpriser satta (#1206)
    expect(mockPrisma.organization.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "org-a" } })
    );
  });
});

describe("organization.getSettings — timpriser", () => {
  it("returnerar byråns timpris per kategori (öre/h, #1206)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB", hourlyRates: { ARBETE: 250000, TIDSSPILLAN: 150000 } });
    const result = await makeCaller("org-a").getSettings();
    expect(result.hourlyRates).toEqual({ ARBETE: 250000, TIDSSPILLAN: 150000 });
  });
});

describe("organization — betalningsvillkor (#2265)", () => {
  it("getSettings: utan val → null; valt → dagarna (0 är ett värde)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB" });
    expect(await makeCaller("org-a").getSettings()).toMatchObject({ paymentTermDays: null });
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB", paymentTermDays: 0 });
    expect(await makeCaller("org-a").getSettings()).toMatchObject({ paymentTermDays: 0 });
  });

  it("updateSettings sparar dagarna och null går tillbaka till standard", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ paymentTermDays: 30 });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ paymentTermDays: 30 }) }),
    );
    await makeCaller("org-a").updateSettings({ paymentTermDays: null });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ paymentTermDays: null }) }),
    );
  });

  it.each([
    ["negativt", -1],
    ["decimaltal", 1.5],
    ["över 365", 366],
  ])("updateSettings nekar %s (BAD_REQUEST)", async (_label, paymentTermDays) => {
    await expect(makeCaller("org-a").updateSettings({ paymentTermDays })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });
});

describe("organization — trösklar för Bör faktureras (#1911)", () => {
  it("getSettings: inga sparade värden → null; sparade → värdena (0 är ett värde)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB" });
    expect(await makeCaller("org-a").getSettings()).toMatchObject({ unbilledThresholdOre: null, unbilledAgeDays: null });
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB", unbilledThresholdOre: 0, unbilledAgeDays: 30 });
    expect(await makeCaller("org-a").getSettings()).toMatchObject({ unbilledThresholdOre: 0, unbilledAgeDays: 30 });
  });

  it("updateSettings sparar värdena och null nollställer", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ unbilledThresholdOre: 1_000_000, unbilledAgeDays: 30 });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ unbilledThresholdOre: 1_000_000, unbilledAgeDays: 30 }) }),
    );
    await makeCaller("org-a").updateSettings({ unbilledThresholdOre: null, unbilledAgeDays: null });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ unbilledThresholdOre: null, unbilledAgeDays: null }) }),
    );
  });

  it("updateSettings utan fälten ändrar dem inte", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", unbilledThresholdOre: 5, unbilledAgeDays: 7 });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ bankgiro: "999-8888" });
    const data = (mockPrisma.organization.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect("unbilledThresholdOre" in data).toBe(false);
    expect("unbilledAgeDays" in data).toBe(false);
  });

  it.each([
    ["negativt belopp", { unbilledThresholdOre: -1 }],
    ["decimalbelopp", { unbilledThresholdOre: 1.5 }],
    ["belopp över int4", { unbilledThresholdOre: 2_147_483_648 }],
    ["negativ ålder", { unbilledAgeDays: -1 }],
    ["decimalålder", { unbilledAgeDays: 0.5 }],
    ["ålder över int4", { unbilledAgeDays: 2_147_483_648 }],
  ])("updateSettings nekar %s (BAD_REQUEST)", async (_label, patch) => {
    await expect(makeCaller("org-a").updateSettings(patch)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });
});

describe("organization.updateSettings", () => {
  it("ersätter hela kartan med byråns timpriser (öre/h) — en borttagen kategori försvinner", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ hourlyRates: { ARBETE: 250000, TIDSSPILLAN: 150000 } });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ hourlyRates: { ARBETE: 250000, TIDSSPILLAN: 150000 } }) }),
    );
    await makeCaller("org-a").updateSettings({ hourlyRates: { ARBETE: 250000 } });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ hourlyRates: { ARBETE: 250000 } }) }),
    );
  });

  it("sparar webbplats, logga och sidfotsmärke; null tar bort en bild (#1218)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ website: "https://www.byra.se", logo: TINY_PNG, footerSeal: null });
    expect(mockPrisma.organization.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ website: "https://www.byra.se", logo: TINY_PNG, footerSeal: null }) }),
    );
  });

  it("avvisar en bild som inte är PNG/JPEG-data-URL", async () => {
    await expect(makeCaller("org-a").updateSettings({ logo: "data:image/svg+xml;base64,PHN2Zz4=" })).rejects.toThrow();
  });

  it("avvisar en okänd kategori och ett negativt pris", async () => {
    await expect(makeCaller("org-a").updateSettings({ hourlyRates: { ADVOKATBEREDSKAP: 1 } as never })).rejects.toThrow();
    await expect(makeCaller("org-a").updateSettings({ hourlyRates: { ARBETE: -1 } })).rejects.toThrow();
  });

  it("uppdaterar bankgiro och övriga fält", async () => {
    // Repo.update läser nuvarande raden (version-bump) före skrivning.
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({
      id: "org-a",
      name: "Advokat AB",
      bankgiro: "999-8888",
    });

    await makeCaller("org-a").updateSettings({ bankgiro: "999-8888" });

    // objectContaining: repo lägger version/updatedAt utöver bankgiro.
    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "org-a" }, data: expect.objectContaining({ bankgiro: "999-8888" }) }),
    );
  });

  /**
   * Standardåtgärder (#956) — byråkonfiguration som ska vara identisk för alla.
   * Listan sparas som en enhet och normaliseras server-side, så en dubblett eller
   * en post med bara blanksteg inte hamnar i byråns lista.
   */
  it("normaliserar standardåtgärderna: trimmar, slänger tomma, dedupar på id", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a", name: "Advokat AB" });

    const atgard = (over: Record<string, unknown>) => ({
      id: "x", description: "Åtgärd", minutes: 30, kind: "ARBETE" as const,
      stage: "ANY" as const, paymentMethods: [], billable: true, active: true, ...over,
    });
    await makeCaller("org-a").updateSettings({
      standardAtgarder: [
        atgard({ id: "inledande", description: "  Inledande åtgärder  ", minutes: 30 }),
        atgard({ id: "tom", description: "   " }),
        atgard({ id: "inledande", description: "Inledande åtgärder", minutes: 45 }),
      ],
    });

    const data = mockPrisma.organization.update.mock.calls[0]![0].data as {
      standardAtgarder: Array<{ id: string; description: string; minutes: number }>;
    };
    expect(data.standardAtgarder).toHaveLength(1);
    expect(data.standardAtgarder[0]).toMatchObject({ id: "inledande", description: "Inledande åtgärder", minutes: 45 });
  });

  it("normaliserar ärendetyperna: trimmar, slänger tomma, dedupar, behåller ordningen", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a").updateSettings({ matterTypes: [" Övrigt ", "", "Bodelning", "Övrigt"] });
    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ matterTypes: ["Övrigt", "Bodelning"] }) }),
    );
  });

  it("avvisar en standardåtgärd med ogiltig tid (0 eller negativ)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a" });
    await expect(makeCaller("org-a").updateSettings({
      standardAtgarder: [{
        id: "noll", description: "Åtgärd utan tid", minutes: 0, kind: "ARBETE",
        stage: "ANY", paymentMethods: [], billable: true, active: true,
      }],
    })).rejects.toThrow();
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });
});

/**
 * Behörighet (#1370): byråns uppgifter, kontor och uppläggning av byråer är
 * admin-only. En medlem får bara ändra byråns egna dokumenttyper, och får skicka
 * hela formuläret så länge övriga fält är oförändrade.
 */
describe("organization — behörighet för icke-admin (#1370)", () => {
  const CURRENT = {
    id: "org-a", name: "Advokat AB", address: "Storgatan 1", website: "https://byra.se",
    bankgiro: "123-4567", hourlyRates: { ARBETE: 250000, TIDSSPILLAN: 150000 },
  };

  it.each(["LAWYER", "ASSISTANT"] as const)("%s: addOffice, updateOffice och deleteOffice nekas (FORBIDDEN) utan skrivning", async (role) => {
    const caller = makeCaller("org-a", role);
    mockPrisma.office.findFirst.mockResolvedValue(MAIN_OFFICE);
    await expect(caller.addOffice({ name: "Filial", isMain: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.updateOffice({ id: "off-main", name: "Kapat" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.deleteOffice({ id: "off-main" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockPrisma.office.create).not.toHaveBeenCalled();
    expect(mockPrisma.office.update).not.toHaveBeenCalled();
    expect(mockPrisma.office.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.office.delete).not.toHaveBeenCalled();
  });

  it("LAWYER: create (uppläggning av en byrå) nekas", async () => {
    await expect(makeCaller("org-a", "LAWYER").create({ id: "00000000-0000-7000-8000-000000000001", name: "Ny byrå" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it("ADMIN: create lägger upp byrån", async () => {
    mockPrisma.organization.create.mockResolvedValue({ id: "org-new", name: "Ny byrå" });
    await makeCaller("org-a", "ADMIN").create({ id: "00000000-0000-7000-8000-000000000001", name: "Ny byrå" });
    expect(mockPrisma.organization.create).toHaveBeenCalled();
  });

  it("ADMIN: create ger byrån standardtyperna för offentligt uppdrag, alla markerade (#2325)", async () => {
    const all = ["Offentlig försvarare", "Målsägandebiträde", "Förvaltarskap", "Särskild företrädare"];
    mockPrisma.organization.create.mockResolvedValue({ id: "org-new", name: "Ny byrå" });
    await makeCaller("org-a", "ADMIN").create({ id: "00000000-0000-7000-8000-000000000001", name: "Ny byrå" });
    expect(mockPrisma.organization.create.mock.calls.at(-1)?.[0].data).toMatchObject({
      name: "Ny byrå", matterTypes: all, publicAssignmentMatterTypes: all,
    });
  });

  it.each([
    ["byrånamnet", { name: "Kapad AB" }],
    ["adressen", { address: "Annan väg 2" }],
    ["telefon", { phone: "070-000 00 00" }],
    ["e-post", { email: "kapad@example.se" }],
    ["webbplatsen", { website: "https://kapad.se" }],
    ["logotypen", { logo: TINY_PNG }],
    ["sidfotsmärket", { footerSeal: TINY_PNG }],
    ["bankgirot", { bankgiro: "999-9999" }],
    ["organisationsnumret", { orgNumber: "556999-9999" }],
    ["timpriserna", { hourlyRates: { ARBETE: 1 } }],
    ["aconto-gränsen", { accontoThresholdOre: 1 }],
    ["beloppet för Bör faktureras", { unbilledThresholdOre: 1 }],
    ["åldern för Bör faktureras", { unbilledAgeDays: 1 }],
    ["betalningsvillkoret", { paymentTermDays: 30 }],
    ["standardåtgärderna", { standardAtgarder: [] as never[] }],
    ["reseplatserna", { travelPlaces: [{ id: "p", name: "Exempelby", keywords: ["exempelby"], minutes: 60, mil: 4, text: null }] }],
    ["ärendetyperna", { matterTypes: ["Bodelning"] }],
    ["offentligt uppdrag", { publicAssignmentMatterTypes: ["Bodelning"] }],
  ])("LAWYER: ändring av %s nekas (FORBIDDEN) och inget skrivs", async (_label, patch) => {
    mockPrisma.organization.findFirst.mockResolvedValue({ ...CURRENT, standardAtgarder: [{ id: "x" }] });
    await expect(makeCaller("org-a", "LAWYER").updateSettings(patch)).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringMatching(/Endast administratörer/) });
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it("LAWYER: byråns egna dokumenttyper sparas, även när formulärets övriga fält skickas oförändrade", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue(CURRENT);
    mockPrisma.organization.update.mockResolvedValue(CURRENT);
    await makeCaller("org-a", "LAWYER").updateSettings({
      documentKinds: ["Sekretess", "Avtal"], name: "Advokat AB", address: "Storgatan 1", website: "https://byra.se", bankgiro: "123-4567",
      // Samma karta i annan nyckelordning är oförändrad.
      hourlyRates: { TIDSSPILLAN: 150000, ARBETE: 250000 },
      // Tomt fält och saknat räknas lika.
      phone: "",
    });
    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      // Avtal är inbyggd och hör inte till byråns egna; taggfältet töms (ADR 0038).
      expect.objectContaining({ data: expect.objectContaining({ documentKinds: ["Sekretess"], documentTags: [] }) }),
    );
  });

  it("LAWYER: tom timpriskarta mot en byrå utan timpriser räknas som oförändrad", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB" });
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
    await makeCaller("org-a", "LAWYER").updateSettings({ hourlyRates: {}, documentTags: [] });
    expect(mockPrisma.organization.update).toHaveBeenCalled();
  });
});

/**
 * Offentligt uppdrag per ärendetyp (#1638): hela listan ersätts, normaliseras
 * som ärendetyperna och begränsas till byråns ärendetyper. "Aldrig satt"
 * (`null`) skiljs från tom lista.
 */
describe("organization — offentligt uppdrag (#1638)", () => {
  const ORG = { id: "org-a", name: "Advokat AB", matterTypes: ["Offentlig försvarare", "Bodelning", "Målsägandebiträde"] };
  const lastData = (): Record<string, unknown> =>
    (mockPrisma.organization.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;

  beforeEach(() => {
    mockPrisma.organization.update.mockResolvedValue({ id: "org-a" });
  });

  it("getSettings: aldrig satt → null; satt → listan", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue(ORG);
    expect((await makeCaller("org-a").getSettings()).publicAssignmentMatterTypes).toBeNull();
    mockPrisma.organization.findFirst.mockResolvedValue({ ...ORG, publicAssignmentMatterTypes: ["Bodelning"] });
    expect((await makeCaller("org-a").getSettings()).publicAssignmentMatterTypes).toEqual(["Bodelning"]);
    mockPrisma.organization.findFirst.mockResolvedValue({ ...ORG, publicAssignmentMatterTypes: [] });
    expect((await makeCaller("org-a").getSettings()).publicAssignmentMatterTypes).toEqual([]);
  });

  it("updateSettings: trimmar, slänger tomma, dedupar och släpper namn som inte är byråns ärendetyper", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue(ORG);
    await makeCaller("org-a").updateSettings({
      publicAssignmentMatterTypes: [" Offentlig försvarare ", "", "Okänd typ", "Målsägandebiträde", "Offentlig försvarare"],
    });
    expect(lastData()).toMatchObject({ publicAssignmentMatterTypes: ["Offentlig försvarare", "Målsägandebiträde"] });
  });

  it("updateSettings: en tom lista sparas som tom lista (inte aldrig satt)", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ ...ORG, publicAssignmentMatterTypes: ["Bodelning"] });
    await makeCaller("org-a").updateSettings({ publicAssignmentMatterTypes: [] });
    expect(lastData()).toMatchObject({ publicAssignmentMatterTypes: [] });
  });

  it("updateSettings: ärendetyperna i samma anrop avgör vilka namn som får markeras", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue(ORG);
    await makeCaller("org-a").updateSettings({ matterTypes: ["Ny typ ", "Bodelning"], publicAssignmentMatterTypes: ["Ny typ", "Offentlig försvarare"] });
    expect(lastData()).toMatchObject({ matterTypes: ["Ny typ", "Bodelning"], publicAssignmentMatterTypes: ["Ny typ"] });
  });

  it("updateSettings: en borttagen ärendetyp försvinner också ur den sparade markeringen", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ ...ORG, publicAssignmentMatterTypes: ["Offentlig försvarare", "Målsägandebiträde"] });
    await makeCaller("org-a").updateSettings({ matterTypes: ["Bodelning", "Målsägandebiträde"] });
    expect(lastData()).toMatchObject({ publicAssignmentMatterTypes: ["Målsägandebiträde"] });
  });

  it("updateSettings: ändrade ärendetyper lämnar en aldrig satt markering orörd", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue(ORG);
    await makeCaller("org-a").updateSettings({ matterTypes: ["Bodelning"] });
    expect(lastData()).not.toHaveProperty("publicAssignmentMatterTypes");
  });

  it("updateSettings: utan ärendetyper hos byrån kan inget markeras", async () => {
    mockPrisma.organization.findFirst.mockResolvedValue({ id: "org-a", name: "Advokat AB" });
    await makeCaller("org-a").updateSettings({ publicAssignmentMatterTypes: ["Bodelning"] });
    expect(lastData()).toMatchObject({ publicAssignmentMatterTypes: [] });
  });
});
