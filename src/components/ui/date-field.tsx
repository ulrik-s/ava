/**
 * `DateField` (#2373) — ett datumfält med etikett, delat av AVA:s formulär.
 *
 * Två fasta utseenden, inga fler: standard (som fakturadatumet i
 * faktureringsdialogen) och `dense` (som urvalets datum i postlistan). Ingen
 * `className` utifrån, så att varje formulär inte ritar sin egen variant igen.
 *
 * Etiketten omsluter fältet. I standardutseendet ligger etikettens färg och
 * storlek på texten, inte på `<label>`, så att fältet behåller sidans
 * textfärg (Tailwinds preflight ger `input` `color: inherit`). I `dense`
 * ärver fältet etikettens `text-gray-500`, som urvalets fält alltid gjort.
 */

/** Egenskaperna för {@link DateField}. */
export interface DateFieldProps {
  /** Etiketten, också fältets `aria-label`. */
  label: string;
  /** Valt datum som `YYYY-MM-DD`, eller tom sträng. */
  value: string;
  /** Får det nya datumet som `YYYY-MM-DD` (tom sträng när fältet töms). */
  onChange: (value: string) => void;
  /** Tidigaste valbara dag, `YYYY-MM-DD`. */
  min?: string;
  /** Fältet måste fyllas i innan formuläret skickas. */
  required?: boolean;
  /** Tätt utseende för listor (mindre text och padding). */
  dense?: boolean;
}

interface Look {
  label: string;
  text: string;
  input: string;
}

const LOOKS: Readonly<Record<"standard" | "dense", Look>> = {
  standard: {
    label: "block",
    text: "mb-1 block text-xs text-gray-500",
    input: "w-full rounded border border-gray-300 px-3 py-1.5 text-sm",
  },
  dense: {
    label: "block text-[11px] text-gray-500",
    text: "",
    input: "mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-xs",
  },
};

/** Datumfält med etikett i ett av AVA:s två fasta utseenden. */
export function DateField({ label, value, onChange, min, required, dense = false }: DateFieldProps) {
  const look = LOOKS[dense ? "dense" : "standard"];
  return (
    <label className={look.label}>
      <span className={look.text || undefined}>{label}</span>
      <input type="date" aria-label={label} min={min} required={required} value={value}
        onChange={(e) => onChange(e.target.value)} className={look.input} />
    </label>
  );
}
