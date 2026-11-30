import { TRPCError } from "@trpc/server";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { documentTemplateRouter } from "@/lib/server/routers/documentTemplate";
import { dataStoreFromMockPrisma, reposFromMockDataStore } from "../helpers/mock-data-store";

// ─── Helpers ─────────────────────────────────────────────────────

/** Build a caller with a given org context. */
function makeCaller(orgId = "org-a", role: "ADMIN" | "LAWYER" | "ASSISTANT" = "ADMIN") {
  const dataStore = dataStoreFromMockPrisma(mockPrisma);
  const ctx = {
    user: { id: "user-1", email: "a@b.com", name: "Test", role, organizationId: orgId },
    prisma: mockPrisma, dataStore,
    repos: reposFromMockDataStore(dataStore),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return documentTemplateRouter.createCaller(ctx as any);
}

const TEMPLATE_A = {
  id: "tpl-1",
  name: "Uppdragsavtal",
  description: "Standardavtal",
  category: "Avtal",
  content: "<h1>{{matter.title}}</h1>",
  organizationId: "org-a",
  createdById: "user-1",
  createdAt: new Date("2024-01-01"),
  updatedAt: new Date("2024-01-01"),
  createdBy: { name: "Test" },
};

const mockPrisma = {
  documentTemplate: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── list ─────────────────────────────────────────────────────────

describe("documentTemplate.list", () => {
  it("returns templates scoped to the caller's organisation", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([TEMPLATE_A]);
    const result = await makeCaller("org-a").list();
    expect(result).toHaveLength(1);
    expect(result[0]!.name).toBe("Uppdragsavtal");
  });

  it("queries with the correct organizationId filter", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([]);
    await makeCaller("org-x").list();
    expect(mockPrisma.documentTemplate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: "org-x" } })
    );
  });

  it("orders results by category then name", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([]);
    await makeCaller().list();
    expect(mockPrisma.documentTemplate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ category: "asc" }, { name: "asc" }],
      })
    );
  });

  it("returns an empty array when no templates exist", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([]);
    const result = await makeCaller().list();
    expect(result).toEqual([]);
  });
});

// ─── getById ─────────────────────────────────────────────────────

describe("documentTemplate.getById", () => {
  it("returns the template when it belongs to the caller's org", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(TEMPLATE_A);
    const result = await makeCaller("org-a").getById({ id: "tpl-1" });
    expect(result.id).toBe("tpl-1");
    expect(result.content).toBe("<h1>{{matter.title}}</h1>");
  });

  it("throws NOT_FOUND when template doesn't exist", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(makeCaller().getById({ id: "tpl-999" })).rejects.toThrow(TRPCError);
  });

  it("throws NOT_FOUND when template belongs to a different org", async () => {
    // getByIdInOrg org-scopar via where → annan org ger ingen träff (null).
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(makeCaller("org-a").getById({ id: "tpl-1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

// ─── create ──────────────────────────────────────────────────────

describe("documentTemplate.create", () => {
  it("creates a template in the caller's org", async () => {
    mockPrisma.documentTemplate.create.mockResolvedValue(TEMPLATE_A);
    await makeCaller("org-a").create({
      name: "Uppdragsavtal",
      content: "<h1>{{matter.title}}</h1>",
    });
    expect(mockPrisma.documentTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-a",
          createdById: "user-1",
          name: "Uppdragsavtal",
        }),
      })
    );
  });

  it("stores optional category and description", async () => {
    mockPrisma.documentTemplate.create.mockResolvedValue(TEMPLATE_A);
    await makeCaller().create({
      name: "Test",
      content: "<p>test</p>",
      category: "Avtal",
      description: "Kort beskrivning",
    });
    expect(mockPrisma.documentTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ category: "Avtal", description: "Kort beskrivning" }),
      })
    );
  });

  it("rejects empty name", async () => {
    await expect(
      makeCaller().create({ name: "", content: "<p>x</p>" })
    ).rejects.toThrow();
  });

  it("rejects empty content", async () => {
    await expect(
      makeCaller().create({ name: "Test", content: "" })
    ).rejects.toThrow();
  });
});

// ─── update ──────────────────────────────────────────────────────

describe("documentTemplate.update", () => {
  it("updates a template that belongs to the caller's org", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue({ organizationId: "org-a" });
    mockPrisma.documentTemplate.update.mockResolvedValue({ ...TEMPLATE_A, name: "Nytt namn" });

    const result = await makeCaller("org-a").update({ id: "tpl-1", name: "Nytt namn" });
    expect(result.name).toBe("Nytt namn");
    expect(mockPrisma.documentTemplate.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "tpl-1" } })
    );
  });

  it("throws NOT_FOUND when updating a template from another org", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(
      makeCaller("org-a").update({ id: "tpl-1", name: "Hacked" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mockPrisma.documentTemplate.update).not.toHaveBeenCalled();
  });

  it("throws NOT_FOUND when template does not exist", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(
      makeCaller().update({ id: "tpl-999", name: "Ghost" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

// ─── delete ──────────────────────────────────────────────────────

describe("documentTemplate.delete", () => {
  it("deletes a template that belongs to the caller's org", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue({ organizationId: "org-a" });
    mockPrisma.documentTemplate.delete.mockResolvedValue(TEMPLATE_A);

    await makeCaller("org-a").delete({ id: "tpl-1" });
    expect(mockPrisma.documentTemplate.delete).toHaveBeenCalledWith({ where: { id: "tpl-1" } });
  });

  it("throws NOT_FOUND when trying to delete from another org", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(makeCaller("org-a").delete({ id: "tpl-1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(mockPrisma.documentTemplate.delete).not.toHaveBeenCalled();
  });

  it("throws NOT_FOUND when template does not exist", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    await expect(makeCaller().delete({ id: "tpl-999" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

/** Mallarna blir byråns dokument — bara admin skapar, ändrar och tar bort (#1370). */
describe("documentTemplate — behörighet för icke-admin (#1370)", () => {
  it.each(["LAWYER", "ASSISTANT"] as const)("%s: create, update och delete nekas (FORBIDDEN) utan skrivning", async (role) => {
    const caller = makeCaller("org-a", role);
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(TEMPLATE_A);
    await expect(caller.create({ name: "Fullmakt", content: "…" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.update({ id: "tpl-1", name: "Kapad" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.delete({ id: "tpl-1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockPrisma.documentTemplate.create).not.toHaveBeenCalled();
    expect(mockPrisma.documentTemplate.update).not.toHaveBeenCalled();
    expect(mockPrisma.documentTemplate.delete).not.toHaveBeenCalled();
  });

  it("LAWYER: läsning är fortfarande tillåten", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([TEMPLATE_A]);
    expect(await makeCaller("org-a", "LAWYER").list()).toHaveLength(1);
  });
});

// ─── Mallens sort (#2312) ────────────────────────────────────────

const FAKTURA_TEMPLATE = { ...TEMPLATE_A, id: "tpl-f", engineKey: "FAKTURA", basedOnVersion: 1 };

describe("documentTemplate.forEngineKey (#2312)", () => {
  it.each(["ADMIN", "LAWYER", "ASSISTANT"] as const)("%s läser byråns mall, avgränsad till byrån", async (role) => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(FAKTURA_TEMPLATE);
    expect(await makeCaller("org-a", role).forEngineKey({ key: "FAKTURA" })).toMatchObject({ id: "tpl-f", content: TEMPLATE_A.content });
    expect(mockPrisma.documentTemplate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { engineKey: "FAKTURA", organizationId: "org-a" } }),
    );
  });

  it("null när byrån saknar mall (eller bara en annan byrå har en)", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    expect(await makeCaller("org-b", "LAWYER").forEngineKey({ key: "FAKTURA" })).toBeNull();
  });

  it("null för en mjukt raderad mall", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue({ ...FAKTURA_TEMPLATE, deletedAt: new Date() });
    expect(await makeCaller().forEngineKey({ key: "FAKTURA" })).toBeNull();
  });

  it("okänd sort nekas", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(makeCaller().forEngineKey({ key: "BREV" as any })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("documentTemplate.create med sort (#2312)", () => {
  it("admin skapar byråns mall med sort och standardversion", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    mockPrisma.documentTemplate.create.mockResolvedValue(FAKTURA_TEMPLATE);
    await makeCaller("org-a").create({ name: "Faktura", content: "<document/>", engineKey: "FAKTURA", basedOnVersion: 1 });
    expect(mockPrisma.documentTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ engineKey: "FAKTURA", basedOnVersion: 1, organizationId: "org-a" }) }),
    );
  });

  it("CONFLICT när byrån redan har en mall av samma sort", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(FAKTURA_TEMPLATE);
    await expect(
      makeCaller("org-a").create({ name: "Faktura 2", content: "<document/>", engineKey: "FAKTURA", basedOnVersion: 1 }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mockPrisma.documentTemplate.create).not.toHaveBeenCalled();
  });

  it.each([
    { engineKey: "FAKTURA" as const },
    { basedOnVersion: 1 },
  ])("bara en av engineKey/basedOnVersion ger BAD_REQUEST (%o)", async (fields) => {
    await expect(makeCaller().create({ name: "Faktura", content: "<document/>", ...fields })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mockPrisma.documentTemplate.create).not.toHaveBeenCalled();
  });

  it("utan sort slås ingen befintlig mall upp", async () => {
    mockPrisma.documentTemplate.create.mockResolvedValue(TEMPLATE_A);
    await makeCaller().create({ name: "Fullmakt", content: "<p/>" });
    expect(mockPrisma.documentTemplate.findFirst).not.toHaveBeenCalled();
  });

  it("LAWYER får inte skapa en mall med sort", async () => {
    await expect(
      makeCaller("org-a", "LAWYER").create({ name: "Faktura", content: "<document/>", engineKey: "FAKTURA", basedOnVersion: 1 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("update tar inte emot sort eller standardversion", async () => {
    mockPrisma.documentTemplate.findFirst.mockResolvedValue(TEMPLATE_A);
    mockPrisma.documentTemplate.update.mockResolvedValue(TEMPLATE_A);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await makeCaller().update({ id: "tpl-1", name: "Nytt", engineKey: "FAKTURA", basedOnVersion: 3 } as any);
    const [[arg]] = mockPrisma.documentTemplate.update.mock.calls as [[{ data: Record<string, unknown> }]];
    expect(arg.data).not.toHaveProperty("engineKey");
    expect(arg.data).not.toHaveProperty("basedOnVersion");
  });
});

describe("documentTemplate.list med sort (#2312)", () => {
  it("listan väljer sort och standardversion", async () => {
    mockPrisma.documentTemplate.findMany.mockResolvedValue([FAKTURA_TEMPLATE]);
    expect(await makeCaller().list()).toEqual([expect.objectContaining({ engineKey: "FAKTURA", basedOnVersion: 1 })]);
    expect(mockPrisma.documentTemplate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ engineKey: true, basedOnVersion: true }) }),
    );
  });
});
