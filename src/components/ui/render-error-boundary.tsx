"use client";

/**
 * `RenderErrorBoundary` — fångar render-fel och visar dem inline
 * istället för att låta renderer-processen krascha. Används i
 * demo-builden för felsökning.
 *
 * Ett chunk som inte längre finns på servern (fliken kör ett äldre bygge än
 * den senaste deployen, #1355) laddar om fliken en gång i stället. Andra
 * render-fel rapporteras till felloggen när rapportören är startad (#2342).
 */

import { Component, type ReactNode } from "react";
import { reportClientError } from "@/lib/client/backend/error-report";
import { isChunkLoadError, recoverFromChunkError } from "@/lib/client/pwa/chunk-reload";

interface State { error: Error | null; componentStack: string | null }

export class RenderErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null, componentStack: null };
  static getDerivedStateFromError(error: Error): State { return { error, componentStack: null }; }
  override componentDidCatch(error: Error, info: { componentStack: string }) {
    // Ett chunk-fel laddar om fliken och är inget fel att logga; resten går till felloggen (#2342).
    if (isChunkLoadError(error)) recoverFromChunkError();
    else reportClientError(error, "render.failed");
    console.error("[render-error]", error.message, "\nComponentStack:", info.componentStack);
    this.setState({ componentStack: info.componentStack });
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="m-4 p-4 bg-red-50 border-l-4 border-red-400 text-red-900 text-xs font-mono">
          <div className="font-bold mb-2">Render-fel</div>
          <div>{this.state.error.name}: {this.state.error.message}</div>
          <pre className="mt-2 whitespace-pre-wrap text-[10px] text-red-700">{this.state.error.stack?.slice(0, 1500)}</pre>
          {this.state.componentStack && (
            <>
              <div className="mt-3 font-bold">Component stack:</div>
              <pre className="mt-1 whitespace-pre-wrap text-[10px] text-red-700">{this.state.componentStack}</pre>
            </>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}
