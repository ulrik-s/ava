/**
 * Test för TemplateEditor — formulärfält, tab-växling, variabel-sidebar, och
 * förhandsgranskningen ur motorn för motormallar (#2314) och ärendedokument (#2410).
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest-compat";
import { TemplateEditor } from "@/components/settings/template-editor";
import { NY_ARENDEDOKUMENTMALL } from "@/lib/shared/documents/templates/arendedokument";
import { STANDARD_TEMPLATES } from "@/lib/shared/documents/templates/standard";

const onSave = vi.fn();
const onCancel = vi.fn();
const createUrl = vi.fn((_: Blob) => "blob:mall");
const revokeUrl = vi.fn();

beforeEach(() => {
  onSave.mockReset();
  onCancel.mockReset();
  createUrl.mockClear();
  revokeUrl.mockClear();
  globalThis.URL.createObjectURL = createUrl;
  globalThis.URL.revokeObjectURL = revokeUrl;
});

const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: /Spara mall/i });

describe("TemplateEditor", () => {
  it("renderar grundfälten med initialvärden", () => {
    render(
      <TemplateEditor
        initialName="MittAvtal"
        initialDescription="Beskr"
        initialCategory="Kategori-X"
        initialContent="<p>Hej</p>"
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByDisplayValue("MittAvtal")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Beskr")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Kategori-X")).toBeInTheDocument();
    expect(screen.getByText(/Redigera/i)).toBeInTheDocument();
    expect(screen.getByText(/Förhandsgranskning/i)).toBeInTheDocument();
  });

  it("Spara mall är disabled när namn eller content saknas", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    const saveBtn = screen.getByRole<HTMLButtonElement>("button", { name: /Spara mall/i });
    expect(saveBtn.disabled).toBe(true);
  });

  it("Spara mall anropar onSave med trimmad data när mallen går att rita", async () => {
    render(
      <TemplateEditor
        initialName="X"
        initialContent={NY_ARENDEDOKUMENTMALL}
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    const inputs = screen.getAllByRole<HTMLInputElement>("textbox");
    // namnfält
    fireEvent.change(inputs[0]!, { target: { value: "  Mitt avtal  " } });
    await waitFor(() => expect(saveButton().disabled).toBe(false), { timeout: 5000 });
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({
      name: "Mitt avtal",
      description: "",
      category: "",
      content: NY_ARENDEDOKUMENTMALL,
    });
  });

  it("Avbryt anropar onCancel", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /^Avbryt$/i }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("växlar till Förhandsgranskning-tabben, som visar PDF:en ur ärendedokumentets exempel (#2410)", async () => {
    render(<TemplateEditor initialContent={NY_ARENDEDOKUMENTMALL} onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Förhandsgranskning/i }));
    expect((await screen.findByTitle("Förhandsgranskning", {}, { timeout: 5000 })).getAttribute("data")).toBe("blob:mall");
    expect(createUrl.mock.calls[0]?.[0].type).toBe("application/pdf");
  });

  it("Variabler-knappen visar och döljer sidebar", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    // Förvalt expanderade grupper: Ärende och Parter — variabler från dem syns
    expect(screen.getAllByText("{{matter.matterNumber}}").length).toBeGreaterThan(0);
    expect(screen.getAllByText("{{klient.name}}").length).toBeGreaterThan(0);
  });

  it("mallfälten säger \"part\": gruppen Parter är utfälld från början (#1647)", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    expect(screen.getByRole("button", { name: /Parter/ })).toBeInTheDocument();
    expect(screen.getByText("Alla parter (loop)")).toBeInTheDocument();
    expect(screen.getByText("Partens namn")).toBeInTheDocument();
  });

  it("klick på en variabel infogar tagg i editorn", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    const variable = screen.getAllByText("{{matter.matterNumber}}")[0]!;
    fireEvent.click(variable.closest("div")!);
    const textareas = screen.getAllByRole("textbox").filter(
      (el) => el.tagName === "TEXTAREA",
    ) as HTMLTextAreaElement[];
    const editor = textareas[0]!;
    expect(editor.value).toContain("{{matter.matterNumber}}");
  });

  it("växlar/expanderar grupper i variabel-sidebaren", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    // Grupp "Övrigt" är inte default-expanderad
    const ovrigt = screen.getByRole("button", { name: /Övrigt/i });
    fireEvent.click(ovrigt);
    expect(screen.getByText("{{today}}")).toBeInTheDocument();
    fireEvent.click(ovrigt);
    expect(screen.queryByText("{{today}}")).not.toBeInTheDocument();
  });

  it("panelen Variabler har grupperna ur listan, utan Tid & Utlägg (#2119)", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    for (const group of ["Ärende", "Organisation", "Parter", "Övrigt", "Hjälpfunktioner"]) {
      expect(screen.getByRole("button", { name: group })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /Tid & Utlägg/ })).not.toBeInTheDocument();
    expect(screen.getByText("Status (Aktivt, Stängt, Arkiverat)")).toBeInTheDocument();
  });

  it("platshållaren är ett exempel i layoutspråket, utan timeEntries (#2119, #2410)", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    const editor = screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA");
    const placeholder = editor?.getAttribute("placeholder") ?? "";
    expect(placeholder).toContain('<text style="rubrik1">{{matter.title}}</text>');
    expect(placeholder).toContain("{{klient.name}}");
    expect(placeholder).toContain("{{formatDate today}}");
    expect(placeholder).not.toContain("timeEntries");
  });

  it("uppdaterar content via textarea", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    const textareas = screen.getAllByRole("textbox").filter((el) => el.tagName === "TEXTAREA");
    const editor = textareas[0] as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "<h1>Hej</h1>" } });
    expect(editor.value).toBe("<h1>Hej</h1>");
  });

  it("disable-status under saving=true", () => {
    render(
      <TemplateEditor
        initialName="X"
        initialContent="C"
        onSave={onSave}
        onCancel={onCancel}
        saving
      />,
    );
    const btn = screen.getByRole<HTMLButtonElement>("button", { name: /Sparar…/i });
    expect(btn.disabled).toBe(true);
  });
});

describe("TemplateEditor för en motormall (#2314)", () => {
  const STANDARD = STANDARD_TEMPLATES.FAKTURA.source.template;
  const BROKEN = "<document>{{> stilar}}<foo/></document>";

  const renderEngine = (content: string) => render(
    <TemplateEditor initialName="Faktura" initialContent={content} kind="FAKTURA" onSave={onSave} onCancel={onCancel} />,
  );

  it("panelen Variabler visar vy-fälten, motorns hjälpare och delarna, inte HTML-mallarnas lista", () => {
    renderEngine(STANDARD);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    expect(screen.getByText("{{invoiceNumber}}")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ärende" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hjälpfunktioner" }));
    expect(screen.getByText("{{upper heading}}")).toBeInTheDocument();
    expect(screen.getByText("{{pageNumber}}")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delar" }));
    expect(screen.getByText("{{> brevhuvud}}")).toBeInTheDocument();
  });

  it("ritar PDF:en ur exemplet: Spara går när mallen går att rita, och fliken visar PDF:en", async () => {
    renderEngine(STANDARD);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Förhandsgranskning/i }));
    expect(screen.getByText("Ritar förhandsgranskningen…")).toBeInTheDocument();
    await waitFor(() => expect(saveButton().disabled).toBe(false), { timeout: 5000 });
    expect((await screen.findByTitle("Förhandsgranskning")).getAttribute("data")).toBe("blob:mall");
    expect(createUrl.mock.calls[0]?.[0].type).toBe("application/pdf");
    fireEvent.click(saveButton());
    expect(onSave).toHaveBeenCalledWith({ name: "Faktura", description: "", category: "", content: STANDARD });
  });

  it("ett fel i mallen visas med rad och element, och Spara är avstängt", async () => {
    renderEngine(BROKEN);
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent(/Rad \d+: <foo> är inte tillåtet i <document>/);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Förhandsgranskning/i }));
    expect(screen.getByText(/Mallen går inte att rita/)).toBeInTheDocument();
  });

  it("rättas mallen försvinner felet och PDF:en ritas om", async () => {
    renderEngine(BROKEN);
    await screen.findByRole("alert", {}, { timeout: 5000 });
    const editor = screen.getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA");
    if (!editor) throw new Error("textrutan saknas");
    fireEvent.change(editor, { target: { value: STANDARD } });
    await waitFor(() => expect(saveButton().disabled).toBe(false), { timeout: 5000 });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("blob-URL:en släpps när redigeraren stängs", async () => {
    const view = renderEngine(STANDARD);
    fireEvent.click(screen.getByRole("button", { name: /Förhandsgranskning/i }));
    await waitFor(() => expect(createUrl).toHaveBeenCalled(), { timeout: 5000 });
    view.unmount();
    expect(revokeUrl).toHaveBeenCalledWith("blob:mall");
  });

});

describe("TemplateEditor för ett ärendedokument (#2410)", () => {
  it("panelen Variabler visar ärendets grupper, brevfälten, motorns hjälpare och ärendedokumentets delar", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /Variabler/i }));
    fireEvent.click(screen.getByRole("button", { name: "Brevet" }));
    expect(screen.getByText("{{recipientLines}}")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hjälpfunktioner" }));
    expect(screen.getByText("{{upper heading}}")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delar" }));
    for (const part of ["stilar", "dokumentstilar", "brevhuvud", "sidfot"]) expect(screen.getByText(`{{> ${part}}}`)).toBeInTheDocument();
    expect(screen.queryByText("{{> betalningsuppgifter}}")).not.toBeInTheDocument();
  });

  it("ett felstavat fält fångas när mallen skrivs: förhandsgranskningen är strikt och Spara är avstängt", async () => {
    render(<TemplateEditor initialName="X" initialContent={NY_ARENDEDOKUMENTMALL.replace("{{matter.title}}", "{{matter.titel}}")} onSave={onSave} onCancel={onCancel} />);
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toHaveTextContent(/titel/);
    expect(saveButton().disabled).toBe(true);
  });

  it("en HTML-mall går inte att spara förrän den är skriven i layoutspråket", async () => {
    render(<TemplateEditor initialName="X" initialContent="<p>{{matter.title}}</p>" onSave={onSave} onCancel={onCancel} />);
    await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(saveButton().disabled).toBe(true);
  });

  it("orsaken visas när en HTML-mall inte kunde göras om", () => {
    render(<TemplateEditor initialName="X" initialContent="<table></table>" conversionError="Mallen innehåller <table>." onSave={onSave} onCancel={onCancel} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Skriven i HTML och kunde inte göras om automatiskt (Mallen innehåller <table>). Skriv om den i layoutspråket för att kunna spara den.",
    );
  });

  it("utan orsak visas ingen rad om HTML", () => {
    render(<TemplateEditor onSave={onSave} onCancel={onCancel} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
