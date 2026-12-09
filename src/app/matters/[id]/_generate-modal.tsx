"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileDown } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import type { MatterDocumentFormat } from "@/lib/client/documents/generate-matter-documents";
import { labelForMatterRole } from "@/lib/client/labels";
import { useTRPC } from "@/lib/client/trpc";
import { templateMarkup } from "@/lib/shared/documents/template-source";
import type { MatterRole } from "@/lib/shared/schemas/enums";
import { asId, type ContactId, type MatterId } from "@/lib/shared/schemas/ids";

type Contact = { id: string; name: string; email?: string | null; phone?: string | null };
type MatterContact = { id: string; role: MatterRole; contact: Contact };

interface Props {
  matterId: MatterId;
  contacts: MatterContact[];
  onClose: () => void;
}

export function GenerateModal({ matterId, contacts, onClose }: Props) {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const templates = useQuery(t.documentTemplate.list.queryOptions());
  const matter = useQuery(t.matter.getById.queryOptions({ id: matterId }));
  const org = useQuery(t.organization.getSettings.queryOptions());
  const offices = useQuery(t.organization.listOffices.queryOptions());
  const me = useQuery(t.user.current.queryOptions());
  const register = useMutation(t.document.register.mutationOptions());
  const [generateTemplateId, setGenerateTemplateId] = useState("");
  const [generateFormat, setGenerateFormat] = useState<MatterDocumentFormat>("docx");
  const [generateRecipientIds, setGenerateRecipientIds] = useState<ContactId[]>([]);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const generateTemplateFieldId = useId();
  const choices = templateChoices(templates.data);

  const toggleRecipient = (contactId: ContactId) => {
    setGenerateRecipientIds((prev) =>
      prev.includes(contactId) ? prev.filter((x) => x !== contactId) : [...prev, contactId]
    );
  };

  const handleGenerate = async () => {
    if (!generateTemplateId) return;
    setGenerating(true);
    setGenerateError(null);
    try {
      if (!matter.data) throw new Error("Ärendedata kunde inte laddas.");
      const template = await queryClient.query(t.documentTemplate.getById.queryOptions({ id: asId<"DocumentTemplateId">(generateTemplateId) }));
      const { generateMatterDocuments } = await import("@/lib/client/documents/generate-matter-documents");
      await generateMatterDocuments({
        template, format: generateFormat, recipientIds: generateRecipientIds, matterId, register,
        data: { matter: matter.data, organization: org.data, offices: offices.data, user: me.data },
      });
      void queryClient.invalidateQueries(t.document.tree.queryFilter({ matterId }));
      onClose();
    } catch (e) {
      setGenerateError(e instanceof Error ? e.message : "Okänt fel");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="bg-white rounded-xl shadow-xl p-6 max-w-md w-full mx-4">
        <h3 className="font-semibold text-gray-900 mb-4">Skapa nytt dokument</h3>

        <div className="space-y-4">
          <TemplateSelector
            id={generateTemplateFieldId}
            isLoading={templates.isLoading}
            templates={choices?.selectable}
            value={generateTemplateId}
            onChange={setGenerateTemplateId}
          />
          <HtmlTemplatesNote count={choices?.htmlCount ?? 0} />

          <RecipientPicker
            contacts={contacts}
            selectedIds={generateRecipientIds}
            onToggle={toggleRecipient}
          />

          <FormatPicker value={generateFormat} onChange={setGenerateFormat} />

          {generateError && <p className="text-sm text-red-600">{generateError}</p>}
        </div>

        <div className="flex gap-2 justify-end mt-6">
          <button
            onClick={onClose}
            disabled={generating}
            className="px-3 py-1.5 text-sm border border-gray-300 rounded hover:bg-gray-50"
          >
            Avbryt
          </button>
          <button
            onClick={() => void handleGenerate()}
            disabled={!generateTemplateId || generating}
            className="flex items-center gap-1.5 px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileDown size={14} />
            {generating ? "Skapar…" : "Skapa"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** En mall i väljaren. */
type TemplateChoice = { id: string; name: string; category: string | null };

/** En rad ur `documentTemplate.list`, så långt dialogen läser den. */
type ListedTemplate = TemplateChoice & Parameters<typeof templateMarkup>[0];

/**
 * Ärendedokumenten som går att välja: de i layoutspråket (#2410). Motormallarna
 * står inte med, och en mall som fortfarande är HTML räknas i stället.
 */
function templateChoices(list: readonly ListedTemplate[] | undefined): { selectable: TemplateChoice[]; htmlCount: number } | undefined {
  if (!list) return undefined;
  const documents = list.filter((t) => !t.engineKey);
  const selectable = documents.filter((t) => templateMarkup(t) === "LAYOUT");
  return {
    selectable: selectable.map((t) => ({ id: t.id, name: t.name, category: t.category ?? null })),
    htmlCount: documents.length - selectable.length,
  };
}

/** "N mallar är skrivna i HTML …" under väljaren, bara när det finns någon. */
function HtmlTemplatesNote({ count }: { count: number }) {
  if (count === 0) return null;
  const text = count === 1 ? "1 mall är skriven" : `${count} mallar är skrivna`;
  return <p className="-mt-2 text-xs text-amber-700">{text} i HTML och behöver skrivas om i Dokumentmallar.</p>;
}

function TemplateSelector({
  id,
  isLoading,
  templates,
  value,
  onChange,
}: {
  id: string;
  isLoading: boolean;
  templates: Array<{ id: string; name: string; category: string | null }> | undefined;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-700 mb-1">Mall</label>
      {isLoading ? (
        <p className="text-sm text-gray-400">Laddar mallar…</p>
      ) : templates?.length === 0 ? (
        <p className="text-sm text-gray-500">
          Inga mallar skapade.{" "}
          <Link href="/templates/new" className="text-blue-600 hover:underline">
            Skapa en mall
          </Link>
        </p>
      ) : (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          <option value="">Välj mall…</option>
          {templates?.map((t) => (
            <option key={t.id} value={t.id}>
              {t.category ? `${t.category} – ` : ""}{t.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function RecipientPicker({
  contacts,
  selectedIds,
  onToggle,
}: {
  contacts: MatterContact[];
  selectedIds: ContactId[];
  onToggle: (id: ContactId) => void;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-700 mb-1">
        Mottagare ({selectedIds.length})
        <span className="ml-1 font-normal text-gray-500">
          — lämna tomt för ett generellt dokument, eller välj flera för att generera ett dokument per mottagare
        </span>
      </label>
      {contacts.length === 0 ? (
        <p className="text-xs text-gray-400">Inga parter kopplade till ärendet.</p>
      ) : (
        <div className="max-h-40 overflow-y-auto border border-gray-200 rounded divide-y divide-gray-100">
          {contacts.map((mc) => {
            const checked = selectedIds.includes(asId<"ContactId">(mc.contact.id));
            return (
              <label
                key={mc.id}
                className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(asId<"ContactId">(mc.contact.id))}
                  className="accent-blue-600"
                />
                <span className="flex-1 truncate">{mc.contact.name}</span>
                <span className="text-[10px] rounded-full bg-gray-100 text-gray-600 px-2 py-0.5">
                  {labelForMatterRole(mc.role)}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}

const FORMAT_LABELS: ReadonlyArray<[MatterDocumentFormat, string]> = [["docx", "Word"], ["pdf", "PDF"]];

function FormatPicker({
  value,
  onChange,
}: {
  value: MatterDocumentFormat;
  onChange: (v: MatterDocumentFormat) => void;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-700 mb-2">Format</label>
      <div className="flex gap-4">
        {FORMAT_LABELS.map(([fmt, label]) => (
          <label key={fmt} className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              name="format"
              value={fmt}
              checked={value === fmt}
              onChange={() => onChange(fmt)}
              className="accent-blue-600"
            />
            <span className="text-sm">{label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
