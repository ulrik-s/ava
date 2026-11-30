/**
 * Test för EventsPanel — rendering av events, accept/dismiss, .ics-länk.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest-compat";
import { EventsPanel } from "@/components/matter/events-panel";
import { asId } from "@/lib/shared/schemas/ids";
import { callsTo } from "../../helpers/trpc-both-fake";
import { fakeTrpcLink, invalidatedPaths, never, TrpcTestProvider } from "../../helpers/trpc-fake";
import { renderWithSeededTrpc, seedQuery, type SeededTrpcRender } from "../../helpers/trpc-seeded";

type Event = {
  id: string;
  title: string;
  eventType: string | null;
  startAt: Date;
  endAt: Date | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  status: string;
  document: { title: string | null; fileName: string };
};

let events: Event[] = [];

const M = asId<"MatterId">("m1");

/** Renderar med `document.events` redan i cachen, som efter första hämtningen. */
function renderPanel(): SeededTrpcRender {
  return renderWithSeededTrpc(<EventsPanel matterId={M} />, {
    "document.events": () => events,
    "document.rejectEvent": () => ({}),
  }, (t, qc) => seedQuery(qc, t.document.events.queryKey({ matterId: M }), events));
}

beforeEach(() => { events = []; });

const baseEvent = (overrides: Partial<Event> = {}): Event => ({
  id: "e1",
  title: "Huvudförhandling",
  eventType: "Förhandling",
  startAt: new Date("2099-06-15T10:00:00.000Z"),
  endAt: new Date("2099-06-15T12:00:00.000Z"),
  allDay: false,
  location: "Stockholms tingsrätt",
  description: "Sal 5",
  status: "PENDING",
  document: { title: "Kallelse", fileName: "kallelse.pdf" },
  ...overrides,
});

describe("EventsPanel", () => {
  it("renderar inget vid isLoading", () => {
    const fake = fakeTrpcLink({ "document.events": never });
    const { container } = render(<TrpcTestProvider link={fake.link}><EventsPanel matterId={M} /></TrpcTestProvider>);
    expect(container).toBeEmptyDOMElement();
  });

  it("visar ett förklarande tomtillstånd när events är tomt (#1213)", () => {
    events = [];
    renderPanel();
    expect(screen.getByText(/Inga tidpunkter hittade ännu/)).toBeInTheDocument();
  });

  it("renderar event-titel, eventType och plats", () => {
    events = [baseEvent()];
    renderPanel();
    expect(screen.getByText("Huvudförhandling")).toBeInTheDocument();
    expect(screen.getByText("Förhandling")).toBeInTheDocument();
    expect(screen.getByText(/Stockholms tingsrätt/)).toBeInTheDocument();
    expect(screen.getByText(/Sal 5/)).toBeInTheDocument();
  });

  it("visar 'i kalendern'-badge när status=ACCEPTED", () => {
    events = [baseEvent({ status: "ACCEPTED" })];
    renderPanel();
    expect(screen.getByText(/i kalendern/)).toBeInTheDocument();
  });

  it("visar 'passerat'-badge för datum i det förflutna", () => {
    events = [baseEvent({ startAt: new Date("2000-01-01"), endAt: null })];
    renderPanel();
    expect(screen.getByText(/passerat/)).toBeInTheDocument();
  });

  it(".ics-länk pekar mot /api/events/:id/ics", () => {
    events = [baseEvent({ id: "evt-42" })];
    renderPanel();
    const link = screen.getByRole("link", { name: /Lägg i kalender/ });
    expect(link).toHaveAttribute("href", "/api/events/evt-42/ics");
  });

  it("klick på X-knappen anropar document.rejectEvent med eventId och hämtar om listan", async () => {
    events = [baseEvent({ id: "e7" })];
    const view = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "✕" }));
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual([`document.events {"matterId":"${M}"}`]));
    expect(callsTo(view.fake, "document.rejectEvent")).toEqual([{ eventId: "e7" }]);
    await waitFor(() => expect(callsTo(view.fake, "document.events")).toEqual([{ matterId: M }]));
  });

  it("klick på Lägg i kalender hämtar om ärendets tidpunkter efter en halv sekund", async () => {
    events = [baseEvent()];
    const view = renderPanel();
    fireEvent.click(screen.getByRole("link", { name: /Lägg i kalender/ }));
    expect(invalidatedPaths(view.invalidate)).toEqual([]);
    await waitFor(() => expect(invalidatedPaths(view.invalidate)).toEqual([`document.events {"matterId":"${M}"}`]));
    await waitFor(() => expect(callsTo(view.fake, "document.events")).toEqual([{ matterId: M }]));
  });

  it("visar fallback-filename när document.title saknas", () => {
    events = [
      baseEvent({ document: { title: null, fileName: "ladda-om.pdf" } }),
    ];
    renderPanel();
    expect(screen.getByText(/ladda-om.pdf/)).toBeInTheDocument();
  });

  it("renderar allDay-event utan tidsdel", () => {
    events = [
      baseEvent({
        allDay: true,
        startAt: new Date("2099-08-20T00:00:00.000Z"),
        endAt: null,
      }),
    ];
    renderPanel();
    // No "kl XX:XX" expected
    expect(screen.queryByText(/kl \d{2}:\d{2}/)).not.toBeInTheDocument();
  });

  it("visar antal i headern", () => {
    events = [
      baseEvent({ id: "a" }),
      baseEvent({ id: "b" }),
      baseEvent({ id: "c" }),
    ];
    renderPanel();
    expect(screen.getByText("(3)")).toBeInTheDocument();
  });
});
