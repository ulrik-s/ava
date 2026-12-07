/**
 * Kostnadsräkningens datum (#2374): förvalt i dag; en kommande dag ger
 * dokumentets datum och skickas till servern; tomt eller ett datum före i dag
 * är ogiltigt; upplysningen visas bara vid en kommande dag.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest-compat";
import { KrDateField, useKrDate } from "@/app/matters/[id]/_kr-date-field";
import { toIsoDate } from "@/lib/shared/iso-date";
import { addDays } from "@/lib/shared/stockholm-time";

const TODAY = toIsoDate(new Date());
const LABEL = "Kostnadsräkningens datum";

/** Fältet, och hookens värden som attribut på en output. */
function Harness() {
  const date = useKrDate();
  return (
    <>
      <KrDateField date={date} />
      <output data-testid="date" data-today={date.today} data-valid={String(date.valid)} data-future={String(date.future)}
        data-yrkande={toIsoDate(date.yrkandeDate)} data-input={JSON.stringify(date.input)} />
    </>
  );
}

function state(): Record<string, string | null> {
  const el = screen.getByTestId("date");
  const at = (n: string): string | null => el.getAttribute(`data-${n}`);
  return { today: at("today"), valid: at("valid"), future: at("future"), yrkande: at("yrkande"), input: at("input") };
}

function pick(value: string): void {
  fireEvent.change(screen.getByLabelText(LABEL), { target: { value } });
}

describe("useKrDate / KrDateField", () => {
  it("förvalt i dag: giltigt, inte kommande, inget till servern och ingen upplysning", () => {
    render(<Harness />);
    expect(screen.getByLabelText(LABEL)).toHaveValue(TODAY);
    expect(screen.getByLabelText(LABEL)).toHaveAttribute("min", TODAY);
    expect(screen.getByLabelText(LABEL)).toBeRequired();
    expect(state()).toEqual({ today: TODAY, valid: "true", future: "false", yrkande: TODAY, input: "{}" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("en kommande dag: dokumentets datum och servern får dagen, och upplysningen visas", () => {
    render(<Harness />);
    const day = addDays(TODAY, 3);
    pick(day);
    expect(state()).toEqual({ today: TODAY, valid: "true", future: "true", yrkande: day, input: JSON.stringify({ yrkandeDate: day }) });
    expect(screen.getByRole("note")).toHaveTextContent("Kostnadsräkningen räknas som inskickad och posterna låses när du skapar den.");
    expect(screen.getByRole("note")).toHaveTextContent("ångra kostnadsräkningen och skapa den igen.");
  });

  it("gårdagen: ogiltigt, och dokumentet räknar med i dag", () => {
    render(<Harness />);
    pick(addDays(TODAY, -1));
    expect(state()).toEqual({ today: TODAY, valid: "false", future: "false", yrkande: TODAY, input: "{}" });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("tomt fält: ogiltigt, och dokumentet räknar med i dag", () => {
    render(<Harness />);
    pick("");
    expect(state()).toEqual({ today: TODAY, valid: "false", future: "false", yrkande: TODAY, input: "{}" });
  });
});
