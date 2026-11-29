"use client";

/**
 * Ärendets fält (#2309): delade av Nytt ärende och Ändra ärende, som
 * `ContactFields` för parten. Titel, ärendetyp ur byråns lista, ansvarig,
 * målnummer, försäkringsreferens (bara vid ändring) och beskrivning. Styrd
 * komponent (`value`/`onChange`) utan egen behållare: sidan lägger fälten i
 * sitt rutnät eller sin kolumn.
 */

import { type ReactNode, useId } from "react";
import { MatterTypeSelect } from "./matter-type-select";

/** Ärendets fält som de står i formuläret (en formtyp för nytt och ändrat ärende). */
export interface MatterFields {
  title: string;
  /** Vald ärendetyp; `""` = förstavalet "Välj ärendetyp…". */
  matterType: string;
  courtCaseNumber: string;
  /** Visas och skickas bara vid ändring (med försäkringsbolag). */
  insuranceReference: string;
  description: string;
  /** Vald ansvarig; `""` = ingen vald (nytt ärende: jag själv). */
  responsibleLawyerId: string;
}

/** Nytt ärende (`create`) eller Ändra ärende (`edit`). */
export type MatterFieldsMode = "create" | "edit";

const INPUT_CLASS = "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";
const LABEL_CLASS = "block text-sm font-medium text-gray-700 mb-1";

/** Ansvarigs tomma val och hjälptext per läge. */
const RESPONSIBLE_TEXT: Readonly<Record<MatterFieldsMode, { emptyLabel: string; emptyAlways: boolean; hint: string }>> = {
  create: { emptyLabel: "Jag själv (standard)", emptyAlways: true, hint: "Styr ärendenummerserien (juristens prefix)." },
  edit: { emptyLabel: "Välj ansvarig…", emptyAlways: false, hint: "Ärendenumret behålls när ansvarig byts." },
};

/** Ett textfält med synlig etikett. */
function TextField({ label, value, onChange, required = false, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>{label}</label>
      <input id={id} type="text" required={required} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} className={INPUT_CLASS} />
    </div>
  );
}

/** Beskrivningen, över hela rutnätets bredd. */
function DescriptionField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="md:col-span-2">
      <label htmlFor={id} className={LABEL_CLASS}>Beskrivning</label>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={3} className={INPUT_CLASS} />
    </div>
  );
}

/** Ärendetyp ur byråns lista; utan typer en hänvisning till Inställningar. */
function MatterTypeChoice({ value, types, onChange }: { value: string; types: readonly string[]; onChange: (v: string) => void }) {
  if (types.length > 0) return <MatterTypeSelect value={value} types={types} onChange={onChange} />;
  return (
    <p className="text-sm text-gray-500">
      Byrån har inga ärendetyper. Ärendetyper läggs in under Inställningar.
    </p>
  );
}

/** Ansvarig advokat/jurist ur byråns användare, med lägets tomma val och hjälptext. */
function ResponsibleChoice({ value, users, onChange, emptyLabel, emptyAlways, hint }: {
  value: string; users: readonly { id: string; name: string }[]; onChange: (v: string) => void;
  emptyLabel: string; emptyAlways: boolean; hint: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>Ansvarig advokat/jurist</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLASS}>
        {(emptyAlways || !value) && <option value="">{emptyLabel}</option>}
        {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <p className="mt-1 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

/** Props för {@link MatterDetailsFields}. */
export interface MatterDetailsFieldsProps {
  mode: MatterFieldsMode;
  value: MatterFields;
  onChange: (next: MatterFields) => void;
  /** Byråns ärendetyper (org-inställning). */
  matterTypes: readonly string[];
  /** Byråns användare (ansvarig advokat/jurist). */
  users: readonly { id: string; name: string }[];
  /** Försäkringsreferensen visas bara vid ändring och bara med detta (`hasInsuranceCompany`). */
  showInsuranceReference?: boolean;
  /** Ett element direkt efter Titel (Nytt ärende: klientfältet). */
  afterTitle?: ReactNode;
}

/** Ärendets fält, utan egen behållare. */
export function MatterDetailsFields({
  mode, value, onChange, matterTypes, users, showInsuranceReference = false, afterTitle,
}: MatterDetailsFieldsProps) {
  const set = <K extends keyof MatterFields>(key: K) => (v: MatterFields[K]) => onChange({ ...value, [key]: v });
  return (
    <>
      <TextField label="Titel *" value={value.title} onChange={set("title")} required />
      {afterTitle}
      <MatterTypeChoice value={value.matterType} types={matterTypes} onChange={set("matterType")} />
      <ResponsibleChoice value={value.responsibleLawyerId} users={users} onChange={set("responsibleLawyerId")}
        {...RESPONSIBLE_TEXT[mode]} />
      <TextField label="Målnummer" value={value.courtCaseNumber} onChange={set("courtCaseNumber")} placeholder="T.ex. B 1234-26" />
      {mode === "edit" && showInsuranceReference && (
        <TextField label="Försäkringsreferens" value={value.insuranceReference} onChange={set("insuranceReference")} />
      )}
      <DescriptionField value={value.description} onChange={set("description")} />
    </>
  );
}
