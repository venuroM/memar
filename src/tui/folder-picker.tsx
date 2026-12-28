import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { collapseHome, expandHome } from "../core/config.ts";
import { fit } from "./text.ts";
import { THEME as T } from "./theme.ts";
import { Panel, Rule } from "./ui.tsx";

export interface FolderEntry {
  kind: "select" | "parent" | "dir";
  name: string;
  path: string;
}

export function listFolderEntries(currentDir: string): { resolved: string; entries: FolderEntry[]; error?: string } {
  const expanded = currentDir ? expandHome(currentDir) : "";
  const safeStart = expanded && existsSync(expanded) ? resolve(expanded) : homedir();
  const entries: FolderEntry[] = [{ kind: "select", name: "✓ Use this folder", path: safeStart }];
  const parent = dirname(safeStart);
  if (parent !== safeStart) {
    entries.push({ kind: "parent", name: ".. (parent folder)", path: parent });
  }
  try {
    const items = readdirSync(safeStart, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("$"))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }));
    for (const name of items) {
      entries.push({ kind: "dir", name, path: join(safeStart, name) });
    }
    return { resolved: safeStart, entries };
  } catch (error) {
    return {
      resolved: safeStart,
      entries,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function availableWindowsDrives(): string[] {
  if (process.platform !== "win32") return ["/"];
  const roots: string[] = [];
  for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZAB") {
    const candidate = `${letter}:\\`;
    try {
      if (existsSync(candidate)) roots.push(candidate);
    } catch {
      // skip unavailable drives
    }
  }
  return roots.length > 0 ? roots : ["C:\\"];
}

export function createSubfolder(parentDir: string, folderName: string): { ok: true; path: string } | { ok: false; error: string } {
  const clean = folderName.trim();
  if (!clean) return { ok: false, error: "Folder name is required." };
  if (/[\\/]/.test(clean)) return { ok: false, error: "Folder name cannot contain slashes." };
  const target = join(parentDir, clean);
  if (existsSync(target)) return { ok: false, error: `"${clean}" already exists.` };
  try {
    mkdirSync(target, { recursive: true });
    return { ok: true, path: target };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface FolderPickerViewProps {
  currentDir: string;
  entries: FolderEntry[];
  cursor: number;
  creatingFolder: boolean;
  newFolderName: string;
  error?: string | null;
  width: number;
  mainHeight: number;
  onRowClick: (index: number) => void;
  onNewFolderInput: (value: string) => void;
}

const LINE = { height: 1, flexShrink: 0 } as const;

export function FolderPickerView(props: FolderPickerViewProps) {
  const { currentDir, entries, cursor, creatingFolder, newFolderName, error, width, mainHeight } = props;
  const innerW = Math.max(20, width - 4);
  const innerH = Math.max(8, mainHeight - 2);
  const listBudget = Math.max(3, innerH - (creatingFolder ? 6 : 4) - (error ? 1 : 0));
  const safeCursor = Math.min(Math.max(0, cursor), Math.max(0, entries.length - 1));
  const top = Math.max(0, Math.min(safeCursor - Math.floor(listBudget / 2), entries.length - listBudget));
  const visible = entries.slice(top, top + listBudget);

  return (
    <Panel title="Choose project location" width={width} height={mainHeight} borderColor={T.teal}>
      <box style={{ height: innerH, width: innerW, flexDirection: "column", overflow: "hidden" }}>
        <text style={LINE} wrapMode="none">
          <span fg={T.dim}>{"Current: "}</span>
          <span fg={T.gold}>
            <b>{fit(collapseHome(currentDir), innerW - 9)}</b>
          </span>
        </text>
        <Rule width={innerW} />
        {creatingFolder ? (
          <box style={{ height: 1, width: innerW, flexDirection: "row", backgroundColor: T.inputFocus }}>
            <text fg={T.teal} style={{ height: 1, width: 13 }} wrapMode="none">
              {" New folder: "}
            </text>
            <input
              focused
              value={newFolderName}
              placeholder="projects"
              onInput={props.onNewFolderInput}
              style={{
                width: Math.max(10, innerW - 13),
                backgroundColor: T.inputFocus,
                focusedBackgroundColor: T.inputFocus,
                textColor: T.white,
                focusedTextColor: T.white,
                placeholderColor: T.faint,
              }}
            />
          </box>
        ) : null}
        {visible.map((entry, offset) => {
          const index = top + offset;
          const active = index === safeCursor;
          const prefix = entry.kind === "select" ? "  " : entry.kind === "parent" ? "↰ " : "▸ ";
          const fg =
            entry.kind === "select"
              ? active
                ? T.bg
                : T.teal
              : active
                ? T.white
                : entry.kind === "parent"
                  ? T.dim
                  : T.text;
          const bg = entry.kind === "select" && active ? T.teal : active ? T.panelHi : T.panel;
          return (
            <box
              key={`${entry.kind}-${entry.path}`}
              style={{ height: 1, width: innerW, flexShrink: 0, backgroundColor: bg }}
              onMouseDown={() => props.onRowClick(index)}
            >
              <text style={LINE} wrapMode="none" fg={fg}>
                {active ? <b>{fit(`${prefix}${entry.name}`, innerW)}</b> : fit(`${prefix}${entry.name}`, innerW)}
              </text>
            </box>
          );
        })}
        <box style={{ flexGrow: 1 }} />
        {error ? (
          <text style={LINE} wrapMode="none" fg={T.err}>
            {fit(`! ${error}`, innerW)}
          </text>
        ) : null}
        <text style={LINE} wrapMode="none" fg={T.faint}>
          {fit(
            creatingFolder
              ? "Enter: create folder  ·  Esc: cancel"
              : "↑↓: move  ·  Enter: open  ·  s: select current  ·  n: new folder  ·  d: drive  ·  Esc: cancel",
            innerW,
          )}
        </text>
      </box>
    </Panel>
  );
}
