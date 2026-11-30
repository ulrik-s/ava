/**
 * Tester för `RenderErrorBoundary`.
 *
 */

import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest-compat";
import { RenderErrorBoundary } from "@/components/ui/render-error-boundary";
import { startErrorReporter } from "@/lib/client/backend/error-report";
import type { ErrorReportEntry } from "@/lib/shared/observability/error-report";

function Crash(): never { throw new Error("Boom"); }
function Ok(): React.ReactElement { return <div>fungerande barn</div>; }

describe("RenderErrorBoundary", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { errSpy = vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { errSpy.mockRestore(); });

  it("renderar barn när inget kastar", () => {
    render(<RenderErrorBoundary><Ok /></RenderErrorBoundary>);
    expect(screen.getByText("fungerande barn")).toBeInTheDocument();
  });

  it("fångar render-fel och visar 'Render-fel'-rubrik", () => {
    render(<RenderErrorBoundary><Crash /></RenderErrorBoundary>);
    expect(screen.getByText(/Render-fel/i)).toBeInTheDocument();
    // "Boom" syns både i error-message-raden och i stack-tracen
    expect(screen.getAllByText(/Boom/).length).toBeGreaterThanOrEqual(1);
  });

  it("ett chunk som inte längre finns (#1355) laddar om fliken en gång; ett vanligt fel gör det inte", () => {
    sessionStorage.clear();
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, reload } });
    function ChunkCrash(): never {
      throw Object.assign(new Error("Failed to load chunk /_next/static/chunks/x.js"), { name: "ChunkLoadError" });
    }
    try {
      render(<RenderErrorBoundary><Crash /></RenderErrorBoundary>);
      expect(reload).not.toHaveBeenCalled();
      render(<RenderErrorBoundary><ChunkCrash /></RenderErrorBoundary>);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
      sessionStorage.clear();
    }
  });

  it("loggar fel till console.error", () => {
    render(<RenderErrorBoundary><Crash /></RenderErrorBoundary>);
    expect(errSpy).toHaveBeenCalled();
  });

  it("ett render-fel rapporteras till felloggen som render.failed; ett chunk-fel gör det inte (#2342)", () => {
    let buffer: ErrorReportEntry[] = [];
    const stop = startErrorReporter({
      storage: { read: () => buffer, write: (e) => { buffer = e; } },
      send: () => Promise.reject(new Error("offline")),
    });
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { pathname: "/matters/abc", reload: vi.fn() } });
    function ChunkCrash(): never {
      throw Object.assign(new Error("Failed to load chunk /_next/static/chunks/x.js"), { name: "ChunkLoadError" });
    }
    try {
      render(<RenderErrorBoundary><Crash /></RenderErrorBoundary>);
      expect(buffer).toMatchObject([{ source: "web", level: "error", event: "render.failed", code: "Error", location: "/matters/abc", message: "Boom" }]);
      render(<RenderErrorBoundary><ChunkCrash /></RenderErrorBoundary>);
      expect(buffer).toHaveLength(1);
    } finally {
      stop();
      Object.defineProperty(window, "location", { configurable: true, value: original });
      sessionStorage.clear();
    }
  });
});
