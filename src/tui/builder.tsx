import { shouldRunSetup } from "../core/runner.ts";
import type { AfterStepDef, LoadedBlueprint } from "../core/template.ts";
import { deriveBlueprintId, serializeBlueprintDraft } from "../core/yaml-builder.ts";
import { fit, wrapText } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

export type BuilderTab = "basics" | "structure" | "vars" | "commands";
export const BUILDER_TABS: Array<{ id: BuilderTab; label: string }> = [
  { id: "basics", label: "1 Basics" },
  { id: "structure", label: "2 Structure" },
  { id: "vars", label: "3 Options" },
  { id: "commands", label: "4 Commands" },
];

export interface TuiBuilderFolder {
  path: string;
  summary: string;
  when: string;
}

export interface TuiBuilderFile {
  path: string;
  summary: string;
  when: string;
  content: string;
}

export interface TuiBuilderVar {
  key: string;
  label: string;
  type: "string" | "boolean" | "select";
  defaultValue: string;
  description?: string;
  required?: boolean;
}

export interface TuiBuilderCmd {
  run: string;
  auto: boolean;
}

export interface TuiBuilderDraft {
  name: string;
  id: string;
  idTouched: boolean;
  language: string;
  runtime: string;
  category: string;
  description: string;
  folders: TuiBuilderFolder[];
  selectedFolder: number;
  files: TuiBuilderFile[];
  selectedFile: number;
  structureKind: "folder" | "file";
  vars: TuiBuilderVar[];
  selectedVar: number;
  commands: TuiBuilderCmd[];
  selectedCmd: number;
}

export function createTuiBuilderDraft(): TuiBuilderDraft {
  return {
    name: "",
    id: "",
    idTouched: false,
    language: "TypeScript",
    runtime: "Node",
    category: "Starter",
    description: "Custom blueprint created visually in Memar.",
    folders: [{ path: "src", summary: "Source code", when: "" }],
    selectedFolder: 0,
    files: [
      { path: "README.md", summary: "Project readme", when: "", content: "# {{title}}\n\n{{name}}\n" },
      { path: "src/index.ts", summary: "Entry point", when: "", content: 'console.log("Hello from {{title}}!");\n' },
    ],
    selectedFile: 0,
    structureKind: "file",
    vars: [{ key: "description", label: "Description", type: "string", defaultValue: "{{title}} app" }],
    selectedVar: 0,
    commands: [{ run: "npm install", auto: true }],
    selectedCmd: 0,
  };
}

export function draftFromLoadedBlueprint(bp: LoadedBlueprint): TuiBuilderDraft {
  const isBuiltin = bp.source === "builtin";
  const steps: AfterStepDef[] =
    bp.afterSteps && bp.afterSteps.length > 0 ? bp.afterSteps : bp.after.map((run) => ({ run }));
  return {
    name: isBuiltin ? `${bp.name} Copy` : bp.name,
    id: isBuiltin ? `${bp.id}-custom` : bp.id,
    idTouched: true,
    language: bp.language,
    runtime: bp.runtime ?? "",
    category: bp.category,
    description: bp.description,
    folders: bp.directories.map((d) => ({
      path: d.path,
      summary: d.summary ?? "",
      when: d.when ?? "",
    })),
    selectedFolder: 0,
    files: bp.files.map((f) => ({
      path: f.path,
      summary: f.summary ?? "",
      when: f.when ?? "",
      content: f.content,
    })),
    selectedFile: 0,
    structureKind: "file",
    vars: bp.vars.map((v) => ({
      key: v.key,
      label: v.label,
      type: v.type === "boolean" ? "boolean" : v.type === "select" ? "select" : "string",
      defaultValue:
        v.type === "select"
          ? (v.options ?? []).map((o) => o.value).join(", ")
          : v.default !== undefined
            ? String(v.default)
            : "",
      description: v.description ?? "",
      required: Boolean(v.required),
    })),
    selectedVar: 0,
    commands: steps.map((s) => ({ run: s.run, auto: shouldRunSetup({ command: s.run, auto: s.auto }) })),
    selectedCmd: 0,
  };
}

export function effectiveBuilderId(draft: TuiBuilderDraft): string {
  const manual = draft.id.trim();
  if (manual) return manual;
  return deriveBlueprintId(draft.name.trim() || "custom-blueprint");
}

export function buildYamlFromTuiDraft(draft: TuiBuilderDraft): string {
  return serializeBlueprintDraft({
    id: effectiveBuilderId(draft),
    name: draft.name.trim() || "Custom Blueprint",
    language: draft.language.trim() || "Text",
    runtime: draft.runtime.trim() || undefined,
    category: draft.category.trim() || "Starter",
    description: draft.description.trim() || "Custom blueprint.",
    tags: [],
    vars: draft.vars
      .filter((v) => v.key.trim())
      .map((v) => ({
        key: v.key.trim(),
        label: v.label.trim() || v.key.trim(),
        type: v.type,
        ...(v.description && v.description.trim() ? { description: v.description.trim() } : {}),
        ...(v.required ? { required: true } : {}),
        ...(v.type === "boolean"
          ? { default: v.defaultValue.toLowerCase() === "true" }
          : v.type === "select"
            ? {
                options: (v.defaultValue || "MIT")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((value) => ({ value, label: value })),
              }
            : v.defaultValue
              ? { default: v.defaultValue }
              : {}),
      })),
    directories: draft.folders
      .filter((d) => d.path.trim())
      .map((d) => ({
        path: d.path.trim(),
        ...(d.summary.trim() ? { summary: d.summary.trim() } : {}),
        ...(d.when.trim() ? { when: d.when.trim() } : {}),
      })),
    files: draft.files
      .filter((f) => f.path.trim())
      .map((f) => ({
        path: f.path.trim(),
        content: f.content,
        ...(f.summary.trim() ? { summary: f.summary.trim() } : {}),
        ...(f.when.trim() ? { when: f.when.trim() } : {}),
      })),
    after: draft.commands
      .filter((c) => c.run.trim())
      .map((c) => ({ run: c.run.trim(), auto: c.auto })),
  });
}

export function builderFieldCount(tab: BuilderTab): number {
  switch (tab) {
    case "basics":
      return 7; // name, id, language, runtime, category, description, save
    case "structure":
      return 7; // path, summary, when, content (file only), + folder, + file, save
    case "vars":
      return 8; // key, label, type, default/options, help, required toggle, + add var, - remove var
    case "commands":
      return 4; // run, auto toggle, + add cmd, save
  }
}

export interface BuilderViewProps {
  draft: TuiBuilderDraft;
  tab: BuilderTab;
  focusIndex: number;
  error: string | null;
  previewYaml: string;
  leftWidth: number;
  rightWidth: number;
  mainHeight: number;
  onTabChange: (tab: BuilderTab) => void;
  onFieldFocus: (index: number) => void;
  onUpdateDraft: (updater: (prev: TuiBuilderDraft) => TuiBuilderDraft) => void;
  onSave: () => void;
}

const LINE = { height: 1, flexShrink: 0 } as const;

function FieldRow(props: {
  label: string;
  value: string;
  placeholder: string;
  focused: boolean;
  labelW: number;
  inputW: number;
  onInput: (val: string) => void;
  onFocus: () => void;
}) {
  return (
    <box
      style={{
        height: 1,
        width: props.labelW + props.inputW + 2,
        flexShrink: 0,
        flexDirection: "row",
        backgroundColor: props.focused ? T.inputFocus : T.panel,
      }}
      onMouseDown={props.onFocus}
    >
      <text style={{ height: 1, width: props.labelW + 2, flexShrink: 0 }} wrapMode="none">
        <span fg={props.focused ? T.teal : T.faint}>{props.focused ? "▸ " : "  "}</span>
        <span fg={props.focused ? T.white : T.dim}>{fit(props.label, props.labelW)}</span>
      </text>
      {props.focused ? (
        <input
          focused
          value={props.value}
          placeholder={props.placeholder}
          onInput={props.onInput}
          style={{
            width: props.inputW,
            backgroundColor: T.inputFocus,
            focusedBackgroundColor: T.inputFocus,
            textColor: T.white,
            focusedTextColor: T.white,
            placeholderColor: T.faint,
          }}
        />
      ) : (
        <text style={{ height: 1, width: props.inputW, flexShrink: 0 }} wrapMode="none" fg={props.value ? T.text : T.faint}>
          {fit(props.value || props.placeholder, props.inputW)}
        </text>
      )}
    </box>
  );
}

function ActionRow(props: { label: string; focused: boolean; width: number; accent?: boolean; onClick: () => void }) {
  return (
    <box
      style={{
        height: 1,
        width: props.width,
        flexShrink: 0,
        backgroundColor: props.focused ? (props.accent ? T.teal : T.panelHi) : T.panel,
      }}
      onMouseDown={props.onClick}
    >
      <text style={LINE} wrapMode="none" fg={props.focused ? (props.accent ? T.bg : T.white) : props.accent ? T.teal : T.dim}>
        <b>{fit(props.focused ? `▸ ${props.label}` : `  ${props.label}`, props.width)}</b>
      </text>
    </box>
  );
}

export function BuilderView(props: BuilderViewProps) {
  const { draft, tab, focusIndex, error, previewYaml, leftWidth, rightWidth, mainHeight } = props;
  const innerW = Math.max(20, leftWidth - 4);
  const innerH = Math.max(8, mainHeight - 2);
  const rightW = Math.max(16, rightWidth - 4);
  const labelW = 13;
  const inputW = Math.max(10, innerW - labelW - 2);

  const curFolder = draft.folders[draft.selectedFolder] ?? draft.folders[0];
  const curFile = draft.files[draft.selectedFile] ?? draft.files[0];
  const curVar = draft.vars[draft.selectedVar] ?? draft.vars[0];
  const curCmd = draft.commands[draft.selectedCmd] ?? draft.commands[0];

  const yamlLines = previewYaml.split(/\r?\n/);
  const previewBudget = Math.max(3, innerH - 4);

  return (
    <box style={{ flexDirection: "row", gap: 1, height: mainHeight, width: "100%" }}>
      <Panel title="Visual Blueprint Builder (no YAML)" width={leftWidth} height={mainHeight} borderColor={T.teal}>
        <box style={{ height: innerH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
          <box style={{ height: 1, width: innerW, flexDirection: "row", gap: 1, flexShrink: 0 }}>
            {BUILDER_TABS.map((item) => {
              const active = item.id === tab;
              return (
                <box
                  key={item.id}
                  style={{ height: 1, backgroundColor: active ? T.teal : T.panelHi }}
                  onMouseDown={() => props.onTabChange(item.id)}
                >
                  <text style={LINE} wrapMode="none" fg={active ? T.bg : T.dim}>
                    <b>{` ${item.label} `}</b>
                  </text>
                </box>
              );
            })}
          </box>
          <Rule width={innerW} />

          {tab === "basics" ? (
            <>
              <FieldRow label="Name" value={draft.name} placeholder="Flutter Starter" focused={focusIndex === 0} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(0)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, name: v }))} />
              <FieldRow label="ID" value={draft.id} placeholder={effectiveBuilderId(draft)} focused={focusIndex === 1} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(1)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, id: v, idTouched: true }))} />
              <FieldRow label="Language" value={draft.language} placeholder="TypeScript / Dart" focused={focusIndex === 2} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(2)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, language: v }))} />
              <FieldRow label="Runtime" value={draft.runtime} placeholder="optional" focused={focusIndex === 3} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(3)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, runtime: v }))} />
              <FieldRow label="Category" value={draft.category} placeholder="Starter / API / CLI" focused={focusIndex === 4} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(4)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, category: v }))} />
              <FieldRow label="Description" value={draft.description} placeholder="One-line summary" focused={focusIndex === 5} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(5)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, description: v }))} />
              <text style={LINE} wrapMode="none"> </text>
              <ActionRow label="Save blueprint (Ctrl+S)" focused={focusIndex === 6} width={innerW} accent onClick={props.onSave} />
            </>
          ) : null}

          {tab === "structure" ? (
            <>
              <text style={LINE} wrapMode="none" fg={T.gold}>
                {fit(
                  draft.structureKind === "folder" && curFolder
                    ? `📁 Folder ${draft.selectedFolder + 1}/${draft.folders.length} · ${draft.files.length} files  (Ctrl+←/→)`
                    : `📄 File ${draft.selectedFile + 1}/${draft.files.length} · ${draft.folders.length} folders  (Ctrl+←/→)`,
                  innerW,
                )}
              </text>
              {draft.structureKind === "folder" && curFolder ? (
                <>
                  <FieldRow label="Folder path" value={curFolder.path} placeholder="src/features" focused={focusIndex === 0} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(0)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, folders: d.folders.map((f, i) => (i === d.selectedFolder ? { ...f, path: v } : f)) }))} />
                  <FieldRow label="Summary" value={curFolder.summary} placeholder="optional purpose" focused={focusIndex === 1} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(1)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, folders: d.folders.map((f, i) => (i === d.selectedFolder ? { ...f, summary: v } : f)) }))} />
                  <FieldRow label="When" value={curFolder.when} placeholder="optional condition" focused={focusIndex === 2} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(2)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, folders: d.folders.map((f, i) => (i === d.selectedFolder ? { ...f, when: v } : f)) }))} />
                  <text style={LINE} wrapMode="none" fg={T.faint}>
                    {fit("  (Select + New file below to create a file inside)", innerW)}
                  </text>
                </>
              ) : curFile ? (
                <>
                  <FieldRow label="File path" value={curFile.path} placeholder="src/index.ts" focused={focusIndex === 0} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(0)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, files: d.files.map((f, i) => (i === d.selectedFile ? { ...f, path: v } : f)) }))} />
                  <FieldRow label="Summary" value={curFile.summary} placeholder="optional description" focused={focusIndex === 1} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(1)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, files: d.files.map((f, i) => (i === d.selectedFile ? { ...f, summary: v } : f)) }))} />
                  <FieldRow label="When" value={curFile.when} placeholder="optional condition" focused={focusIndex === 2} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(2)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, files: d.files.map((f, i) => (i === d.selectedFile ? { ...f, when: v } : f)) }))} />
                  <FieldRow label="Content" value={curFile.content.replace(/\n/g, "\\n")} placeholder="use \\n for newlines" focused={focusIndex === 3} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(3)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, files: d.files.map((f, i) => (i === d.selectedFile ? { ...f, content: v.replace(/\\n/g, "\n") } : f)) }))} />
                </>
              ) : null}
              <Rule width={innerW} />
              <text style={LINE} wrapMode="none" fg={T.dim}>
                {fit("Actions", innerW)}
              </text>
              <ActionRow label="+ Create new folder" focused={focusIndex === 4} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, folders: [...d.folders, { path: `src/folder-${d.folders.length + 1}`, summary: "", when: "" }], selectedFolder: d.folders.length, structureKind: "folder" }))} />
              <ActionRow label="+ Create new file" focused={focusIndex === 5} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, files: [...d.files, { path: `src/file-${d.files.length + 1}.txt`, summary: "", when: "", content: "" }], selectedFile: d.files.length, structureKind: "file" }))} />
              <ActionRow label="Save blueprint (Ctrl+S)" focused={focusIndex === 6} width={innerW} accent onClick={props.onSave} />
            </>
          ) : null}

          {tab === "vars" ? (
            <>
              {curVar ? (
                <>
                  <text style={LINE} wrapMode="none" fg={T.gold}>
                    {fit(`Option ${draft.selectedVar + 1}/${draft.vars.length} · use as {{${curVar.key.trim() || "key"}}}  (Ctrl+←/→)`, innerW)}
                  </text>
                  <FieldRow label="Key" value={curVar.key} placeholder="license" focused={focusIndex === 0} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(0)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, key: v } : item)) }))} />
                  <FieldRow label="Label" value={curVar.label} placeholder="License" focused={focusIndex === 1} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(1)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, label: v } : item)) }))} />
                  <ActionRow label={`Type: ${curVar.type}  (Enter to cycle)`} focused={focusIndex === 2} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, type: item.type === "string" ? "boolean" : item.type === "boolean" ? "select" : "string" } : item)) }))} />
                  <FieldRow label={curVar.type === "select" ? "Choices" : "Default"} value={curVar.defaultValue} placeholder={curVar.type === "select" ? "MIT, Apache-2.0" : curVar.type === "boolean" ? "true or false" : "optional default"} focused={focusIndex === 3} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(3)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, defaultValue: v } : item)) }))} />
                  <FieldRow label="Help text" value={curVar.description ?? ""} placeholder="optional hint" focused={focusIndex === 4} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(4)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, description: v } : item)) }))} />
                  <ActionRow label={`Required: ${curVar.required ? "YES" : "NO"}  (Enter to toggle)`} focused={focusIndex === 5} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, vars: d.vars.map((item, i) => (i === d.selectedVar ? { ...item, required: !item.required } : item)) }))} />
                </>
              ) : (
                <text style={LINE} wrapMode="none" fg={T.faint}>No custom options yet.</text>
              )}
              <Rule width={innerW} />
              <ActionRow label="+ Add option" focused={focusIndex === 6} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, vars: [...d.vars, { key: `option_${d.vars.length + 1}`, label: "New option", type: "string", defaultValue: "", description: "", required: false }], selectedVar: d.vars.length }))} />
              <ActionRow label="- Remove current option" focused={focusIndex === 7} width={innerW} onClick={() => props.onUpdateDraft((d) => { if (d.vars.length === 0) return d; const next = d.vars.filter((_, i) => i !== d.selectedVar); return { ...d, vars: next, selectedVar: Math.max(0, Math.min(d.selectedVar, next.length - 1)) }; })} />
            </>
          ) : null}

          {tab === "commands" ? (
            <>
              {curCmd ? (
                <>
                  <text style={LINE} wrapMode="none" fg={T.gold}>
                    {fit(`Command ${draft.selectedCmd + 1}/${draft.commands.length}  (Ctrl+←/→ switch)`, innerW)}
                  </text>
                  <FieldRow label="Command" value={curCmd.run} placeholder="npm install" focused={focusIndex === 0} labelW={labelW} inputW={inputW} onFocus={() => props.onFieldFocus(0)} onInput={(v) => props.onUpdateDraft((d) => ({ ...d, commands: d.commands.map((c, i) => (i === d.selectedCmd ? { ...c, run: v } : c)) }))} />
                  <ActionRow label={`Auto-run after scaffold: ${curCmd.auto ? "ON" : "OFF"}`} focused={focusIndex === 1} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, commands: d.commands.map((c, i) => (i === d.selectedCmd ? { ...c, auto: !c.auto } : c)) }))} />
                </>
              ) : (
                <text style={LINE} wrapMode="none" fg={T.faint}>No commands yet.</text>
              )}
              <text style={LINE} wrapMode="none"> </text>
              <ActionRow label="+ Add command" focused={focusIndex === 2} width={innerW} onClick={() => props.onUpdateDraft((d) => ({ ...d, commands: [...d.commands, { run: "", auto: true }], selectedCmd: d.commands.length }))} />
              <ActionRow label="Save blueprint (Ctrl+S)" focused={focusIndex === 3} width={innerW} accent onClick={props.onSave} />
            </>
          ) : null}

          <box style={{ flexGrow: 1 }} />
          {error ? (
            wrapText(`✗ ${error}`, innerW, 2).map((line, i) => (
              <text key={`err-${i}`} style={LINE} wrapMode="none" fg={T.err}>
                {line}
              </text>
            ))
          ) : (
            <text style={LINE} wrapMode="none" fg={T.faint}>
              {fit("Ctrl+1..4 tabs  ·  Ctrl+S save  ·  Esc cancel", innerW)}
            </text>
          )}
        </box>
      </Panel>

      <Panel title="Auto-generated blueprint" width={rightWidth} height={mainHeight} borderColor={T.border}>
        <box style={{ height: innerH, width: rightW, flexDirection: "column", overflow: "hidden" }}>
          <text style={LINE} wrapMode="none" fg={T.gold}>
            <b>{fit(draft.name.trim() || "Untitled Blueprint", rightW)}</b>
          </text>
          <text style={LINE} wrapMode="none" fg={T.dim}>
            {fit(`${draft.files.length} files · ${draft.vars.length} options · ${draft.commands.length} cmds`, rightW)}
          </text>
          <Rule width={rightW} />
          {yamlLines.slice(0, previewBudget).map((line, i) => (
            <text key={`yml-${i}`} style={LINE} wrapMode="none" fg={T.text}>
              {fit(line, rightW)}
            </text>
          ))}
        </box>
      </Panel>
    </box>
  );
}
