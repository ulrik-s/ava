/**
 * Test för SettingsPage — logga/sidfotsmärke, WebDAV, kontor, kontaktuppgifter.
 */

import { screen, fireEvent, waitFor, waitForElementToBeRemoved } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import SettingsPage from "@/app/settings/page";
import { SECTION_CARD_CLASS } from "@/components/ui/section-tone";
import { requestUrl } from "@/lib/shared/request-url";
import { TINY_PNG, TINY_PNG_BYTES } from "../../../helpers/tiny-images";
import { invalidatedPaths, never } from "../../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedDataTable, seedQuery, type SeededTrpcRender } from "../../../helpers/trpc-seeded";

/** Byråns inställningar i cachen; `undefined` = frågan laddar fortfarande. */
let settingsData: Record<string, unknown> | undefined;
let officesData: Array<Record<string, unknown>> = [];
/** Svaret på `organization.updateSettings` (kastar = felet visas). */
let updateSettingsReply: (input: unknown) => unknown = () => ({});
let view: SeededTrpcRender | undefined;

/** Renderar sidan under den nya tRPC-bindningen, med inställningar och kontor i cachen. */
function render(ui: React.ReactElement): SeededTrpcRender {
  view = renderWithSeededTrpc(ui, {
    "organization.getSettings": never,
    "organization.updateSettings": (input) => updateSettingsReply(input),
    "organization.addOffice": () => ({}),
    "organization.updateOffice": () => ({}),
    "organization.deleteOffice": () => ({}),
  }, (t, qc) => {
    // Standardåtgärdernas tabell (DataTable, #1146) läser vy-val och den inloggade.
    seedDataTable("list.standard-atgarder", undefined, { id: "u1", role: "ADMIN" })(t, qc);
    if (settingsData) seedQuery(qc, t.organization.getSettings.queryKey(), settingsData);
    seedQuery(qc, t.organization.listOffices.queryKey(), officesData);
  });
  return view;
}

/** Indata till en procedur, i ordning. */
function inputs(path: string): Array<Record<string, unknown>> {
  return (view?.fake.calls ?? []).filter((c) => c.path === path).map((c) => c.input as Record<string, unknown>);
}
const lastSettingsUpdate = (): Record<string, unknown> | undefined => inputs("organization.updateSettings").at(-1);
const invalidated = (): string[] => (view ? invalidatedPaths(view.invalidate) : []);

// DatasourceSection har egna tester (firma-settings-panel.test.tsx).
// Stubba ut den här så vi inte krockar med dess Spara-knapp + checkbox.
// Dockytan (#1184) kräver en riktig webbläsarlayout — här renderas huvudet och
// alla paneler efter varandra, synkront, så testerna kan granska innehållet.
vi.mock("@/components/layout/panel-page", () => ({
  PanelPage: ({ header, panels }: { header: React.ReactNode; panels: ReadonlyArray<{ id: string; render: () => React.ReactNode }> }) => (
    <>{header}{panels.map((p) => <div key={p.id} data-panel={p.id}>{p.render()}</div>)}</>
  ),
}));

// Frister (#1912) skriver den nya tRPC-bindningen och har egna tester
// (watchlist-thresholds-section.test.tsx); här räcker att panelen finns.
vi.mock("@/app/settings/_watchlist-thresholds-section", () => ({
  WatchlistThresholdsSection: () => <div data-testid="watchlist-thresholds" />,
}));
// Resor (#2294) likaså (travel-places-section.test.tsx).
vi.mock("@/app/settings/_travel-places-section", () => ({
  TravelPlacesSection: () => <div data-testid="travel-places" />,
}));
// Betalningsvillkoret (#2265) likaså (payment-term-section.test.tsx).
vi.mock("@/app/settings/_payment-term-section", () => ({
  PaymentTermSection: () => <div data-testid="payment-term" />,
}));

vi.mock("@/components/settings/datasource-section", () => ({
  DatasourceSection: () => null,
}));
// OrgDefaultsSection har separat täckning — stubba ut för isolering.
vi.mock("@/components/settings/org-defaults-section", () => ({
  OrgDefaultsSection: () => null,
}));
// LedgerAccountsSection har separat täckning — stubba ut för isolering.
vi.mock("@/components/settings/ledger-accounts-section", () => ({
  LedgerAccountsSection: () => null,
}));

vi.mock("@/components/settings/fortnox-section", () => ({
  FortnoxSection: () => null,
}));

vi.mock("@/components/sync/sync-devices-section", () => ({
  SyncDevicesSection: () => <div data-testid="sync-devices-section" />,
}));
// Backup-panelen (#1431) finns bara för admin mot en server med backup.
const backupVisible = { value: false };
vi.mock("@/lib/client/backend/server-backup", () => ({ useCanSeeBackup: () => backupVisible.value }));
vi.mock("@/components/settings/backup-section", () => ({ BackupSection: () => <div data-testid="backup-section" /> }));
beforeEach(() => {
  settingsData = {
    name: "Byrå AB",
    orgNumber: "556677-8899",
    address: "Storgatan 1",
    phone: "08-123",
    email: "info@byra.se",
    bankgiro: "123-4567",
  };
  officesData = [];
  updateSettingsReply = () => ({});
  view = undefined;
  backupVisible.value = false;

  // Inga riktiga nätverksanrop från sidans sektioner i enhetstestet.
  global.fetch = vi.fn((url: string | URL | Request) => Promise.reject(new Error(`unexpected fetch: ${requestUrl(url)}`))) as typeof fetch;

  // Mock clipboard
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(() => Promise.resolve()) },
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("SettingsPage", () => {
  it("visar laddartext under fetch", () => {
    settingsData = undefined;
    render(<SettingsPage />);
    expect(screen.getByText(/Laddar inställningar/i)).toBeInTheDocument();
  });

  it("panelen Frister har sin inledning och tröskelsektionen (#1912)", () => {
    const { container } = render(<SettingsPage />);
    const panel = container.querySelector('[data-panel="watchlist"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("När ett ärende hamnar under Bör faktureras i Frister (admin).");
    expect(screen.getByTestId("watchlist-thresholds")).toBeInTheDocument();
  });

  it("panelen Resor har sin inledning och platslistan (#2294)", () => {
    const { container } = render(<SettingsPage />);
    const panel = container.querySelector('[data-panel="resor"]');
    expect(panel?.textContent).toContain("Platser som juristerna reser till, med restid och mil tur och retur från kontoret.");
    expect(panel?.querySelector('[data-testid="travel-places"]')).not.toBeNull();
  });

  it("betalningsvillkoret står i panelen Byråns uppgifter (#2265)", () => {
    const { container } = render(<SettingsPage />);
    const panel = container.querySelector('[data-panel="org"]');
    expect(panel?.querySelector('[data-testid="payment-term"]')).not.toBeNull();
  });

  it("Backup-panelen bara för den som får se den (#1431)", () => {
    const { container, unmount } = render(<SettingsPage />);
    expect(container.querySelector('[data-panel="backup"]')).toBeNull();
    unmount();
    backupVisible.value = true;
    render(<SettingsPage />);
    expect(screen.getByTestId("backup-section")).toBeInTheDocument();
    expect(screen.getByText(/Ta en krypterad backup nu/)).toBeInTheDocument();
  });

  it("renderar huvudsektioner", async () => {
    render(<SettingsPage />);
    expect(screen.getByRole("heading", { name: /^Inställningar$/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Logotyp/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Kontor$/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Kontaktuppgifter/i })).toBeInTheDocument();
  });

  it("rutornas avdelningar har tunn ram och 8 px luft (SECTION_CARD_CLASS, #1847)", () => {
    render(<SettingsPage />);
    for (const name of [/^Kontor$/, /Kontaktuppgifter/]) {
      const card = screen.getByRole("heading", { name }).closest("div.rounded-lg");
      expect(card?.className).toBe(SECTION_CARD_CLASS);
    }
    const preview = screen.getByText(/Förhandsgranskning av sidfot/).parentElement;
    expect(preview?.className.split(" ")).toContain("p-2");
    expect(preview?.className).not.toMatch(/p-4|mb-5/);
    expect(screen.getByText(/Visas i genererade dokument/).className.split(" ")).toContain("mb-2");
  });

  it("populerar form från settings.data och visar i förhandsgranskning", () => {
    render(<SettingsPage />);
    expect(screen.getByDisplayValue("Byrå AB")).toBeInTheDocument();
    expect(screen.getByDisplayValue("556677-8899")).toBeInTheDocument();
    // Preview slår ihop fälten
    expect(screen.getByText(/Org\.nr 556677-8899/)).toBeInTheDocument();
  });

  // Kontaktuppgifter auto-sparas (debounce 800ms) — ingen separat Spara-knapp.
  it("auto-sparar kontaktuppgifter (debounce) vid ändring", async () => {
    render(<SettingsPage />);
    const nameInput = screen.getByDisplayValue<HTMLInputElement>("Byrå AB");
    fireEvent.change(nameInput, { target: { value: "Byrå AB" } });
    await waitFor(() => expect(lastSettingsUpdate()).toMatchObject({ name: "Byrå AB" }), { timeout: 2000 });
  });

  it("timpriser: sparat öre-pris visas i kr/h per kategori; tomt ärver timarvodet (#1206)", () => {
    settingsData = { ...settingsData, hourlyRates: { ARBETE: 250000, TIDSSPILLAN: 150000 } };
    render(<SettingsPage />);
    expect(screen.getByLabelText(/^Timarvode \(kr/)).toHaveProperty("value", "2500");
    expect(screen.getByLabelText(/^Tidsspillan \(kr/)).toHaveProperty("value", "1500");
    expect(screen.getByLabelText<HTMLInputElement>(/^Tidsspillan helg\/kväll/).placeholder).toMatch(/^ärvs: 2\s500\skr\/h$/);
  });

  it("timpriser: kr/h i fältet, hela kartan sparas i öre; tömt fält tar bort kategorin", async () => {
    render(<SettingsPage />);
    const tidsspillan = screen.getByLabelText(/^Tidsspillan \(kr/);
    fireEvent.change(tidsspillan, { target: { value: "1500" } });
    await waitFor(() => expect(lastSettingsUpdate()).toMatchObject({ hourlyRates: { TIDSSPILLAN: 150000 } }), { timeout: 2000 });
    fireEvent.change(tidsspillan, { target: { value: "" } });
    await waitFor(() => expect(lastSettingsUpdate()?.hourlyRates).toEqual({}), { timeout: 2000 });
  });

  it("öppnar formuläret för att lägga till kontor och sparar", async () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Lägg till kontor/i }));
    const nameInput = screen.getByPlaceholderText(/t\.ex\. Stockholm/i);
    fireEvent.change(nameInput, { target: { value: "Göteborg" } });
    // Det finns två "Spara"-knappar (en för office-formuläret, en för kontaktuppgifter).
    // Office-formuläret renderas först → välj första.
    const saveButtons = screen.getAllByRole("button", { name: /^Spara/i });
    fireEvent.click(saveButtons[0]!);
    await waitFor(() => expect(inputs("organization.addOffice")).toHaveLength(1));
    expect(inputs("organization.addOffice")[0]).toMatchObject({ name: "Göteborg" });
  });

  it("listar existerande kontor", () => {
    officesData = [
      {
        id: "o1",
        name: "Stockholm",
        address: "Storgatan 1",
        phone: "08-1",
        email: "sthlm@x.se",
        isMain: true,
      },
    ];
    render(<SettingsPage />);
    expect(screen.getByText("Stockholm")).toBeInTheDocument();
    // "Huvudkontor" finns som både tag (för isMain) och som checkbox-label
    expect(screen.getAllByText(/Huvudkontor/i).length).toBeGreaterThan(0);
  });

  it("visar fetcher-fel från updateSettings", async () => {
    settingsData = { ...settingsData, footerSeal: TINY_PNG };
    updateSettingsReply = () => { throw new Error("Något fel"); };
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Ta bort/ }));
    expect(await screen.findByText(/Något fel/i)).toBeInTheDocument();
  });

  it("uppdaterar byråns namn-input och auto-sparar med nytt värde", async () => {
    render(<SettingsPage />);
    const nameInput = screen.getByDisplayValue<HTMLInputElement>("Byrå AB");
    fireEvent.change(nameInput, { target: { value: "Ny Byrå AB" } });
    await waitFor(() => expect(lastSettingsUpdate()?.name).toBe("Ny Byrå AB"), { timeout: 2000 });
  });

  it("uppdaterar bankgiro-input", () => {
    render(<SettingsPage />);
    const bg = screen.getByDisplayValue<HTMLInputElement>("123-4567");
    fireEvent.change(bg, { target: { value: "999-9999" } });
    expect(bg.value).toBe("999-9999");
  });

  it("startar redigering av befintligt kontor och anropar updateOffice", async () => {
    officesData = [
      {
        id: "o1",
        name: "Stockholm",
        address: "S 1",
        phone: "08-1",
        email: "s@x.se",
        isMain: true,
      },
    ];
    render(<SettingsPage />);
    const editBtn = screen.getByRole("button", { name: /Redigera/i });
    fireEvent.click(editBtn);
    // Edit-formulär nu öppen — spara-knapp finns
    const saveBtn = screen.getAllByRole("button", { name: /^Spara/i })[0]!;
    fireEvent.click(saveBtn);
    await waitFor(() => expect(inputs("organization.updateOffice")).toHaveLength(1));
    expect(inputs("organization.updateOffice")[0]).toMatchObject({ id: "o1", name: "Stockholm" });
  });

  it("anropar deleteOffice när Ta bort klickas", async () => {
    officesData = [
      { id: "o2", name: "Malmö", address: null, phone: null, email: null, isMain: false },
    ];
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Ta bort/i }));
    await waitFor(() => expect(inputs("organization.deleteOffice")).toEqual([{ id: "o2" }]));
  });

  it("Avbryt i nytt kontor-formulär stänger formuläret", () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Lägg till kontor/i }));
    const nameInput = screen.getByPlaceholderText(/t\.ex\. Stockholm/i);
    expect(nameInput).toBeInTheDocument();
    // Avbryt-knappen i formuläret har title=Avbryt
    fireEvent.click(screen.getByRole("button", { name: /Avbryt/i }));
    expect(screen.queryByPlaceholderText(/t\.ex\. Stockholm/i)).not.toBeInTheDocument();
  });

  it("togglar Huvudkontor-checkboxen i nytt kontor", () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Lägg till kontor/i }));
    const isMainCheckbox = screen.getByRole<HTMLInputElement>("checkbox");
    expect(isMainCheckbox.checked).toBe(false);
    fireEvent.click(isMainCheckbox);
    expect(isMainCheckbox.checked).toBe(true);
  });

  it("Spara-knappen i kontor är disabled när namn är tomt", () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Lägg till kontor/i }));
    const saveButtons = screen.getAllByRole("button", { name: /^Spara/i });
    const officeSave = saveButtons[0] as HTMLButtonElement;
    expect(officeSave.disabled).toBe(true);
  });

  it("uppdaterar email, telefon, address och auto-sparar", async () => {
    render(<SettingsPage />);
    const emailInput = screen.getByDisplayValue<HTMLInputElement>("info@byra.se");
    fireEvent.change(emailInput, { target: { value: "ny@byra.se" } });
    const phoneInput = screen.getByDisplayValue<HTMLInputElement>("08-123");
    fireEvent.change(phoneInput, { target: { value: "08-999" } });
    const addressInput = screen.getByDisplayValue<HTMLInputElement>("Storgatan 1");
    fireEvent.change(addressInput, { target: { value: "Lillgatan 2" } });
    // Debounce coalescar de tre ändringarna → sista mutate har alla värden.
    await waitFor(() => {
      const arg = lastSettingsUpdate();
      expect(arg?.email).toBe("ny@byra.se");
      expect(arg?.phone).toBe("08-999");
      expect(arg?.address).toBe("Lillgatan 2");
    }, { timeout: 2000 });
  });

  it("renderar adress, telefon och e-post i kontor-listrad", () => {
    officesData = [
      {
        id: "o1",
        name: "Stockholm",
        address: "Storgatan 1",
        phone: "08-1",
        email: "sthlm@x.se",
        isMain: false,
      },
    ];
    render(<SettingsPage />);
    const allText = document.body.textContent || "";
    expect(allText).toContain("Storgatan 1");
    expect(allText).toContain("08-1");
    expect(allText).toContain("sthlm@x.se");
  });

  it("ändrar adress i edit-formulär för kontor", () => {
    officesData = [
      {
        id: "o1",
        name: "Stockholm",
        address: "Gamla",
        phone: null,
        email: null,
        isMain: false,
      },
    ];
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    const addressInput = screen.getByDisplayValue<HTMLInputElement>("Gamla");
    fireEvent.change(addressInput, { target: { value: "Ny adress" } });
    expect(addressInput.value).toBe("Ny adress");
  });

  it("laddar upp logotyp → sparas direkt på organisationen som data-URL (#1218)", async () => {
    render(<SettingsPage />);
    const input = screen.getByLabelText("Logotyp — välj fil");
    fireEvent.change(input, { target: { files: [new File([TINY_PNG_BYTES], "logo.png", { type: "image/png" })] } });
    await waitFor(() => expect(inputs("organization.updateSettings")).toEqual([{ logo: TINY_PNG }]));
  });

  it("sidfotsmärket visas och kan tas bort", async () => {
    settingsData = { ...settingsData, footerSeal: TINY_PNG };
    render(<SettingsPage />);
    expect(screen.getByRole("img", { name: "Sidfotsmärke" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ta bort/ }));
    await waitFor(() => expect(inputs("organization.updateSettings")).toEqual([{ footerSeal: null }]));
  });

  it("webbplatsen auto-sparas med kontaktuppgifterna", async () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByLabelText("Webbplats"), { target: { value: "https://www.byra.se" } });
    await waitFor(() => expect(lastSettingsUpdate()).toMatchObject({ website: "https://www.byra.se" }), { timeout: 2000 });
  });


  // ── Mutationernas svar och de sista fälten (#1907) ──────────────────────

  it("Organisationsnummer och Gränsbelopp aconto auto-sparas; aconto i kr blir öre", async () => {
    render(<SettingsPage />);
    fireEvent.change(screen.getByLabelText("Organisationsnummer"), { target: { value: "559999-0000" } });
    fireEvent.change(screen.getByLabelText("Gränsbelopp aconto (kr)"), { target: { value: "2000" } });
    await waitFor(() => expect(lastSettingsUpdate()).toMatchObject({ orgNumber: "559999-0000", accontoThresholdOre: 200000 }), { timeout: 2000 });
  });

  it("när sparningen lyckas visas ✓ Sparat, som försvinner efter 2,5 s", async () => {
    render(<SettingsPage />);
    expect(screen.queryByText("✓ Sparat")).toBeNull();
    // Formuläret sparas av sig självt (debounce 800 ms) när inställningarna lästs in.
    expect(await screen.findByText("✓ Sparat", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(inputs("organization.updateSettings")).toHaveLength(1);
    expect(invalidated()).toEqual(["organization.getSettings"]);
    await waitForElementToBeRemoved(() => screen.queryByText("✓ Sparat"), { timeout: 4000 });
  }, 10000);

  it("ett sparat nytt kontor stänger formuläret och hämtar om kontoren", async () => {
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Lägg till kontor/i }));
    fireEvent.change(screen.getByPlaceholderText(/t\.ex\. Stockholm/i), { target: { value: "Göteborg" } });
    fireEvent.click(screen.getAllByRole("button", { name: /^Spara/i })[0]!);
    await waitForElementToBeRemoved(() => screen.queryByPlaceholderText(/t\.ex\. Stockholm/i));
    await waitFor(() => expect(invalidated()).toContain("organization.listOffices"));
  });

  it("ett ändrat kontor stänger redigeringen när det sparats, och Avbryt stänger den utan att spara", async () => {
    officesData = [{ id: "o1", name: "Stockholm", address: null, phone: null, email: null, isMain: false }];
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    expect(screen.getByDisplayValue("Stockholm")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /^Spara/i })[0]!);
    await waitForElementToBeRemoved(() => screen.queryByDisplayValue("Stockholm"));
    await waitFor(() => expect(invalidated()).toContain("organization.listOffices"));

    fireEvent.click(screen.getByRole("button", { name: /Redigera/i }));
    fireEvent.click(screen.getByRole("button", { name: /Avbryt/i }));
    expect(screen.queryByDisplayValue("Stockholm")).toBeNull();
    expect(inputs("organization.updateOffice")).toHaveLength(1);
  });

  it("ett borttaget kontor hämtar om kontoren", async () => {
    officesData = [{ id: "o2", name: "Malmö", address: null, phone: null, email: null, isMain: false }];
    render(<SettingsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Ta bort/i }));
    await waitFor(() => expect(invalidated()).toContain("organization.listOffices"));
  });
});
