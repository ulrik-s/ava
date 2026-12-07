/**
 * Tester för MatterCombobox — sökbar val-input för ärenden.
 *
 * Bevisar:
 *   1. När user skriver så syns texten i input.
 *   2. När user typar en exakt matchning av "<nr> — <titel>", anropas
 *      onChange med det matter-id:t.
 *   3. När input töms, anropas onChange med "".
 *   4. När value-prop bytts utifrån, reflekteras matchande display i input.
 *   5. Ärendetypen står sist på raden när ärendet har en (#2382).
 */

import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest-compat";
import { MatterCombobox, type MatterOption } from "@/components/matter/matter-combobox";
import { asId } from "@/lib/shared/schemas/ids";

const MATTERS: MatterOption[] = [
  { id: asId<"MatterId">("m-001"), matterNumber: "2026-0001", title: "Vårdnadstvist Andersson" },
  { id: asId<"MatterId">("m-002"), matterNumber: "2026-0002", title: "Bostadsrätt Bergman" },
  { id: asId<"MatterId">("m-016"), matterNumber: "2026-0016", title: "Brottmål RH" },
];

describe("MatterCombobox", () => {
  it("input visar texten användaren skriver", () => {
    const onChange = vi.fn();
    render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("")} onChange={onChange} label="Ärende" />);
    const input = screen.getByLabelText<HTMLInputElement>("Ärende");
    fireEvent.change(input, { target: { value: "2026" } });
    expect(input.value).toBe("2026");
  });

  it("ropar onChange med matching id när exakt vald sträng skrivs", () => {
    const onChange = vi.fn();
    render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("")} onChange={onChange} label="Ärende" />);
    const input = screen.getByLabelText<HTMLInputElement>("Ärende");
    fireEvent.change(input, { target: { value: "2026-0001 — Vårdnadstvist Andersson" } });
    expect(onChange).toHaveBeenCalledWith("m-001");
  });

  it("ropar onChange('') när input töms", () => {
    const onChange = vi.fn();
    render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("m-001")} onChange={onChange} label="Ärende" />);
    const input = screen.getByLabelText<HTMLInputElement>("Ärende");
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("ropar INTE onChange medan användaren bara skriver fritt (delvis match)", () => {
    const onChange = vi.fn();
    render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("")} onChange={onChange} label="Ärende" />);
    const input = screen.getByLabelText<HTMLInputElement>("Ärende");
    fireEvent.change(input, { target: { value: "vårdn" } });
    // Ingen full match → onChange ska inte hetta något matter-id
    expect(onChange).not.toHaveBeenCalledWith("m-001");
  });

  it("visar valt matter-namn i input när value-prop sätts utifrån", () => {
    const { rerender } = render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("")} onChange={vi.fn()} label="Ärende" />);
    rerender(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("m-016")} onChange={vi.fn()} label="Ärende" />);
    const input = screen.getByLabelText<HTMLInputElement>("Ärende");
    expect(input.value).toBe("2026-0016 — Brottmål RH");
  });

  it("renderar alla matter-options i datalist", () => {
    const { container } = render(<MatterCombobox matters={MATTERS} value={asId<"MatterId">("")} onChange={vi.fn()} label="Ärende" />);
    const options = container.querySelectorAll("datalist option");
    expect(options.length).toBe(3);
    expect(options[0]!.getAttribute("value")).toBe("2026-0001 — Vårdnadstvist Andersson");
  });

  describe("ärendetypen sist på raden (#2382)", () => {
    const TYPED: MatterOption[] = [
      { id: asId<"MatterId">("m-012"), matterNumber: "2026-0012", title: "Klient A", matterType: "LVU" },
      { id: asId<"MatterId">("m-013"), matterNumber: "2026-0013", title: "Klient A", matterType: null },
      { id: asId<"MatterId">("m-014"), matterNumber: "2026-0014", title: "Klient A", matterType: "" },
    ];

    it("listan visar typen sist, och raden utan typ när den saknas eller är tom", () => {
      const { container } = render(<MatterCombobox matters={TYPED} value={asId<"MatterId">("")} onChange={vi.fn()} label="Ärende" />);
      const values = [...container.querySelectorAll("datalist option")].map((o) => o.getAttribute("value"));
      expect(values).toEqual(["2026-0012 — Klient A — LVU", "2026-0013 — Klient A", "2026-0014 — Klient A"]);
    });

    it("fältet visar raden med typ när value sätts utifrån", () => {
      const { rerender } = render(<MatterCombobox matters={TYPED} value={asId<"MatterId">("")} onChange={vi.fn()} label="Ärende" />);
      rerender(<MatterCombobox matters={TYPED} value={asId<"MatterId">("m-012")} onChange={vi.fn()} label="Ärende" />);
      expect(screen.getByLabelText<HTMLInputElement>("Ärende").value).toBe("2026-0012 — Klient A — LVU");
    });

    it("en exakt träff på raden med typ väljer ärendet", () => {
      const onChange = vi.fn();
      render(<MatterCombobox matters={TYPED} value={asId<"MatterId">("")} onChange={onChange} label="Ärende" />);
      fireEvent.change(screen.getByLabelText("Ärende"), { target: { value: "2026-0012 — Klient A — LVU" } });
      expect(onChange).toHaveBeenCalledWith("m-012");
    });

    it("den gamla raden utan typ väljer inte ett ärende som har typ", () => {
      const onChange = vi.fn();
      const typedOnly = TYPED.slice(0, 1);
      render(<MatterCombobox matters={typedOnly} value={asId<"MatterId">("")} onChange={onChange} label="Ärende" />);
      fireEvent.change(screen.getByLabelText("Ärende"), { target: { value: "2026-0012 — Klient A" } });
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
