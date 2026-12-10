/**
 * Uppstartsfyllning (#2410, ADR 0042, tillägget 2026-12-08, beslut 4):
 * byråernas dokumentmallar i HTML görs om till layoutspråket.
 *
 * För varje levande mall utan `engineKey` och utan `markup` (HTML) i byrån:
 * går den att göra om med `layoutTemplateFromHtml` skapas en **ny** rad i
 * layoutspråket (uuid, samma namn, beskrivning, kategori och skapare,
 * `markup = LAYOUT`) och den gamla raden mjukraderas, i en transaktion. Mallen
 * skrivs alltså aldrig över, och originalet finns kvar i databasen. Går den
 * inte att göra om lämnas den orörd; Dokumentmallar visar orsaken.
 *
 * Idempotent: en omgjord mall är raderad, och den nya har `markup`. Motormallar
 * och raderade rader rörs inte. Skrivningarna går genom repona (change_log,
 * ADR 0017/0020), så klienterna hämtar ändringen vid nästa pull. Loggar bara
 * antal och id, aldrig mallens namn eller innehåll.
 */

import { layoutTemplateFromHtml } from "@/lib/shared/documents/html-template-to-layout";
import { templateMarkup } from "@/lib/shared/documents/template-source";
import { asId, type DocumentTemplateId, type OrganizationId } from "@/lib/shared/schemas/ids";
import { uuidv7 } from "@/lib/shared/uuid";
import type { Repositories } from "../repositories/repositories";
import { attempt } from "./backfill-attempt";

/** Resultatet: omgjorda mallar, de som står kvar i HTML, och fel. */
export interface LayoutTemplatesBackfillResult {
  converted: number;
  leftInHtml: number;
  failed: number;
}

/** Vad som hände med en mall: omgjord, kvar i HTML, eller borta (raderad under tiden). */
type Outcome = "converted" | "leftInHtml" | "gone";

/** Gör om en mall; en som inte går att göra om lämnas orörd. */
async function convertOne(repos: Repositories, orgId: OrganizationId, id: DocumentTemplateId): Promise<Outcome> {
  const template = await repos.documentTemplates.getByIdInOrg(id, orgId);
  if (!template) return "gone";
  const conversion = layoutTemplateFromHtml(template.name, template.content);
  if (!conversion.ok) return "leftInHtml";
  await repos.transaction(async (tx) => {
    await tx.documentTemplates.create({
      id: asId<"DocumentTemplateId">(uuidv7()),
      name: template.name, description: template.description, category: template.category,
      content: conversion.markup, markup: "LAYOUT",
      organizationId: template.organizationId, createdById: template.createdById,
    });
    await tx.documentTemplates.softDelete(template.id);
  });
  return "converted";
}

/** En byrå: gör om dess HTML-mallar. */
async function backfillOrganization(
  repos: Repositories, orgId: OrganizationId, result: LayoutTemplatesBackfillResult, onError: (m: string) => void,
): Promise<void> {
  const list = await attempt(result, `byrå ${orgId}`, () => repos.documentTemplates.listForOrg(orgId), [], onError);
  const html = list.filter((t) => !t.engineKey && templateMarkup(t) === "HTML");
  for (const t of html) {
    const outcome = await attempt<Outcome>(result, `mall ${t.id}`, () => convertOne(repos, orgId, t.id), "gone", onError);
    if (outcome !== "gone") result[outcome]++;
  }
}

/** Gör om byråernas dokumentmallar i HTML till layoutspråket. Kastar aldrig. */
export async function backfillLayoutTemplates(
  repos: Repositories, organizationIds: readonly OrganizationId[], onError: (message: string) => void,
): Promise<LayoutTemplatesBackfillResult> {
  const result: LayoutTemplatesBackfillResult = { converted: 0, leftInHtml: 0, failed: 0 };
  for (const orgId of organizationIds) await backfillOrganization(repos, orgId, result, onError);
  return result;
}
