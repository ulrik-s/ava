/**
 * Drizzle `DocumentTemplateRepository` (ADR 0020) — server-impl. Left-joinar
 * skaparen (users) för namn.
 */

import { and, asc, eq, isNull, type SQL } from "drizzle-orm";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";
import type { DocumentTemplateId, OrganizationId } from "@/lib/shared/schemas/ids";
import type { DocumentTemplate } from "@/lib/shared/schemas/misc";
import { documentTemplates, users } from "../db/schema";
import { swedishOrder } from "../db/swedish-order";
import type { AppDb } from "../db/types";
import type {
  DocumentTemplateListRow, DocumentTemplateRepository, DocumentTemplateRow,
} from "./document-template-repository";
import { DrizzleRepository, versionedTable } from "./drizzle-repository";

export class DrizzleDocumentTemplateRepository
  extends DrizzleRepository<DocumentTemplate>
  implements DocumentTemplateRepository {
  constructor(db: AppDb, now: () => Date = () => new Date()) {
    super(db, versionedTable(documentTemplates), now);
  }

  async listForOrg(organizationId: OrganizationId): Promise<DocumentTemplateListRow[]> {
    const rows = await this.db
      .select({
        id: documentTemplates.id, name: documentTemplates.name,
        description: documentTemplates.description, category: documentTemplates.category,
        engineKey: documentTemplates.engineKey, basedOnVersion: documentTemplates.basedOnVersion,
        markup: documentTemplates.markup,
        createdAt: documentTemplates.createdAt, updatedAt: documentTemplates.updatedAt,
        cbName: users.name,
      })
      .from(documentTemplates)
      .leftJoin(users, eq(documentTemplates.createdById, users.id))
      .where(and(eq(documentTemplates.organizationId, organizationId), isNull(documentTemplates.deletedAt)))
      .orderBy(asc(swedishOrder(documentTemplates.category)), asc(swedishOrder(documentTemplates.name)));
    return rows.map((r): DocumentTemplateListRow => ({
      id: r.id, name: r.name,
      description: r.description ?? null, category: r.category ?? null,
      engineKey: r.engineKey ?? null, basedOnVersion: r.basedOnVersion ?? null,
      markup: r.markup ?? null,
      createdAt: r.createdAt, updatedAt: r.updatedAt ?? null,
      createdBy: r.cbName ? { name: r.cbName } : null,
    }));
  }

  async getByIdInOrg(id: DocumentTemplateId, organizationId: OrganizationId): Promise<DocumentTemplateRow | null> {
    return this.findOneInOrg(eq(documentTemplates.id, id), organizationId);
  }

  async getByEngineKeyInOrg(key: DocumentEngineKey, organizationId: OrganizationId): Promise<DocumentTemplateRow | null> {
    return this.findOneInOrg(eq(documentTemplates.engineKey, key), organizationId);
  }

  /** En mall i byrån som matchar `match`, inte raderad, med skaparens namn. */
  private async findOneInOrg(match: SQL, organizationId: OrganizationId): Promise<DocumentTemplateRow | null> {
    const rows = await this.db
      .select({ tpl: documentTemplates, cbName: users.name }).from(documentTemplates)
      .leftJoin(users, eq(documentTemplates.createdById, users.id))
      .where(and(match, eq(documentTemplates.organizationId, organizationId), isNull(documentTemplates.deletedAt)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return { ...row.tpl, createdBy: row.cbName ? { name: row.cbName } : null };
  }
}
