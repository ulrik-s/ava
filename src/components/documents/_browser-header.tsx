"use client";

import { useState } from "react";
import { sectionHeaderClass } from "@/components/ui/section-tone";
import { SegmentedControl } from "@/components/ui/segmented-control";

/** Dokumentvyn: mappträd eller platt lista. */
export type ViewMode = "tree" | "list";

/** Vyvalet; värdet "tree" sparas som förut, bara texten heter Mapp-vy (#1804). */
const VIEW_MODE_OPTIONS = [
  { value: "list", label: "Lista" },
  { value: "tree", label: "Mapp-vy" },
] as const satisfies readonly { value: ViewMode; label: string }[];

const VIEW_MODE_KEY = "ava.documents.viewMode";

/** Vyvalet, sparat per webbläsare; listvyn om inget sparats. */
export function useViewMode(): [ViewMode, (m: ViewMode) => void] {
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window === "undefined") return "list";
    const stored = window.localStorage.getItem(VIEW_MODE_KEY);
    return stored === "tree" || stored === "list" ? stored : "list";
  });
  function changeViewMode(m: ViewMode): void {
    setViewMode(m);
    if (typeof window !== "undefined") window.localStorage.setItem(VIEW_MODE_KEY, m);
  }
  return [viewMode, changeViewMode];
}

/** Valen i den lila raden har samma utseende: länktext utan ikon och ram. */
const HEADER_ACTION_CLASS = "text-sm text-blue-700 hover:underline";

/** Props för Dokument-panelens lila rubrikrad. */
export interface BrowserHeaderProps {
  showNewFolder: () => void;
  uploading: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  viewMode: ViewMode;
  onChangeViewMode: (m: ViewMode) => void;
  /** **Flytta till ärende… (N)** för de markerade dokumenten (#2046). */
  moveButton: React.ReactNode;
  /** **+ Skapa nytt dokument**, först bland valen; utan den visas inget (#2385). */
  onCreateDocument?: (() => void) | undefined;
}

/** Dokument-panelens lila rubrikrad med vyval och dokumentval. Utbruten ur
 *  `DocumentBrowser` (filstorleksspärren, #2385). */
export function BrowserHeader({
  showNewFolder,
  uploading,
  fileInputRef,
  onUpload,
  viewMode,
  onChangeViewMode,
  moveButton,
  onCreateDocument,
}: BrowserHeaderProps) {
  return (
    <div className={sectionHeaderClass("purple", "flex flex-wrap items-center justify-between gap-2")}>
      <h2 className="font-semibold text-gray-900">Dokument</h2>
      <div className="flex items-center gap-3">
        <SegmentedControl options={VIEW_MODE_OPTIONS} value={viewMode} onChange={onChangeViewMode} ariaLabel="Dokumentvy" />
        {onCreateDocument && (
          <button type="button" onClick={onCreateDocument} className={HEADER_ACTION_CLASS}>
            + Skapa nytt dokument
          </button>
        )}
        {moveButton}
        {viewMode === "tree" && (
          <button onClick={showNewFolder} className={HEADER_ACTION_CLASS}>
            + Ny mapp
          </button>
        )}
        <label className={`${HEADER_ACTION_CLASS} cursor-pointer`}>
          {uploading ? "Laddar upp..." : "+ Ladda upp"}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={onUpload}
            disabled={uploading}
          />
        </label>
      </div>
    </div>
  );
}
