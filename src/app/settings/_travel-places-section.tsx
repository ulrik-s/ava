"use client";

/**
 * `TravelPlacesSection` (#2294) — byråns reseplatser: domstolar, häkten och
 * orter som juristerna reser till, med restid och mil tur och retur från
 * kontoret. Listan är byråkonfiguration (#2293) och redigeras som en enhet,
 * samma mönster som standardåtgärderna (`_standard-atgarder-section.tsx`):
 * hela listan sparas med `organization.updateSettings`, och att bara admin får
 * ändra den sköts av servern.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { DecimalInput } from "@/components/ui/decimal-input";
import { HoursInput } from "@/components/ui/hours-input";
import { SECTION_CARD_CLASS } from "@/components/ui/section-tone";
import { useTRPC } from "@/lib/client/trpc";
import { formatDecimalHours, formatQuantity } from "@/lib/shared/kr-format";
import type { TravelPlace } from "@/lib/shared/travel-places";
import { uuidv7 } from "@/lib/shared/uuid";

const FIELD_CLASS = "w-full border border-gray-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500";

interface Draft {
  name: string;
  /** Egna sökord (kommaseparerade), eller `null` = förifyllt med namnet. */
  keywords: string | null;
  minutes: number;
  mil: number | null;
  text: string;
}

const emptyDraft = (): Draft => ({ name: "", keywords: null, minutes: 60, mil: null, text: "" });

/** Kommaseparerad text → sökord, trimmade och utan tomma. */
function parseKeywords(text: string): string[] {
  return text.split(",").map((k) => k.trim()).filter(Boolean);
}

/** Utkastet → en ny plats med en ny uuidv7. Utan egna sökord blir namnet sökordet. */
function toPlace(draft: Draft, name: string): TravelPlace {
  return {
    id: uuidv7(),
    name,
    keywords: parseKeywords(draft.keywords ?? name),
    minutes: draft.minutes,
    // 0 mil betyder ingen milersättning, som ett tomt fält (schemat kräver > 0).
    mil: draft.mil || null,
    text: draft.text.trim() || null,
  };
}

export function TravelPlacesSection() {
  const t = useTRPC();
  const queryClient = useQueryClient();
  const settings = useQuery(t.organization.getSettings.queryOptions());
  const update = useMutation(t.organization.updateSettings.mutationOptions({
    onSuccess: () => void queryClient.invalidateQueries(t.organization.getSettings.queryFilter()),
  }));

  const list = settings.data?.travelPlaces ?? [];
  const save = (next: TravelPlace[]): void => update.mutate({ travelPlaces: next });

  return (
    <div className={SECTION_CARD_CLASS}>
      <PlaceTable list={list} isPending={update.isPending} onSave={save} />
      <AddPlaceForm list={list} isPending={update.isPending} onSave={save} />
      {update.error && (
        <p className="mt-2 text-xs text-red-600">Kunde inte spara platserna: {update.error.message}</p>
      )}
    </div>
  );
}

interface ListProps {
  list: TravelPlace[];
  isPending: boolean;
  onSave: (next: TravelPlace[]) => void;
}

function PlaceTable({ list, isPending, onSave }: ListProps) {
  if (list.length === 0) {
    return <p className="text-xs text-gray-400 italic mb-2">Inga platser ännu.</p>;
  }
  const columns: Column<TravelPlace>[] = [
    { key: "name", label: "Namn", sortable: true, sortValue: (p) => p.name, wrap: true, render: (p) => p.name },
    { key: "keywords", label: "Sökord", wrap: true,
      render: (p) => <span className="text-xs">{p.keywords.join(", ")}</span> },
    { key: "minutes", label: "Restid t/r (h)", sortable: true, sortValue: (p) => p.minutes, align: "right",
      render: (p) => <span className="font-mono">{formatDecimalHours(p.minutes)}</span> },
    { key: "mil", label: "Mil t/r", sortable: true, sortValue: (p) => p.mil ?? 0, align: "right",
      render: (p) => <span className="font-mono">{p.mil === null ? "—" : formatQuantity(p.mil)}</span> },
    { key: "text", label: "Egen text", wrap: true,
      render: (p) => <span className="text-xs">{p.text ?? ""}</span> },
    { key: "actions", label: "Ta bort", align: "right", hideable: false,
      render: (p) => (
        <button type="button" disabled={isPending}
          onClick={() => onSave(list.filter((x) => x.id !== p.id))}
          aria-label={`Ta bort ${p.name}`}
          className="text-xs text-red-500 hover:underline disabled:opacity-50">
          Ta bort
        </button>
      ) },
  ];
  return (
    <div className="mb-2">
      <DataTable prefKey="list.travel-places" columns={columns} data={list} rowKey={(p) => p.id} />
    </div>
  );
}

function AddPlaceForm({ list, isPending, onSave }: ListProps) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [hoursValid, setHoursValid] = useState(true);
  const name = draft.name.trim();
  const canAdd = name !== "" && hoursValid && draft.minutes > 0;

  const add = (): void => {
    if (!canAdd) return;
    onSave([...list, toPlace(draft, name)]);
    setDraft(emptyDraft());
  };

  return (
    <div className="grid grid-cols-12 gap-2 items-end">
      <div className="col-span-3">
        <label htmlFor="tp-name" className="block text-xs text-gray-500 mb-1">Namn</label>
        <input id="tp-name" type="text" value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder="Tingsrätten" className={FIELD_CLASS} />
      </div>
      <div className="col-span-3">
        <label htmlFor="tp-keywords" className="block text-xs text-gray-500 mb-1">Sökord</label>
        <input id="tp-keywords" type="text" value={draft.keywords ?? draft.name}
          onChange={(e) => setDraft({ ...draft, keywords: e.target.value })}
          placeholder="kommaseparerade" className={FIELD_CLASS} />
      </div>
      <div className="col-span-2">
        <label htmlFor="tp-minutes" className="block text-xs text-gray-500 mb-1">Restid t/r inkl. ställtid (h)</label>
        <HoursInput id="tp-minutes" minutes={draft.minutes} onValidChange={setHoursValid}
          onChange={(minutes) => setDraft({ ...draft, minutes })} className={FIELD_CLASS} />
      </div>
      <div className="col-span-1">
        <label htmlFor="tp-mil" className="block text-xs text-gray-500 mb-1">Mil t/r</label>
        <DecimalInput id="tp-mil" value={draft.mil} onChange={(mil) => setDraft({ ...draft, mil })}
          placeholder="valfritt" className={FIELD_CLASS} />
      </div>
      <div className="col-span-2">
        <label htmlFor="tp-text" className="block text-xs text-gray-500 mb-1">Egen text</label>
        <input id="tp-text" type="text" value={draft.text}
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          placeholder="valfri" className={FIELD_CLASS} />
      </div>
      <div className="col-span-1">
        <button type="button" onClick={add} disabled={isPending || !canAdd}
          className="w-full px-2 py-1 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
          Lägg till
        </button>
      </div>
    </div>
  );
}
