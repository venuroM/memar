import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";

export interface EditorDefinition {
  id: string;
  name: string;
  /** Binary candidates searched on PATH in preference order. */
  commands: string[];
  /** Arguments placed before the project directory path. */
  args?: string[];
  /** True when the editor runs inside the terminal (like vim/nvim). */
  terminal?: boolean;
  /** Short description shown in diagnostics. */
  description: string;
  /** Official download URL. */
  url: string;
}

export interface DetectedEditor {
  id: string;
  name: string;
  command: string;
  path: string;
  args: string[];
  terminal: boolean;
  description: string;
  url: string;
}

/** Supported code editors and IDEs, in default "auto" preference order. */
export const KNOWN_EDITORS: EditorDefinition[] = [
  {
    id: "vscode",
    name: "VS Code",
    commands: ["code"],
    description: "Visual Studio Code.",
    url: "https://code.visualstudio.com",
  },
  {
    id: "cursor",
    name: "Cursor",
    commands: ["cursor"],
    description: "AI-native code editor.",
    url: "https://cursor.com",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    commands: ["windsurf"],
    description: "Windsurf agentic IDE.",
    url: "https://windsurf.com",
  },
  {
    id: "zed",
    name: "Zed",
    commands: ["zed"],
    description: "High-performance multiplayer editor.",
    url: "https://zed.dev",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    commands: ["agy", "antigravity"],
    description: "Google Antigravity IDE.",
    url: "https://antigravity.google",
  },
  {
    id: "webstorm",
    name: "WebStorm",
    commands: ["webstorm", "webstorm64"],
    description: "JetBrains JavaScript/TypeScript IDE.",
    url: "https://www.jetbrains.com/webstorm/",
  },
  {
    id: "intellij",
    name: "IntelliJ IDEA",
    commands: ["idea", "idea64"],
    description: "JetBrains JVM IDE.",
    url: "https://www.jetbrains.com/idea/",
  },
  {
    id: "pycharm",
    name: "PyCharm",
    commands: ["pycharm", "pycharm64"],
    description: "JetBrains Python IDE.",
    url: "https://www.jetbrains.com/pycharm/",
  },
  {
    id: "goland",
    name: "GoLand",
    commands: ["goland", "goland64"],
    description: "JetBrains Go IDE.",
    url: "https://www.jetbrains.com/go/",
  },
  {
    id: "rustrover",
    name: "RustRover",
    commands: ["rustrover", "rustrover64"],
    description: "JetBrains Rust IDE.",
    url: "https://www.jetbrains.com/rust/",
  },
  {
    id: "rider",
    name: "Rider",
    commands: ["rider", "rider64"],
    description: "JetBrains .NET IDE.",
    url: "https://www.jetbrains.com/rider/",
  },
  {
    id: "android-studio",
    name: "Android Studio",
    commands: ["studio", "studio64"],
    description: "Official Android & Flutter IDE.",
    url: "https://developer.android.com/studio",
  },
  {
    id: "sublime",
    name: "Sublime Text",
    commands: ["subl"],
    description: "Fast lightweight text editor.",
    url: "https://www.sublimetext.com",
  },
  {
    id: "nvim",
    name: "Neovim",
    commands: ["nvim"],
    terminal: true,
    description: "Modern Vim fork in the terminal.",
    url: "https://neovim.io",
  },
  {
    id: "vim",
    name: "Vim",
    commands: ["vim"],
    terminal: true,
    description: "Classic terminal editor.",
    url: "https://www.vim.org",
  },
];

function fallbackEditorPaths(id: string): string[] {
  const home = homedir();
  const candidates: string[] = [];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA ?? "";
    const appData = process.env.APPDATA ?? "";
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    const map: Record<string, string[]> = {
      vscode: [
        local && join(local, "Programs", "Microsoft VS Code", "bin", "code.cmd"),
        join(programFiles, "Microsoft VS Code", "bin", "code.cmd"),
      ].filter(Boolean) as string[],
      cursor: [
        local && join(local, "Programs", "cursor", "resources", "app", "bin", "cursor.cmd"),
      ].filter(Boolean) as string[],
      windsurf: [
        local && join(local, "Programs", "Windsurf", "bin", "windsurf.cmd"),
      ].filter(Boolean) as string[],
      zed: [
        local && join(local, "Programs", "Zed", "bin", "zed.exe"),
      ].filter(Boolean) as string[],
      antigravity: [
        join(home, ".gemini", "antigravity", "bin", "agy.exe"),
        join(home, ".gemini", "antigravity", "bin", "agy.cmd"),
        appData && join(appData, "Antigravity", "bin", "agy.exe"),
        appData && join(appData, "Antigravity", "bin", "antigravity.exe"),
        local && join(local, "Programs", "Antigravity", "bin", "antigravity.cmd"),
        local && join(local, "Programs", "Antigravity", "bin", "agy.cmd"),
        local && join(local, "Programs", "Antigravity", "Antigravity.exe"),
      ].filter(Boolean) as string[],
      sublime: [
        join(programFiles, "Sublime Text", "subl.exe"),
        join(programFiles, "Sublime Text 3", "subl.exe"),
      ],
    };
    candidates.push(...(map[id] ?? []));
  } else if (process.platform === "darwin") {
    const map: Record<string, string[]> = {
      vscode: ["/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"],
      cursor: ["/Applications/Cursor.app/Contents/Resources/app/bin/cursor"],
      windsurf: ["/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf"],
      zed: ["/Applications/Zed.app/Contents/MacOS/cli"],
      antigravity: ["/Applications/Antigravity.app/Contents/Resources/app/bin/agy"],
      sublime: ["/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl"],
    };
    candidates.push(...(map[id] ?? []));
  } else {
    const def = KNOWN_EDITORS.find((e) => e.id === id);
    for (const cmd of def?.commands ?? [id]) {
      candidates.push(join(home, ".local", "bin", cmd));
    }
  }
  return candidates;
}

const DEFAULT_WHICH = (command: string): string | null => {
  try {
    return Bun.which(command) ?? null;
  } catch {
    return null;
  }
};

/** Detect all installed code editors on PATH (and standard install directories when using the default lookup). */
export function detectEditors(whichFn: (command: string) => string | null = DEFAULT_WHICH): DetectedEditor[] {
  const useFallback = whichFn === DEFAULT_WHICH;
  const detected: DetectedEditor[] = [];
  for (const def of KNOWN_EDITORS) {
    let resolvedCmd = def.commands[0]!;
    let resolvedPath: string | null = null;
    for (const cmd of def.commands) {
      const path = whichFn(cmd);
      if (path) {
        resolvedCmd = cmd;
        resolvedPath = path;
        break;
      }
    }
    if (!resolvedPath && useFallback) {
      for (const candidate of fallbackEditorPaths(def.id)) {
        if (existsSync(candidate)) {
          resolvedPath = candidate;
          resolvedCmd = basename(candidate);
          break;
        }
      }
    }
    if (!resolvedPath) continue;
    detected.push({
      id: def.id,
      name: def.name,
      command: resolvedCmd,
      path: resolvedPath,
      args: def.args ?? [],
      terminal: Boolean(def.terminal),
      description: def.description,
      url: def.url,
    });
  }
  return detected;
}

/** Pick the editor matching `preference` ("auto", known id, or command), falling back to the first detected GUI editor unless `allowFallback` is false. */
export function selectEditor(
  preference: string,
  detected: DetectedEditor[] = detectEditors(),
  whichFn: (command: string) => string | null = DEFAULT_WHICH,
  options: { allowFallback?: boolean } = {},
): DetectedEditor | undefined {
  const pref = (preference || "auto").trim();
  const allowFallback = options.allowFallback !== false;
  if (pref !== "auto") {
    const known = KNOWN_EDITORS.find(
      (editor) => editor.id === pref || editor.commands.includes(pref),
    );
    if (known) {
      const match = detected.find((editor) => editor.id === known.id);
      if (match) return match;
    } else {
      const path = whichFn(pref);
      if (path) {
        return {
          id: pref,
          name: pref,
          command: pref,
          path,
          args: [],
          terminal: false,
          description: "Custom editor command.",
          url: "",
        };
      }
    }
    if (!allowFallback) return undefined;
  }
  return detected.find((editor) => !editor.terminal) ?? detected[0];
}

/** Require an editor or throw a clear MemarError with install hints. */
export function requireEditor(preference: string, options: { explicit?: boolean } = {}): DetectedEditor {
  const detected = detectEditors();
  const editor = selectEditor(preference, detected, DEFAULT_WHICH, { allowFallback: !options.explicit });
  if (editor) return editor;
  if (options.explicit && preference !== "auto") {
    throw new MemarError("NOT_FOUND", `Editor "${preference}" is not installed or not on PATH.`, {
      hint: "Run `memar editors` to see detected editors on your system.",
    });
  }
  throw new MemarError("NOT_FOUND", "No supported code editor was found on PATH.", {
    hint: "Install VS Code, Cursor, Zed, Windsurf, or run `memar editors` to see supported editors.",
  });
}

function buildEditorSpawn(editor: Pick<DetectedEditor, "command" | "path" | "args">, dir: string, platform: NodeJS.Platform = process.platform): {
  argv: string[];
  windowsVerbatimArguments: boolean;
} {
  const target = editor.path || editor.command;
  const fullArgs = [...(editor.args ?? []), dir];
  if (platform === "win32" && /\.(?:cmd|bat)$/i.test(target)) {
    const quote = (value: string) => {
      const clean = value.replace(/[\r\n\0]/g, "");
      return /[\s"&|<>^%]/.test(clean) ? `"${clean.replace(/"/g, '\\"')}"` : clean;
    };
    const cmdLine = [target, ...fullArgs].map(quote).join(" ");
    return {
      argv: ["cmd.exe", "/d", "/s", "/c", `"${cmdLine}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { argv: [target, ...fullArgs], windowsVerbatimArguments: false };
}

/** Open `dir` in a GUI code editor (detached). */
export function openInEditor(dir: string, editor: Pick<DetectedEditor, "command" | "path" | "args" | "name" | "terminal">): void {
  if (!existsSync(dir)) {
    throw new MemarError("NOT_FOUND", `Project folder not found: ${dir}`);
  }
  if (editor.terminal) {
    throw new MemarError("USAGE", `${editor.name} is a terminal editor and cannot be launched detached without a terminal.`, {
      hint: `Run \`${editor.command} "${dir}"\` inside your terminal, or choose a GUI editor in Settings.`,
    });
  }
  const { argv, windowsVerbatimArguments } = buildEditorSpawn(editor, dir);
  try {
    const child = Bun.spawn(argv, {
      cwd: dir,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      windowsHide: true,
      windowsVerbatimArguments,
    });
    child.unref();
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not open ${editor.name}: ${errorMessage(error)}`, {
      hint: `Try running \`${editor.path || editor.command} "${dir}"\` directly in your terminal.`,
      cause: error,
    });
  }
}

/** Open `dir` in a terminal editor attached to the current TTY (returns its exit code). */
export async function openInTerminalEditor(
  dir: string,
  editor: Pick<DetectedEditor, "command" | "path" | "args" | "name">,
): Promise<number> {
  if (!existsSync(dir)) {
    throw new MemarError("NOT_FOUND", `Project folder not found: ${dir}`);
  }
  const { argv, windowsVerbatimArguments } = buildEditorSpawn(editor, dir);
  try {
    const child = Bun.spawn(argv, {
      cwd: dir,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      windowsVerbatimArguments,
    });
    return await child.exited;
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not launch ${editor.name}: ${errorMessage(error)}`, { cause: error });
  }
}
