"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTRPC } from "@/lib/client/trpc";
import { mileageRateKrPerMil } from "@/lib/shared/mileage-rate";
import { matchingTravelPlaces, travelPlacesOf, type TravelPlace } from "@/lib/shared/travel-places";
import { suggestTravel, travelCalls, withTravelMode, type TravelCalls, type TravelMode, type TravelSuggestion } from "@/lib/shared/travel-suggestion";

/** Resförslaget för en ny arbetspost och det som ändrar det. */
export interface TravelSuggestionApi {
  /** Platserna beskrivningen nämner, längst restid först. */
  matches: TravelPlace[];
  /** Förslaget som visas, eller null när beskrivningen inte nämner någon plats. */
  suggestion: TravelSuggestion | null;
  /** Juristen har ändrat en rad. */
  edit: (s: TravelSuggestion) => void;
  /** Byt plats: raderna fylls i på nytt ur listan. */
  pickPlace: (placeId: string) => void;
  /** Byt färdsätt: utläggen fylls i på nytt. */
  setMode: (mode: TravelMode) => void;
  /** Anropen raderna ger, med arbetspostens datum. */
  calls: (date: string) => TravelCalls;
  /** Glöm ändringarna (formuläret nollställs). */
  reset: () => void;
}

/** Ändringarna gäller bara så länge deras plats finns bland träffarna. */
function current(edited: TravelSuggestion | null, matches: TravelPlace[], krPerMil: number | null): TravelSuggestion | null {
  if (edited && matches.some((p) => p.id === edited.placeId)) return edited;
  const first = matches[0];
  return first ? suggestTravel(first, "BIL", krPerMil) : null;
}

/**
 * Resförslaget (#2295) ur byråns platslista och juristens kr/mil. Det följer
 * beskrivningen medan man skriver: förvald är platsen med längst restid.
 */
export function useTravelSuggestion(description: string): TravelSuggestionApi {
  const t = useTRPC();
  const settings = useQuery(t.organization.getSettings.queryOptions());
  const me = useQuery(t.user.current.queryOptions());
  const [edited, setEdited] = useState<TravelSuggestion | null>(null);
  const places = travelPlacesOf(settings.data ?? {});
  const matches = matchingTravelPlaces(description, places);
  const krPerMil = mileageRateKrPerMil(me.data?.mileageRate);
  const suggestion = current(edited, matches, krPerMil);
  const placeOf = (id: string | undefined): TravelPlace | undefined => matches.find((p) => p.id === id);

  return {
    matches,
    suggestion,
    edit: setEdited,
    pickPlace: (placeId) => {
      const place = placeOf(placeId);
      if (place) setEdited(suggestTravel(place, suggestion?.mode ?? "BIL", krPerMil));
    },
    setMode: (mode) => {
      const place = placeOf(suggestion?.placeId);
      if (place && suggestion) setEdited(withTravelMode(suggestion, place, mode, krPerMil));
    },
    calls: (date) => travelCalls(suggestion, date),
    reset: () => setEdited(null),
  };
}
