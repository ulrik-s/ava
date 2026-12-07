"use client";

/**
 * Kostnadsräkningens datum (#2374): yrkandedatumet väljs i dialogen, förvalt
 * till dagen då dialogen öppnades. En kommande dag (t.ex. förhandlingsdagen)
 * ger dokumentets datum, filnamnet och normåret, och skickas till servern;
 * dagens datum skickas inte, så servern gör som förut (ADR 0037). Ett tomt
 * fält eller en dag före i dag är ogiltigt och spärrar dialogen.
 */
import { useMemo, useState } from "react";
import { DateField } from "@/components/ui/date-field";
import { toIsoDate } from "@/lib/shared/iso-date";

/** Datumet till `createKostnadsrakning`: bara en kommande dag skickas. */
export interface KrDateInput {
  yrkandeDate?: string;
}

/** Datumvalet i dialogen, med det dokumentet och servern ska få. */
export interface KrDate {
  /** Dagen då dialogen öppnades, `YYYY-MM-DD`. */
  today: string;
  /** Fältets värde, `YYYY-MM-DD` eller tom sträng. */
  value: string;
  setValue: (v: string) => void;
  /** Värdet är ifyllt och inte före `today`. */
  valid: boolean;
  /** Värdet är en dag efter `today`. */
  future: boolean;
  /** Dokumentets yrkandedatum: den valda kommande dagen, annars tiden då dialogen öppnades. */
  yrkandeDate: Date;
  /** Spreadas in i anropet till servern. */
  input: KrDateInput;
}

/** State för datumvalet, förvalt till dagen då dialogen öppnades (#980). */
export function useKrDate(): KrDate {
  const [openedAt] = useState<Date>(() => new Date());
  const today = toIsoDate(openedAt);
  const [value, setValue] = useState(today);
  const valid = value !== "" && value >= today;
  const future = valid && value > today;
  // Ett rent datum behåller sin svenska dag (`iso-date.ts`), som serverns `dateOrCallTime`.
  const yrkandeDate = useMemo(() => (future ? new Date(value) : openedAt), [future, value, openedAt]);
  return { today, value, setValue, valid, future, yrkandeDate, input: future ? { yrkandeDate: value } : {} };
}

/** Fältet Kostnadsräkningens datum, med upplysningen när en kommande dag är vald. */
export function KrDateField({ date }: { date: KrDate }) {
  return (
    <section aria-label="Datum" className="space-y-1 text-sm">
      <DateField label="Kostnadsräkningens datum" value={date.value} onChange={date.setValue} min={date.today} required />
      {date.future && (
        <p role="note" className="text-xs text-gray-600">
          Kostnadsräkningen räknas som inskickad och posterna låses när du skapar den. Ändras något före dess:
          ångra kostnadsräkningen och skapa den igen.
        </p>
      )}
    </section>
  );
}
