"use client";

import { ChevronDown, ChevronRight, Eye, Code } from "lucide-react";
import { useState, useMemo, type ReactNode } from "react";
import { engineTemplateVariables } from "@/lib/client/templates/engine-template-variables";
import { TEMPLATE_VARIABLES, type TemplateVariableGroup } from "@/lib/client/templates/template-variables";
import type { DocumentEngineKey } from "@/lib/shared/schemas/enums";
import { EnginePdfPreview, EngineTemplateError, useEnginePreview, type EnginePreview } from "./engine-template-preview";

interface Props {
  initialName?: string;
  initialDescription?: string;
  initialCategory?: string;
  initialContent?: string;
  /** Motordokumentet mallen gäller (#2314): variabler och förhandsgranskning ur motorn. Saknas = HTML-mall. */
  engineKey?: DocumentEngineKey | null;
  onSave: (data: { name: string; description: string; category: string; content: string }) => void;
  onCancel: () => void;
  saving?: boolean;
}

export function TemplateEditor({
  initialName = "",
  initialDescription = "",
  initialCategory = "",
  initialContent = "",
  engineKey = null,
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
  const groups = variableGroupsFor(engineKey);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => initialExpandedGroups(engineKey, groups));
  const preview = useEnginePreview(engineKey, content);

  const previewHtml = useMemo(() => {
    if (!content) return "<p style='color:#999;padding:2rem'>Skriv en mall till vänster för att se förhandsgranskning.</p>";
    try {
      // Simple client-side preview using basic string interpolation (Handlebars runs server-side)
      // We just show the raw template with highlighted tags for the preview
      const highlighted = content
        .replace(/\{\{#each\s+(\w+)\}\}/g, '<span style="background:#fef3c7;color:#92400e;padding:1px 3px;border-radius:2px;font-family:monospace">{{#each $1}}</span>')
        .replace(/\{\{\/each\}\}/g, '<span style="background:#fef3c7;color:#92400e;padding:1px 3px;border-radius:2px;font-family:monospace">{{/each}}</span>')
        .replace(/\{\{#if\s+([^}]+)\}\}/g, '<span style="background:#dbeafe;color:#1e3a8a;padding:1px 3px;border-radius:2px;font-family:monospace">{{#if $1}}</span>')
        .replace(/\{\{\/if\}\}/g, '<span style="background:#dbeafe;color:#1e3a8a;padding:1px 3px;border-radius:2px;font-family:monospace">{{/if}}</span>')
        .replace(/\{\{([^#/][^}]*)\}\}/g, '<span style="background:#dcfce7;color:#166534;padding:1px 3px;border-radius:2px;font-family:monospace">{{$1}}</span>');
      return `<html><body style="font-family:serif;font-size:13px;line-height:1.6;padding:1.5rem;color:#111">${highlighted}</body></html>`;
    } catch {
      return "<p style='color:red'>Fel i mallen.</p>";
    }
  }, [content]);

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

      <EditorPane
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        refOpen={refOpen}
        toggleRef={() => setRefOpen((v) => !v)}
        content={content}
        setContent={setContent}
        previewPane={<PreviewPane engineKey={engineKey} preview={preview} previewHtml={previewHtml} />}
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
        disabled={!canSave({ name, content, saving, engineKey, preview })}
      />
    </div>
  );
}

/** Panelens variabler: motormallens (#2314) eller HTML-mallarnas. */
function variableGroupsFor(engineKey: DocumentEngineKey | null): readonly TemplateVariableGroup[] {
  return engineKey ? engineTemplateVariables(engineKey) : TEMPLATE_VARIABLES;
}

/** Förhandsgranskningen: PDF:en ur motorn för en motormall, annars den markerade HTML:en. */
function PreviewPane({ engineKey, preview, previewHtml }: { engineKey: DocumentEngineKey | null; preview: EnginePreview; previewHtml: string }) {
  if (engineKey) return <EnginePdfPreview preview={preview} />;
  return <iframe srcDoc={previewHtml} className="flex-1 bg-white" sandbox="allow-same-origin" title="Förhandsgranskning" />;
}

/** Grupperna som är öppna från början: Ärende och Parter, för en motormall den första. */
function initialExpandedGroups(engineKey: DocumentEngineKey | null, groups: readonly TemplateVariableGroup[]): Set<string> {
  if (!engineKey) return new Set(["Ärende", "Parter"]);
  return new Set(groups.slice(0, 1).map((g) => g.group));
}

/** Går mallen att spara? Namn och innehåll krävs, och en motormall måste gå att rita. */
function canSave(s: { name: string; content: string; saving: boolean; engineKey: DocumentEngineKey | null; preview: EnginePreview }): boolean {
  if (!s.name.trim() || !s.content.trim() || s.saving) return false;
  return !s.engineKey || s.preview.kind === "ok";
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
            placeholder={`<h1>{{matter.title}}</h1>\n<p>Klient: {{klient.name}}</p>\n<p>{{formatDate today}}</p>`}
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
