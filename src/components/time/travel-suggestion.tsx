"use client";

/**
 * Resförslaget i formuläret för en ny arbetspost (#2295): tidsspillan,
 * milersättning och parkering eller tågbiljett när beskrivningen nämner en av
 * byråns platser. Förslaget sparar inget självt; raderna sparas med arbetsposten
 * (`useCreateTimeEntry`). Förebild: standardåtgärdsförslagen (#958).
 */

import { useId, type ReactNode } from "react";
import { DecimalInput } from "@/components/ui/decimal-input";
import { HoursInput } from "@/components/ui/hours-input";
import { isVatRate, VAT_RATE_LABELS, VAT_RATES } from "@/lib/shared/billing/vat";
import { formatKr } from "@/lib/shared/kr-format";
import { timeEntryKindSchema } from "@/lib/shared/schemas/enums";
import { isTravelMode, mileageRowOre, type CostRow, type MileageRow, type SpillRow, type TravelMode } from "@/lib/shared/travel-suggestion";
import { KIND_OPTIONS } from "./time-entry-form";
import type { TravelSuggestionApi } from "./use-travel-suggestion";

const INPUT_CLASS = "w-full rounded border border-gray-300 px-3 py-1.5 text-sm";
const LABEL_CLASS = "block text-xs text-gray-500 mb-1";

/** Ett fält med etikett. */
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>{label}</label>
      {children}
    </div>
  );
}

/** En rad i förslaget: rubrik, rutan **Ta med** och fälten. */
function Row({ title, include, onInclude, children }: {
  title: string; include: boolean; onInclude: (v: boolean) => void; children: ReactNode;
}) {
  return (
    <fieldset className="rounded border border-gray-200 bg-white p-2">
      <legend className="flex items-center gap-3 px-1 text-xs font-medium text-gray-700">
        {title}
        <label className="flex items-center gap-1 font-normal">
          <input type="checkbox" checked={include} onChange={(e) => onInclude(e.target.checked)} aria-label={`Ta med ${title}`} />
          Ta med
        </label>
      </legend>
      <div className="grid grid-cols-2 gap-2">{children}</div>
    </fieldset>
  );
}

function SpillFields({ row, onChange }: { row: SpillRow; onChange: (r: SpillRow) => void }) {
  const id = useId();
  return (
    <Row title="Tidsspillan" include={row.include} onInclude={(include) => onChange({ ...row, include })}>
      <Field id={`${id}-h`} label="Tid (h)">
        <HoursInput id={`${id}-h`} minutes={row.minutes} className={INPUT_CLASS} onChange={(minutes) => onChange({ ...row, minutes })} />
      </Field>
      <Field id={`${id}-k`} label="Kategori">
        <select id={`${id}-k`} value={row.kind} className={INPUT_CLASS}
          onChange={(e) => { const kind = timeEntryKindSchema.safeParse(e.target.value); if (kind.success) onChange({ ...row, kind: kind.data }); }}>
          {KIND_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
      <div className="col-span-2">
        <Field id={`${id}-d`} label="Beskrivning">
          <input id={`${id}-d`} type="text" value={row.description} className={INPUT_CLASS}
            onChange={(e) => onChange({ ...row, description: e.target.value })} />
        </Field>
      </div>
    </Row>
  );
}

function MileageFields({ row, onChange }: { row: MileageRow; onChange: (r: MileageRow) => void }) {
  const id = useId();
  return (
    <Row title="Milersättning" include={row.include} onInclude={(include) => onChange({ ...row, include })}>
      <Field id={`${id}-f`} label="Från">
        <input id={`${id}-f`} type="text" value={row.from} className={INPUT_CLASS} onChange={(e) => onChange({ ...row, from: e.target.value })} />
      </Field>
      <Field id={`${id}-t`} label="Till">
        <input id={`${id}-t`} type="text" value={row.to} className={INPUT_CLASS} onChange={(e) => onChange({ ...row, to: e.target.value })} />
      </Field>
      <Field id={`${id}-m`} label="Antal mil">
        <DecimalInput id={`${id}-m`} value={row.mil} className={INPUT_CLASS} onChange={(mil) => onChange({ ...row, mil })} />
      </Field>
      <Field id={`${id}-r`} label="Kr/mil">
        <DecimalInput id={`${id}-r`} value={row.krPerMil} className={INPUT_CLASS} onChange={(krPerMil) => onChange({ ...row, krPerMil })} />
      </Field>
      <p className="col-span-2 text-sm text-gray-700">Summa: <span className="font-mono">{formatKr(mileageRowOre(row))}</span></p>
    </Row>
  );
}

function CostFields({ title, row, onChange }: { title: string; row: CostRow; onChange: (r: CostRow) => void }) {
  const id = useId();
  return (
    <Row title={title} include={row.include} onInclude={(include) => onChange({ ...row, include })}>
      <div className="col-span-2">
        <Field id={`${id}-d`} label="Beskrivning">
          <input id={`${id}-d`} type="text" value={row.description} className={INPUT_CLASS}
            onChange={(e) => onChange({ ...row, description: e.target.value })} />
        </Field>
      </div>
      <Field id={`${id}-a`} label="Belopp (SEK, exkl. moms)">
        <DecimalInput id={`${id}-a`} value={row.amountKr} placeholder="0,00" className={INPUT_CLASS}
          onChange={(amountKr) => onChange({ ...row, amountKr })} />
      </Field>
      <Field id={`${id}-v`} label="Momssats">
        <select id={`${id}-v`} value={row.vatRate} className={INPUT_CLASS}
          onChange={(e) => { const vatRate = Number(e.target.value); if (isVatRate(vatRate)) onChange({ ...row, vatRate }); }}>
          {VAT_RATES.map((r) => <option key={r} value={r}>Moms: {VAT_RATE_LABELS[r]}</option>)}
        </select>
      </Field>
    </Row>
  );
}

/** Plats (bara vid flera träffar) och färdsätt. */
function Choices({ api, placeId, mode }: { api: TravelSuggestionApi; placeId: string; mode: TravelMode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-2 gap-2">
      {api.matches.length > 1 && (
        <Field id={`${id}-p`} label="Plats">
          <select id={`${id}-p`} value={placeId} className={INPUT_CLASS} onChange={(e) => api.pickPlace(e.target.value)}>
            {api.matches.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      <Field id={`${id}-s`} label="Färdsätt">
        <select id={`${id}-s`} value={mode} className={INPUT_CLASS} onChange={(e) => { if (isTravelMode(e.target.value)) api.setMode(e.target.value); }}>
          <option value="BIL">Bil</option>
          <option value="TAG">Tåg</option>
        </select>
      </Field>
    </div>
  );
}

/** Förslaget, eller inget när beskrivningen inte nämner någon av byråns platser. */
export function TravelSuggestion({ api }: { api: TravelSuggestionApi }) {
  const s = api.suggestion;
  if (!s) return null;
  return (
    <section aria-label="Resförslag" className="mt-3 space-y-2 rounded border border-indigo-200 bg-indigo-50 p-3">
      <h3 className="text-sm font-semibold text-indigo-900">Resa – {s.placeName}</h3>
      <Choices api={api} placeId={s.placeId} mode={s.mode} />
      <SpillFields row={s.spill} onChange={(spill) => api.edit({ ...s, spill })} />
      {s.mileage && <MileageFields row={s.mileage} onChange={(mileage) => api.edit({ ...s, mileage })} />}
      <CostFields title={s.mode === "BIL" ? "Parkeringsavgift" : "Tågbiljett"} row={s.cost} onChange={(cost) => api.edit({ ...s, cost })} />
      <p className="text-xs text-gray-600">
        Raderna sparas när du sparar arbetsposten, med samma datum och ärende. En rad utan belopp sparas inte.
      </p>
    </section>
  );
}
