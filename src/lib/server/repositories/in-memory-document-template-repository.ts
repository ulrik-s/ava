/**
 * In-memory `DocumentTemplateRepository` (ADR 0020) — browser/offline-impl.
 */

import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";
import type { DocumentTemplateId, OrganizationId } from "@/lib/shared/schemas/ids";
import type { DocumentTemplate } from "@/lib/shared/schemas/misc";
import type { IDataStore } from "../data-store/IDataStore";
import type {
  DocumentTemplateListRow, DocumentTemplateRepository, DocumentTemplateRow,
} from "./document-template-repository";
import { InMemoryRepository } from "./in-memory-repository";

export type DocumentTemplateRepoSource = Pick<IDataStore, "documentTemplates">;

export class InMemoryDocumentTemplateRepository
  extends InMemoryRepository<DocumentTemplate>
  implements DocumentTemplateRepository {
  constructor(private readonly source: DocumentTemplateRepoSource, now?: () => Date) {
    super(source.documentTemplates, now ?? (() => new Date()));
  }

  async listForOrg(organizationId: OrganizationId): Promise<DocumentTemplateListRow[]> {
    const rows = await this.source.documentTemplates.findMany({
      where: { organizationId },
      select: {
        id: true, name: true, description: true, category: true,
        engineKey: true, basedOnVersion: true, markup: true,
        createdAt: true, updatedAt: true, createdBy: { select: { name: true } },
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    });
    return rows.map((r): DocumentTemplateListRow => ({
      id: r.id,
      name: r.name,
      description: r.description ?? null,
      category: r.category ?? null,
      engineKey: r.engineKey ?? null,
      basedOnVersion: r.basedOnVersion ?? null,
      markup: r.markup ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt ?? null,
      createdBy: (r.createdBy ?? null) as { name: string } | null,
    }));
  }

  async getByIdInOrg(id: DocumentTemplateId, organizationId: OrganizationId): Promise<DocumentTemplateRow | null> {
    return this.findOneInOrg({ id, organizationId });
  }

  async getByEngineKeyInOrg(key: DocumentEngineKey, organizationId: OrganizationId): Promise<DocumentTemplateRow | null> {
    return this.findOneInOrg({ engineKey: key, organizationId });
  }

  /** En mall i byrån som matchar `where`, inte raderad, med skaparens namn. */
  private async findOneInOrg(where: Partial<DocumentTemplate>): Promise<DocumentTemplateRow | null> {
    const row = (await this.delegate.findFirst({
      where,
      include: { createdBy: { select: { name: true } } },
    })) as DocumentTemplateRow | null;
    return row && !(row as { deletedAt?: unknown }).deletedAt ? row : null;
  }
}
