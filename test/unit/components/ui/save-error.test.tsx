/**
 * `SaveError` (#2424) — delad felruta för dialoger som inte kunde spara.
 */
import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest-compat";
import { SaveError } from "@/components/ui/save-error";

describe("SaveError", () => {
  it("visar inget när det inte finns något fel", () => {
    const { container } = render(<SaveError error={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("visar felets meddelande i en röd ruta med role=alert", () => {
    render(<SaveError error={{ message: "nätet föll" }} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Kunde inte spara: nätet föll");
    expect(alert).toHaveClass("border-red-300", "bg-red-50", "text-red-800");
  });
});
