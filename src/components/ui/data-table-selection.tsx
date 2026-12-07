"use client";

/**
 * Radmarkeringens celler i `DataTable` (#2043): kryssrutan "Markera alla" i
 * rubriken och en kryssruta per rad. Kolumnen ligger först, går inte att dölja,
 * sortera eller flytta, och finns bara när sidan skickar `selection`.
 * Logiken (vilka rader, av/på, delvis markerad) står i `data-table-logic.ts`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { selectableKeys, selectAllState, toggleAll, toggleRow, type RowSelection, type SelectAllState } from "./data-table-logic";

const CELL_CLASS = "px-2 py-2 w-8 align-top";

/** Markeringskolumnens bredd i px (`w-8`), som räknas in i tabellens fasta bredd. */
const SELECTION_COL_WIDTH = 32;

/** "Markera alla" för de synliga rader som går att markera; delvis markerad när bara några är det. */
export function SelectAllHeaderCell<T>({ selection, keys }: { selection: RowSelection<T>; keys: readonly string[] }) {
  return (
    <th className={CELL_CLASS}>
      <SelectAllCheckbox state={selectAllState(selection.selected, keys)} disabled={keys.length === 0}
        onToggle={() => selection.onChange(toggleAll(selection.selected, keys))} />
    </th>
  );
}

/**
 * Kryssrutan "Markera alla" (#2368): ikryssad vid `"all"`, delvis markerad
 * (`indeterminate`) vid `"some"`. Används i tabellens rubrik och i fakturans
 * postlista, som inte är en tabell.
 */
export function SelectAllCheckbox({ state, disabled = false, onToggle }: {
  state: SelectAllState; disabled?: boolean; onToggle: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input ref={ref} type="checkbox" aria-label="Markera alla" checked={state === "all"}
      disabled={disabled} onChange={onToggle} />
  );
}

/** Radens kryssruta. En rad som inte går att markera får en tom cell. */
export function SelectRowCell<T>({ selection, row, rowId }: { selection: RowSelection<T>; row: T; rowId: string }) {
  const selectable = selection.isSelectable?.(row) ?? true;
  return (
    <td className={CELL_CLASS} onClick={(e) => e.stopPropagation()}>
      {selectable && (
        <input type="checkbox" aria-label="Markera rad" checked={selection.selected.has(rowId)}
          onChange={() => selection.onChange(toggleRow(selection.selected, rowId))} />
      )}
    </td>
  );
}

/** Tom cell under markeringskolumnen i grupp-, summa- och fotrader. */
export function SelectionSpacer({ show }: { show: boolean }) {
  return show ? <td className="w-8" /> : null;
}

/** Markeringskolumnen för tabellen: rubrikcellen och om kolumnen finns. */
export interface SelectionColumn {
  /** "Markera alla"-cellen, eller inget utan markering. */
  header: React.ReactNode;
  /** Kolumnen finns: en extra cell först i varje rad. */
  lead: boolean;
  /** Kolumnens bredd i px för tabellens fasta bredd: 0 utan markering. */
  width: number;
}

/** Markeringskolumnen för de synliga (filtrerade) raderna; utan `selection` finns den inte. */
export function useSelectionColumn<T>(
  selection: RowSelection<T> | undefined, visibleRows: readonly T[], rowKey: (row: T) => string,
): SelectionColumn {
  const isSelectable = selection?.isSelectable;
  const keys = useMemo(() => selectableKeys(visibleRows, rowKey, isSelectable), [visibleRows, rowKey, isSelectable]);
  if (!selection) return { header: null, lead: false, width: 0 };
  return { header: <SelectAllHeaderCell selection={selection} keys={keys} />, lead: true, width: SELECTION_COL_WIDTH };
}

/** Sidans markering till `DataTable`: propen `selection` och en tömning (t.ex. efter en flytt). */
export interface RowSelectionState<T> {
  /** Skickas till `DataTable` som `selection`. */
  selection: RowSelection<T>;
  /** Avmarkerar alla rader. */
  clear: () => void;
}

/**
 * Markeringens state för en lista med `DataTable`-propen `selection`. Sidan
 * äger markeringen; `isSelectable` utelämnad betyder att alla rader går att markera.
 */
export function useRowSelection<T>(isSelectable?: (row: T) => boolean): RowSelectionState<T> {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const clear = useCallback(() => setSelected(new Set()), []);
  return { selection: { selected, onChange: setSelected, isSelectable }, clear };
}
