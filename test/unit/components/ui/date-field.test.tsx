/**
 * `DateField` (#2373) — delat datumfält med etikett, två fasta utseenden.
 */
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest-compat";
import { DateField } from "@/components/ui/date-field";

function field(label: string): HTMLInputElement {
  const el = screen.getByLabelText(label);
  if (!(el instanceof HTMLInputElement)) throw new Error("inget input-fält");
  return el;
}

describe("DateField", () => {
  it("visar etiketten och fältet hittas med den", () => {
    render(<DateField label="Datum" value="2026-12-01" onChange={vi.fn()} />);
    expect(screen.getByText("Datum")).toBeInTheDocument();
    expect(field("Datum")).toHaveAttribute("type", "date");
    expect(field("Datum")).toHaveValue("2026-12-01");
  });

  it("onChange får YYYY-MM-DD när ett datum väljs", () => {
    const onChange = vi.fn();
    render(<DateField label="Datum" value="" onChange={onChange} />);
    fireEvent.change(field("Datum"), { target: { value: "2026-12-24" } });
    expect(onChange).toHaveBeenCalledWith("2026-12-24");
  });

  it("sätter min och required när de anges", () => {
    render(<DateField label="Datum" value="" onChange={vi.fn()} min="2026-01-01" required />);
    expect(field("Datum")).toHaveAttribute("min", "2026-01-01");
    expect(field("Datum")).toBeRequired();
  });

  it("saknar min och required när de inte anges", () => {
    render(<DateField label="Datum" value="" onChange={vi.fn()} />);
    expect(field("Datum")).not.toHaveAttribute("min");
    expect(field("Datum")).not.toBeRequired();
  });

  it("standard: etikettens färg och storlek ligger på texten, fältet har standardklasserna", () => {
    render(<DateField label="Datum" value="" onChange={vi.fn()} />);
    const text = screen.getByText("Datum");
    expect(text).toHaveClass("mb-1", "block", "text-xs", "text-gray-500");
    expect(text.closest("label")).toHaveClass("block");
    expect(text.closest("label")).not.toHaveClass("text-gray-500");
    expect(field("Datum").className).toBe("w-full rounded border border-gray-300 px-3 py-1.5 text-sm");
  });

  it("dense: etiketten bär färg och storlek, fältet har de täta klasserna", () => {
    render(<DateField dense label="Datum" value="" onChange={vi.fn()} />);
    const text = screen.getByText("Datum");
    expect(text).not.toHaveAttribute("class");
    expect(text.closest("label")).toHaveClass("block", "text-[11px]", "text-gray-500");
    expect(field("Datum").className).toBe("mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-xs");
  });
});
