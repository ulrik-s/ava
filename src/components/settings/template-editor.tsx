"use client";

import { ChevronDown, ChevronRight, Eye, Code } from "lucide-react";
import { useState, type ReactNode } from "react";
import { engineTemplateVariables } from "@/lib/client/templates/engine-template-variables";
import type { TemplateVariableGroup } from "@/lib/client/templates/template-variables";
import { notConvertedText } from "@/lib/shared/documents/html-template-to-layout";
import type { TemplateKind } from "@/lib/shared/documents/template-source";
import { EnginePdfPreview, EngineTemplateError, useEnginePreview, type EnginePreview } from "./engine-template-preview";

interface Props {
  initialName?: string;
  initialDescription?: string;
  initialCategory?: string;
  initialContent?: string;
  /** Sorten mallen gäller (#2314, #2410): variabler och förhandsgranskning ur motorn. */
  kind?: TemplateKind;
  /** Varför en HTML-mall inte kunde göras om till layoutspråket (#2410); visas ovanför mallen. */
  conversionError?: string | null;
  onSave: (data: { name: string; description: string; category: string; content: string }) => void;
  onCancel: () => void;
  saving?: boolean;
}

export function TemplateEditor({
  initialName = "",
  initialDescription = "",
  initialCategory = "",
  initialContent = "",
  kind = "ARENDEDOKUMENT",
  conversionError = null,
  onSave,
  onCancel,
  saving = false,
}: Props) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [category, setCategory] = useState(initialCategory);
  const [content, setContent] = useState(initialContent);
  const [activeTab, setActiveTab] = useState<"editor" | "preview">("editor");
  const [refOpen, setRefOpen] = useState(false);
  const groups = engineTemplateVariables(kind);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => initialExpandedGroups(kind, groups));
  const preview = useEnginePreview(kind, content);

  const toggleGroup = (group: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  };

  const handleSave = () => {
    if (!name.trim() || !content.trim()) return;
    onSave({ name: name.trim(), description: description.trim(), category: category.trim(), content });
  };

  const insertVariable = (key: string) => {
    const tag = key.startsWith("{{") ? key : `{{${key}}}`;
    setContent((c) => c + tag);
    setActiveTab("editor");
  };

  return (
    <div className="flex flex-col h-full gap-4">
      <MetadataFields
        name={name} setName={setName}
        category={category} setCategory={setCategory}
        description={description} setDescription={setDescription}
      />

      <ConversionNotice reason={conversionError} />

      <EditorPane
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        refOpen={refOpen}
        toggleRef={() => setRefOpen((v) => !v)}
        content={content}
        setContent={setContent}
        previewPane={<EnginePdfPreview preview={preview} />}
        groups={groups}
        expandedGroups={expandedGroups}
        toggleGroup={toggleGroup}
        onInsert={insertVariable}
      />

      <EngineTemplateError preview={preview} />

      <EditorActions
        onCancel={onCancel}
        onSave={handleSave}
        saving={saving}
        disabled={!canSave({ name, content, saving, preview })}
      />
    </div>
  );
}

/** En HTML-mall som inte kunde göras om: orsaken, och att den skrivs om i layoutspråket. */
function ConversionNotice({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return (
    <div role="status" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      {notConvertedText(reason)} Skriv om den i layoutspråket för att kunna spara den.
    </div>
  );
}

/** Grupperna som är öppna från början: Ärende och Parter för ett ärendedokument, annars den första. */
function initialExpandedGroups(kind: TemplateKind, groups: readonly TemplateVariableGroup[]): Set<string> {
  if (kind === "ARENDEDOKUMENT") return new Set(["Ärende", "Parter"]);
  return new Set(groups.slice(0, 1).map((g) => g.group));
}

/** Går mallen att spara? Namn och innehåll krävs, och mallen måste gå att rita. */
function canSave(s: { name: string; content: string; saving: boolean; preview: EnginePreview }): boolean {
  if (!s.name.trim() || !s.content.trim() || s.saving) return false;
  return s.preview.kind === "ok";
}

function EditorPane({
  activeTab, setActiveTab, refOpen, toggleRef,
  content, setContent, previewPane,
  groups, expandedGroups, toggleGroup, onInsert,
}: {
  activeTab: "editor" | "preview";
  setActiveTab: (t: "editor" | "preview") => void;
  refOpen: boolean;
  toggleRef: () => void;
  content: string;
  setContent: (v: string) => void;
  previewPane: ReactNode;
  groups: readonly TemplateVariableGroup[];
  expandedGroups: Set<string>;
  toggleGroup: (g: string) => void;
  onInsert: (key: string) => void;
}) {
  return (
    <div className="flex-1 flex flex-col min-h-0 border border-gray-200 rounded-lg overflow-hidden">
      <EditorTabs
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        refOpen={refOpen}
        toggleRef={toggleRef}
      />

      <div className="flex flex-1 min-h-0">
        {refOpen && (
          <VariableSidebar
            groups={groups}
            expandedGroups={expandedGroups}
            toggleGroup={toggleGroup}
            onInsert={onInsert}
          />
        )}

        {activeTab === "editor" && (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            spellCheck={false}
            placeholder={`<text style="rubrik1">{{matter.title}}</text>\n<text>Klient: {{klient.name}}</text>\n<text>{{formatDate today}}</text>`}
            className="flex-1 p-4 font-mono text-sm resize-none focus:outline-none bg-[#1e1e2e] text-[#cdd6f4] leading-relaxed"
          />
        )}

        {activeTab === "preview" && previewPane}
      </div>
    </div>
  );
}

function EditorActions({
  onCancel, onSave, saving, disabled,
}: {
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  disabled: boolean;
}) {
  return (
    <div className="flex justify-end gap-2">
      <button onClick={onCancel} className="px-4 py-2 text-sm border border-gray-300 rounded hover:bg-gray-50">
        Avbryt
      </button>
      <button
        onClick={onSave}
        disabled={disabled}
        className="px-4 py-2 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {saving ? "Sparar…" : "Spara mall"}
      </button>
    </div>
  );
}

function MetadataFields({
  name, setName, category, setCategory, description, setDescription,
}: {
  name: string; setName: (v: string) => void;
  category: string; setCategory: (v: string) => void;
  description: string; setDescription: (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <div className="col-span-1">
        <label className="block text-xs font-medium text-gray-700 mb-1">Namn *</label>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)}
          placeholder="t.ex. Uppdragsavtal"
          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500" />
      </div>
      <div className="col-span-1">
        <label className="block text-xs font-medium text-gray-700 mb-1">Kategori</label>
        <input type="text" value={category} onChange={(e) => setCategory(e.target.value)}
          placeholder="t.ex. Avtal"
          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500" />
      </div>
      <div className="col-span-1">
        <label className="block text-xs font-medium text-gray-700 mb-1">Beskrivning</label>
        <input type="text" value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="Valfri beskrivning"
          className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500" />
      </div>
    </div>
  );
}

function EditorTabs({
  activeTab, setActiveTab, refOpen, toggleRef,
}: {
  activeTab: "editor" | "preview";
  setActiveTab: (t: "editor" | "preview") => void;
  refOpen: boolean;
  toggleRef: () => void;
}) {
  return (
    <div className="flex border-b border-gray-200 bg-gray-50">
      <button
        onClick={() => setActiveTab("editor")}
        className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
          activeTab === "editor"
            ? "border-blue-600 text-blue-700"
            : "border-transparent text-gray-500 hover:text-gray-700"
        }`}
      >
        <Code size={14} /> Redigera
      </button>
      <button
        onClick={() => setActiveTab("preview")}
        className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
          activeTab === "preview"
            ? "border-blue-600 text-blue-700"
            : "border-transparent text-gray-500 hover:text-gray-700"
        }`}
      >
        <Eye size={14} /> Förhandsgranskning
      </button>
      <div className="flex-1" />
      <button onClick={toggleRef} className="flex items-center gap-1 px-3 py-2 text-xs text-gray-500 hover:text-gray-700">
        {refOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        Variabler
      </button>
    </div>
  );
}

function VariableSidebar({
  groups, expandedGroups, toggleGroup, onInsert,
}: {
  groups: readonly TemplateVariableGroup[];
  expandedGroups: Set<string>;
  toggleGroup: (g: string) => void;
  onInsert: (key: string) => void;
}) {
  return (
    <div className="w-64 border-r border-gray-200 overflow-y-auto bg-gray-50 text-xs">
      {groups.map((section) => (
        <div key={section.group}>
          <button
            onClick={() => toggleGroup(section.group)}
            className="w-full flex items-center gap-1 px-3 py-1.5 font-semibold text-gray-700 hover:bg-gray-100"
          >
            {expandedGroups.has(section.group) ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            {section.group}
          </button>
          {expandedGroups.has(section.group) && (
            <div className="pb-1">
              {section.vars.map((v) => (
                <div
                  key={v.key}
                  className="px-4 py-1 group cursor-pointer hover:bg-blue-50"
                  onClick={() => onInsert(v.key)}
                  title="Klicka för att infoga"
                >
                  <code className="text-blue-700 group-hover:text-blue-900">
                    {v.key.startsWith("{{") ? v.key : `{{${v.key}}}`}
                  </code>
                  <div className="text-gray-500 text-[10px] leading-tight">{v.desc}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
