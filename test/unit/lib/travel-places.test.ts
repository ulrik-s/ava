/**
 * Byråns reseplatser (#2293): schemat, normaliseringen när byrån sparar och
 * vilka platser en text nämner. Platserna är påhittade.
 */
import { describe, expect, it } from "vitest-compat";
import { TIME_NOT_ALLOWED_MESSAGE } from "@/lib/shared/time-hours";
import {
  matchingTravelPlaces, normalizeTravelPlaces, travelPlacesOf, travelPlaceSchema, travelPlacesInputSchema, type TravelPlace,
} from "@/lib/shared/travel-places";

const place = (over: Partial<TravelPlace> & { id: string }): TravelPlace => ({
  name: `Plats ${over.id}`, keywords: [over.id], minutes: 60, mil: 4, text: null, ...over,
});

describe("travelPlaceSchema", () => {
  it("tar emot en plats med och utan mil och egen text", () => {
    expect(travelPlaceSchema.parse(place({ id: "a" }))).toEqual(place({ id: "a" }));
    expect(travelPlaceSchema.parse(place({ id: "b", mil: null, text: "Resa" }))).toMatchObject({ mil: null, text: "Resa" });
  });

  it("avvisar tomt namn, restid 0 och mil 0", () => {
    expect(travelPlaceSchema.safeParse(place({ id: "a", name: "" })).success).toBe(false);
    expect(travelPlaceSchema.safeParse(place({ id: "a", minutes: 0 })).success).toBe(false);
    expect(travelPlaceSchema.safeParse(place({ id: "a", mil: 0 })).success).toBe(false);
  });

  it("läser en sparad plats med en restid utanför tidsrutnätet", () => {
    expect(travelPlaceSchema.parse(place({ id: "a", minutes: 20 })).minutes).toBe(20);
  });
});

describe("travelPlacesInputSchema", () => {
  it("avvisar en otillåten restid och felet namnger platsen", () => {
    const res = travelPlacesInputSchema.safeParse([place({ id: "a", name: "Exempelby tingsrätt", minutes: 20 })]);
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]).toMatchObject({ path: [0, "minutes"], message: `Platsen ”Exempelby tingsrätt”: ${TIME_NOT_ALLOWED_MESSAGE}` });
  });

  it("tar emot tillåtna restider", () => {
    expect(travelPlacesInputSchema.parse([place({ id: "a", minutes: 90 })])).toHaveLength(1);
  });
});

describe("normalizeTravelPlaces", () => {
  it("trimmar texterna och slänger poster utan namn", () => {
    const out = normalizeTravelPlaces([
      place({ id: " a ", name: "  Exempelby tingsrätt ", text: "  Resa till tingsrätten " }),
      place({ id: "b", name: "   " }),
    ]);
    expect(out).toEqual([place({ id: "a", name: "Exempelby tingsrätt", keywords: ["a"], text: "Resa till tingsrätten" })]);
  });

  it("sökorden trimmas, tomma och dubbletter tas bort", () => {
    const [out] = normalizeTravelPlaces([place({ id: "a", keywords: [" exempelby ", "", "  ", "exempelby", "häktet"] })]);
    expect(out?.keywords).toEqual(["exempelby", "häktet"]);
  });

  it("en post utan sökord får namnet som enda sökord", () => {
    const [out] = normalizeTravelPlaces([place({ id: "a", name: " Exempelby ", keywords: [" "] })]);
    expect(out?.keywords).toEqual(["Exempelby"]);
  });

  it("dubbletter av id: sista vinner", () => {
    const out = normalizeTravelPlaces([place({ id: "a", minutes: 30 }), place({ id: "b" }), place({ id: "a", minutes: 90 })]);
    expect(out.map((p) => [p.id, p.minutes])).toEqual([["a", 90], ["b", 60]]);
  });

  it("en tom egen text blir null", () => {
    const [out] = normalizeTravelPlaces([place({ id: "a", text: "   " })]);
    expect(out?.text).toBeNull();
  });
});

describe("matchingTravelPlaces", () => {
  const by = place({ id: "by", name: "Exempelby tingsrätt", keywords: ["exempelby"], minutes: 120 });
  const tr = place({ id: "tr", name: "Tingsrätten", keywords: ["tingsrätt"], minutes: 30 });

  it("ett sökord matchar utan hänsyn till stora och små bokstäver, i början av ett ord", () => {
    expect(matchingTravelPlaces("Förhandling vid Exempelbys tingsrätt", [by]).map((p) => p.id)).toEqual(["by"]);
    expect(matchingTravelPlaces("EXEMPELBY", [by])).toHaveLength(1);
    expect(matchingTravelPlaces("Möte i tingsrätten", [tr])).toHaveLength(1);
  });

  it("matchar inte mitt i ett ord", () => {
    const ratt = place({ id: "r", keywords: ["rätt"] });
    expect(matchingTravelPlaces("Möte i tingsrätten", [ratt])).toEqual([]);
    expect(matchingTravelPlaces("x2exempelby", [by])).toEqual([]);
  });

  it("å, ä och ö räknas som bokstäver: inget mitt i ett ord efter dem", () => {
    const ore = place({ id: "o", keywords: ["ödeby"] });
    expect(matchingTravelPlaces("Resa till Ödeby", [ore])).toHaveLength(1);
    expect(matchingTravelPlaces("Resa till Åödeby", [ore])).toEqual([]);
    expect(matchingTravelPlaces("häktet", [place({ id: "h", keywords: ["äktet"] })])).toEqual([]);
  });

  it("sökord med specialtecken matchas bokstavligt", () => {
    expect(matchingTravelPlaces("Mål T 1.2 (a)", [place({ id: "t", keywords: ["T 1.2 (a)"] })])).toHaveLength(1);
    expect(matchingTravelPlaces("T 112 a", [place({ id: "t", keywords: ["T 1.2 (a)"] })])).toEqual([]);
  });

  it("ett tomt sökord matchar ingenting", () => {
    expect(matchingTravelPlaces("vad som helst", [place({ id: "t", keywords: [" "] })])).toEqual([]);
  });

  it("flera träffar: längst restid först, sedan namn i svensk ordning", () => {
    const a = place({ id: "a", name: "Östby", keywords: ["möte"], minutes: 60 });
    const b = place({ id: "b", name: "Zby", keywords: ["möte"], minutes: 60 });
    expect(matchingTravelPlaces("Möte i Exempelby tingsrätt", [tr, a, b, by]).map((p) => p.id)).toEqual(["by", "b", "a", "tr"]);
  });

  it("ingen träff ger en tom lista", () => {
    expect(matchingTravelPlaces("Telefonsamtal med klienten", [by, tr])).toEqual([]);
  });
});

describe("travelPlacesOf", () => {
  it("ger byråns platser, och en tom lista när fältet saknas eller är null", () => {
    expect(travelPlacesOf({ travelPlaces: [place({ id: "a" })] })).toEqual([place({ id: "a" })]);
    expect(travelPlacesOf({})).toEqual([]);
    expect(travelPlacesOf({ travelPlaces: null })).toEqual([]);
  });
});
