/**
 * Ärendedokumentens vy-modell (#2407): HTML-mallarnas kontext oförändrad plus
 * brevfälten som delarna `brevhuvud` och `sidfot` läser, byggda med fakturans
 * funktioner.
 */
import { describe, it, expect } from "vitest-compat";
import { buildTemplateContext } from "@/lib/client/templates/build-template-context";
import { buildMatterDocumentView } from "@/lib/client/templates/matter-document-view";
import { orgImageSchema } from "@/lib/shared/org-image";
import { FULL, matter } from "../../../helpers/template-context-fixture";

const IMAGE = orgImageSchema.parse(
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
);
const SEAL = orgImageSchema.parse("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==");

const WITH_LETTER = {
  ...FULL,
  organization: { ...FULL.organization, orgNumber: "556000-0000", website: "https://www.byra.se/", logo: IMAGE, footerSeal: SEAL },
};

describe("buildMatterDocumentView", () => {
  it("HTML-mallarnas kontext står kvar oförändrad", () => {
    const view = buildMatterDocumentView(WITH_LETTER);
    expect(view).toMatchObject(buildTemplateContext(WITH_LETTER));
    expect(view.organization).toEqual(buildTemplateContext(WITH_LETTER).organization);
    expect(view.organization).not.toHaveProperty("logo");
  });

  it("brevfälten: logga, sigill och byråns uppgifter i sidfoten", () => {
    const view = buildMatterDocumentView(WITH_LETTER);
    expect({
      logo: view.logo, footerSeal: view.footerSeal, organizationName: view.organizationName,
      organizationPhone: view.organizationPhone, organizationWebsite: view.organizationWebsite,
      organizationBankgiro: view.organizationBankgiro, organizationVatNumber: view.organizationVatNumber,
    }).toEqual({
      logo: IMAGE, footerSeal: SEAL, organizationName: "Demo Advokatbyrå",
      organizationPhone: "08-123", organizationWebsite: "www.byra.se",
      organizationBankgiro: "123-4567", organizationVatNumber: "SE556000000001",
    });
  });

  it("fönsteradressen: mottagarens namn och postadress, radbruten på komman", () => {
    const contacts = matter().contacts.map((c) =>
      c.role === "MOTPART" ? { ...c, contact: { ...c.contact, address: "Lillgatan 2, 222 22 Lund" } } : c);
    expect(buildMatterDocumentView({ ...FULL, matter: matter({ contacts }) }).recipientLines)
      .toEqual(["Bo Berg", "Lillgatan 2", "222 22 Lund"]);
  });

  it("utan mottagare, klient, logga och sigill: tomma brevfält", () => {
    const view = buildMatterDocumentView({ matter: matter({ contacts: [] }), recipientId: null });
    expect(view).toMatchObject({
      recipient: null, klient: null, recipientLines: [], logo: null, footerSeal: null, organizationName: "",
      organizationPhone: "", organizationWebsite: "", organizationBankgiro: "", organizationVatNumber: "",
    });
  });
});
