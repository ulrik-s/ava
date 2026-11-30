/**
 * Felloggen i Att åtgärda och detaljsidan (#2344): rutan med gårdagens fel,
 * slagens text och länkar, tabellen och sidan `/error-log`.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest-compat";
import type { ErrorLogFilter, ErrorLogGroupRow, ErrorLogRow, ErrorLogSummaryData } from "@/lib/client/backend/error-log";

const state = {
  summary: undefined as ErrorLogSummaryData | undefined,
  list: undefined as { items: ErrorLogRow[]; total: number } | undefined,
  listCalls: [] as Array<{ kind: ErrorLogFilter; page: number; now: Date }>,
  pushed: [] as string[],
  canSee: true,
  params: new URLSearchParams(),
};

vi.mock("@/lib/client/backend/error-log", () => ({
  ERROR_LOG_PAGE_SIZE: 2,
  useErrorLogSummary: () => ({ data: state.summary }),
  useErrorLogList: (kind: ErrorLogFilter, page: number, now: Date) => {
    state.listCalls.push({ kind, page, now });
    return { data: state.list };
  },
}));
vi.mock("@/lib/client/backend/server-admin", () => ({ useIsServerAdmin: () => state.canSee }));
vi.mock("next/navigation", () => ({ useSearchParams: () => state.params, useRouter: () => ({ push: (href: string) => state.pushed.push(href) }) }));

const { ErrorLogNotice } = await import("@/components/sync/error-log-notice");
const { ErrorLogSection } = await import("@/components/sync/error-log-section");
const { errorFilterFromParams, errorKindHref, errorKindLabel, errorLogHref } = await import("@/components/sync/error-log-kind");
const { default: ErrorLogPage } = await import("@/app/error-log/page");

const group = (over: Partial<ErrorLogGroupRow>): ErrorLogGroupRow => ({ event: "trpc.error", code: null, level: "error", source: "server", count: 1, ...over });
const row = (over: Partial<ErrorLogRow>): ErrorLogRow => ({
  id: "e1", ts: new Date("2026-11-29T13:05:00Z"), level: "error", event: "trpc.error", source: "server",
  location: "matter.list", code: "INTERNAL", message: "Något gick fel för [maskerat]", requestId: null, userId: null,
  outcome: null, durationMs: null, attempt: null, count: null, total: null, ids: null, ...over,
});

beforeEach(() => {
  state.summary = undefined;
  state.list = undefined;
  state.listCalls = [];
  state.pushed = [];
  state.canSee = true;
  state.params = new URLSearchParams();
});

describe("slaget", () => {
  it("text och länk med och utan kod, och slaget ur adressen", () => {
    expect(errorKindLabel({ event: "job.failed", code: null })).toBe("job.failed");
    expect(errorKindLabel({ event: "trpc.error", code: "INTERNAL" })).toBe("trpc.error (INTERNAL)");
    expect(errorKindHref({ event: "job.failed", code: null })).toBe("/error-log?event=job.failed");
    expect(errorKindHref({ event: "trpc.error", code: "A&B" })).toBe("/error-log?event=trpc.error&code=A%26B");
    const none = { event: undefined, code: undefined, level: undefined, source: undefined };
    expect(errorFilterFromParams(new URLSearchParams("event=trpc.error&code=X"))).toEqual({ ...none, event: "trpc.error", code: "X" });
    expect(errorFilterFromParams(new URLSearchParams(""))).toEqual(none);
  });

  it("filtret: nivå och källa ur adressen, okända värden räknas inte; länken utelämnar tomma fält", () => {
    expect(errorFilterFromParams(new URLSearchParams("level=warn&source=outlook"))).toMatchObject({ level: "warn", source: "outlook" });
    expect(errorFilterFromParams(new URLSearchParams("level=info&source=x"))).toMatchObject({ level: undefined, source: undefined });
    expect(errorLogHref({})).toBe("/error-log");
    expect(errorLogHref({ level: "error", source: "web", event: undefined })).toBe("/error-log?level=error&source=web");
  });
});

describe("ErrorLogNotice", () => {
  it("inget utan svar; utan grupper bara länken till hela felloggen", () => {
    const { container, rerender } = render(<ErrorLogNotice />);
    expect(container).toBeEmptyDOMElement();
    state.summary = { day: "2026-11-29", groups: [], text: "Inget att säga." };
    rerender(<ErrorLogNotice />);
    expect(screen.queryByTestId("error-log-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("error-log-link")).toHaveTextContent("Inga fel i går.");
    expect(screen.getByRole("link", { name: "Hela felloggen →" })).toHaveAttribute("href", "/error-log");
  });

  it("AI-texten överst och grupperna störst antal först, med länk till slaget", () => {
    state.summary = {
      day: "2026-11-29", text: "I går felade synken tre gånger.",
      groups: [group({ event: "job.failed", level: "warn", count: 2 }), group({ code: "INTERNAL", count: 5 })],
    };
    render(<ErrorLogNotice />);
    const notice = screen.getByTestId("error-log-notice");
    expect(screen.getByTestId("error-log-digest")).toHaveTextContent("I går felade synken tre gånger.");
    expect(notice.textContent.indexOf("I går")).toBeLessThan(notice.textContent.indexOf("trpc.error"));
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("trpc.error (INTERNAL) — Fel, 5 st");
    expect(items[1]).toHaveTextContent("job.failed — Varning, 2 st");
    const links = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(links).toEqual(["/error-log", "/error-log?event=trpc.error&code=INTERNAL", "/error-log?event=job.failed"]);
  });

  it("utan AI-text visas bara grupperna", () => {
    state.summary = { day: "2026-11-29", text: null, groups: [group({})] };
    render(<ErrorLogNotice />);
    expect(screen.getByTestId("error-log-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("error-log-digest")).not.toBeInTheDocument();
  });
});

describe("ErrorLogSection", () => {
  const NOW = new Date("2026-11-30T12:00:00Z");

  it("inget innan svaret, och ett besked när slaget saknar fel", () => {
    const { container, rerender } = render(<ErrorLogSection filter={{ event: "x" }} now={NOW} />);
    expect(container).toBeEmptyDOMElement();
    state.list = { items: [], total: 0 };
    rerender(<ErrorLogSection filter={{ event: "x" }} now={NOW} />);
    expect(screen.getByText(/Inga fel med det här filtret/)).toBeInTheDocument();
  });

  it("raderna med svensk tid, slag, nivå, källa, plats och meddelande; sidindelning", () => {
    state.list = {
      total: 3,
      items: [row({}), row({ id: "e2", level: "warn", code: null, location: null, message: null, source: "web" })],
    };
    render(<ErrorLogSection filter={{ event: "trpc.error" }} now={NOW} />);
    const rows = screen.getAllByTestId("error-log-row");
    expect(rows[0]).toHaveTextContent(/2026-11-29 14:05.*trpc\.error \(INTERNAL\).*Fel.*server.*matter\.list.*Något gick fel för \[maskerat\]/);
    expect(rows[1]).toHaveTextContent(/trpc\.error.*Varning.*web.*—.*—/);
    // Slaget länkar till felen av samma slag.
    expect(screen.getByRole("link", { name: "trpc.error (INTERNAL)" })).toHaveAttribute("href", "/error-log?event=trpc.error&code=INTERNAL");
    expect(screen.getByText("Sida 1 av 2 (3 totalt)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    expect(state.listCalls.at(-1)).toEqual({ kind: { event: "trpc.error" }, page: 2, now: NOW });
  });

  it("utan now räknas perioden från när sidan öppnades", () => {
    render(<ErrorLogSection filter={{ event: "x" }} />);
    expect(state.listCalls.at(-1)?.now).toBeInstanceOf(Date);
  });
});

describe("ErrorLogPage", () => {
  it("admin mot server: slaget ur adressen och tabellen", () => {
    state.params = new URLSearchParams("event=trpc.error&code=INTERNAL");
    state.list = { items: [row({})], total: 1 };
    render(<ErrorLogPage />);
    expect(screen.getByRole("heading", { name: "Felloggen" })).toBeInTheDocument();
    expect(screen.getByText("trpc.error (INTERNAL)", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByTestId("error-log")).toBeInTheDocument();
    expect(state.listCalls.at(-1)?.kind).toEqual({ event: "trpc.error", code: "INTERNAL" });
  });

  it("utan filter: alla fel, och nivå och källa byter adressen", () => {
    state.list = { items: [row({})], total: 1 };
    render(<ErrorLogPage />);
    expect(screen.getByTestId("error-log")).toBeInTheDocument();
    expect(state.listCalls.at(-1)?.kind).toMatchObject({ event: undefined, level: undefined, source: undefined });
    expect(screen.queryByText("Alla slag")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nivå"), { target: { value: "warn" } });
    fireEvent.change(screen.getByLabelText("Källa"), { target: { value: "helper" } });
    fireEvent.change(screen.getByLabelText("Nivå"), { target: { value: "" } });
    expect(state.pushed).toEqual(["/error-log?level=warn", "/error-log?source=helper", "/error-log"]);
  });

  it("med slag i adressen: slaget och en länk till alla slag som behåller nivån", () => {
    state.params = new URLSearchParams("event=job.failed&level=error");
    state.list = { items: [], total: 0 };
    render(<ErrorLogPage />);
    expect(screen.getByRole("link", { name: "Alla slag" })).toHaveAttribute("href", "/error-log?level=error");
  });

  it("demo eller icke-admin: texten om vem felloggen är för", () => {
    state.canSee = false;
    state.params = new URLSearchParams("event=trpc.error");
    render(<ErrorLogPage />);
    expect(screen.getByText(/Felloggen finns för administratörer när AVA körs mot en server/)).toBeInTheDocument();
    expect(screen.queryByTestId("error-log")).not.toBeInTheDocument();
  });
});
