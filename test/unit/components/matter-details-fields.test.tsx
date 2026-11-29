/**
 * Ärendets fält (#2309): delade av Nytt ärende (`create`) och Ändra ärende
 * (`edit`). Läget styr ansvarigs tomma val och hjälptext och om
 * försäkringsreferensen visas; resten är lika.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest-compat";
import {
  MatterDetailsFields, type MatterDetailsFieldsProps, type MatterFields,
} from "@/components/matter/matter-details-fields";

const EMPTY: MatterFields = {
  title: "", matterType: "", courtCaseNumber: "", insuranceReference: "", description: "", responsibleLawyerId: "",
};
const USERS = [{ id: "u-anna", name: "Anna Advokat" }, { id: "u-bo", name: "Bo Jurist" }];

type Options = Partial<Omit<MatterDetailsFieldsProps, "value" | "onChange">> & { initial?: MatterFields };

/** Fälten med eget state i en lista; `latest` håller det senaste värdet. */
function renderFields({ initial = EMPTY, mode = "create", matterTypes = ["Bodelning"], users = USERS, ...rest }: Options = {}) {
  let current = initial;
  function Harness() {
    const [value, setValue] = useState(initial);
    current = value;
    return (
      <form aria-label="fält">
        <MatterDetailsFields mode={mode} value={value} onChange={setValue} matterTypes={matterTypes} users={users} {...rest} />
      </form>
    );
  }
  const { container } = render(<Harness />);
  return { latest: () => current, container };
}

const responsible = () => screen.getByLabelText("Ansvarig advokat/jurist");

describe("MatterDetailsFields — Ansvarig per läge", () => {
  it("create: tomt val 'Jag själv (standard)' visas alltid, med hjälptexten om nummerserien", () => {
    renderFields({ mode: "create", initial: { ...EMPTY, responsibleLawyerId: "u-bo" } });
    expect(screen.getByRole("option", { name: "Jag själv (standard)" })).toBeInTheDocument();
    expect(screen.getByText("Styr ärendenummerserien (juristens prefix).")).toBeInTheDocument();
    expect(screen.queryByText("Ärendenumret behålls när ansvarig byts.")).toBeNull();
  });

  it("edit: 'Välj ansvarig…' bara utan val, med hjälptexten om att numret behålls", () => {
    renderFields({ mode: "edit" });
    expect(screen.getByRole("option", { name: "Välj ansvarig…" })).toBeInTheDocument();
    expect(screen.getByText("Ärendenumret behålls när ansvarig byts.")).toBeInTheDocument();
    expect(screen.queryByText("Styr ärendenummerserien (juristens prefix).")).toBeNull();
    fireEvent.change(responsible(), { target: { value: "u-anna" } });
    expect(screen.queryByRole("option", { name: "Välj ansvarig…" })).toBeNull();
  });
});

describe("MatterDetailsFields — försäkringsreferensen", () => {
  it.each([
    ["create", true, false],
    ["create", false, false],
    ["edit", false, false],
    ["edit", true, true],
  ] as const)("%s med showInsuranceReference=%s → visas: %s", (mode, showInsuranceReference, shown) => {
    renderFields({ mode, showInsuranceReference });
    expect(screen.queryByLabelText("Försäkringsreferens") !== null).toBe(shown);
  });
});

describe("MatterDetailsFields — lika i båda lägena", () => {
  it.each(["create", "edit"] as const)("%s: 'Titel *' krävs, Målnummer har platshållare, Beskrivning har tre rader", (mode) => {
    renderFields({ mode });
    expect(screen.getByLabelText("Titel *")).toBeRequired();
    expect(screen.getByLabelText("Målnummer")).toHaveAttribute("placeholder", "T.ex. B 1234-26");
    const description = screen.getByLabelText("Beskrivning");
    expect(description).toHaveAttribute("rows", "3");
    expect(description.parentElement).toHaveClass("md:col-span-2");
  });

  it.each(["create", "edit"] as const)("%s: utan ärendetyper → hänvisning till Inställningar, inget fritextfält", (mode) => {
    renderFields({ mode, matterTypes: [] });
    expect(screen.getByText("Byrån har inga ärendetyper. Ärendetyper läggs in under Inställningar.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Ärendetyp")).toBeNull();
  });

  it("afterTitle står direkt efter Titel, och fälten har ingen egen behållare", () => {
    const { container } = renderFields({ afterTitle: <div data-testid="klient">Klient</div> });
    const form = container.querySelector("form");
    const children = Array.from(form?.children ?? []);
    expect(children[0]).toContainElement(screen.getByLabelText("Titel *"));
    expect(children[1]).toBe(screen.getByTestId("klient"));
    expect(children[2]).toContainElement(screen.getByLabelText("Ärendetyp"));
  });

  it("varje fält skriver till sitt eget värde", () => {
    const { latest } = renderFields({ mode: "edit", showInsuranceReference: true });
    fireEvent.change(screen.getByLabelText("Titel *"), { target: { value: "Bodelning A" } });
    fireEvent.change(screen.getByLabelText("Ärendetyp"), { target: { value: "Bodelning" } });
    fireEvent.change(responsible(), { target: { value: "u-bo" } });
    fireEvent.change(screen.getByLabelText("Målnummer"), { target: { value: "T 1-26" } });
    fireEvent.change(screen.getByLabelText("Försäkringsreferens"), { target: { value: "SK-1" } });
    fireEvent.change(screen.getByLabelText("Beskrivning"), { target: { value: "B" } });
    expect(latest()).toEqual({
      title: "Bodelning A", matterType: "Bodelning", responsibleLawyerId: "u-bo",
      courtCaseNumber: "T 1-26", insuranceReference: "SK-1", description: "B",
    });
  });
});
