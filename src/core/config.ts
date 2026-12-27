import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";

export type LaunchMode = "ask" | "tui" | "web";

export const LAUNCH_MODES = ["ask", "tui", "web"] as const;

export interface MemarConfig {
  /** Name used for {{author}} in generated files and LICENSEs. */
  author: string;
  /** Default location for new projects. Empty string means the home folder. */
  defaultDirectory: string;
  /** Preferred coding agent id, or "auto". */
  agent: string;
  /** Preferred code editor id, or "auto". */
  editor: string;
  /** Whether create flows should offer to launch an agent by default. */
  launchAgent: boolean;
  /** Default port for the web studio. */
  webPort: number;
  /** What `memar` with no arguments should launch in an interactive terminal. */
  defaultMode: LaunchMode;
  /** Pinned default blueprint id, or empty string for automatic suggestion. */
  defaultBlueprint: string;
}

export const CONFIG_KEYS = [
  "author",
  "defaultDirectory",
  "agent",
  "editor",
  "launchAgent",
  "webPort",
  "defaultMode",
  "defaultBlueprint",
] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

export function memarHome(): string {
  const override = process.env.MEMAR_HOME?.trim();
  return resolve(override && override.length > 0 ? expandHome(override) : join(homedir(), ".memar"));
}

export function configPath(): string {
  return join(memarHome(), "config.json");
}

export function templatesDir(): string {
  return join(memarHome(), "templates");
}

export function binDir(): string {
  return join(memarHome(), "bin");
}

export function installedBinaryPath(): string {
  return join(binDir(), process.platform === "win32" ? "memar.exe" : "memar");
}

export function expandHome(input: string): string {
  const value = input.trim();
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    const rest = value.slice(2).split(/[\\/]+/).filter(Boolean);
    return rest.length > 0 ? join(homedir(), ...rest) : homedir();
  }
  return value;
}

export function collapseHome(input: string): string {
  const home = homedir();
  if (input === home) return "~";
  if (input.startsWith(home + "/") || input.startsWith(home + "\\")) {
    return `~${input.slice(home.length).replace(/\\/g, "/")}`;
  }
  return input;
}

export function defaultAuthor(): string {
  const env = process.env.MEMAR_AUTHOR?.trim();
  if (env) return env;
  try {
    const username = process.env.USERNAME || process.env.USER || homedir().split(/[\\/]/).pop() || "";
    return username.trim() || "Your Name";
  } catch {
    return "Your Name";
  }
}

export function defaultConfig(): MemarConfig {
  return {
    author: defaultAuthor(),
    defaultDirectory: "",
    agent: "auto",
    editor: "auto",
    launchAgent: true,
    webPort: 4310,
    defaultMode: "ask",
    defaultBlueprint: "",
  };
}

function sanitizeConfig(raw: unknown): MemarConfig {
  const config = defaultConfig();
  if (typeof raw !== "object" || raw === null) return config;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.author === "string" && obj.author.trim() !== "") config.author = obj.author.trim();
  if (typeof obj.defaultDirectory === "string") config.defaultDirectory = obj.defaultDirectory.trim();
  if (typeof obj.agent === "string" && obj.agent.trim() !== "") config.agent = obj.agent.trim();
  if (typeof obj.editor === "string" && obj.editor.trim() !== "") config.editor = obj.editor.trim();
  if (typeof obj.launchAgent === "boolean") config.launchAgent = obj.launchAgent;
  if (typeof obj.webPort === "number" && Number.isInteger(obj.webPort) && obj.webPort >= 1 && obj.webPort <= 65535) {
    config.webPort = obj.webPort;
  }
  if (typeof obj.defaultMode === "string" && (LAUNCH_MODES as readonly string[]).includes(obj.defaultMode)) {
    config.defaultMode = obj.defaultMode as LaunchMode;
  }
  if (typeof obj.defaultBlueprint === "string") config.defaultBlueprint = obj.defaultBlueprint.trim();
  return config;
}

export function loadConfig(): MemarConfig {
  const path = configPath();
  if (!existsSync(path)) return defaultConfig();
  try {
    const text = readFileSync(path, "utf8");
    return sanitizeConfig(JSON.parse(text));
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(config: MemarConfig): void {
  const path = configPath();
  try {
    mkdirSync(memarHome(), { recursive: true });
    writeFileSync(path, `${JSON.stringify(sanitizeConfig(config), null, 2)}\n`, "utf8");
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not save config to ${path}: ${errorMessage(error)}`, { cause: error });
  }
}

/** Parse a value for `memar config set <key> <value>` and apply it. */
export function setConfigValue(key: string, rawValue: string): { config: MemarConfig; key: ConfigKey; value: string | boolean | number } {
  if (!(CONFIG_KEYS as readonly string[]).includes(key)) {
    throw new MemarError("USAGE", `Unknown config key "${key}". Valid keys: ${CONFIG_KEYS.join(", ")}.`);
  }
  const config = loadConfig();
  let value: string | boolean | number;
  switch (key as ConfigKey) {
    case "author": {
      const trimmed = rawValue.trim();
      if (!trimmed) throw new MemarError("USAGE", "author cannot be empty.");
      config.author = trimmed;
      value = trimmed;
      break;
    }
    case "defaultDirectory": {
      const trimmed = rawValue.trim();
      config.defaultDirectory = trimmed === "" || trimmed === "-" ? "" : expandHome(trimmed);
      value = config.defaultDirectory;
      break;
    }
    case "agent": {
      const trimmed = rawValue.trim();
      if (!trimmed) throw new MemarError("USAGE", 'agent cannot be empty. Use "auto" or an agent id.');
      config.agent = trimmed;
      value = trimmed;
      break;
    }
    case "editor": {
      const trimmed = rawValue.trim();
      if (!trimmed) throw new MemarError("USAGE", 'editor cannot be empty. Use "auto" or an editor id.');
      config.editor = trimmed;
      value = trimmed;
      break;
    }
    case "launchAgent": {
      const normalized = rawValue.trim().toLowerCase();
      if (["true", "1", "yes", "on"].includes(normalized)) value = true;
      else if (["false", "0", "no", "off"].includes(normalized)) value = false;
      else throw new MemarError("USAGE", 'launchAgent must be "true" or "false".');
      config.launchAgent = value;
      break;
    }
    case "webPort": {
      const port = Number(rawValue);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new MemarError("USAGE", "webPort must be an integer between 1 and 65535.");
      }
      config.webPort = port;
      value = port;
      break;
    }
    case "defaultMode": {
      const normalized = rawValue.trim().toLowerCase();
      if (!(LAUNCH_MODES as readonly string[]).includes(normalized)) {
        throw new MemarError("USAGE", `defaultMode must be one of: ${LAUNCH_MODES.join(", ")}.`);
      }
      config.defaultMode = normalized as LaunchMode;
      value = config.defaultMode;
      break;
    }
    case "defaultBlueprint": {
      const trimmed = rawValue.trim();
      config.defaultBlueprint = trimmed === "-" ? "" : trimmed;
      value = config.defaultBlueprint;
      break;
    }
  }
  saveConfig(config);
  return { config, key: key as ConfigKey, value };
}

/** Where new projects go by default (config value, or the home folder). */
export function defaultProjectsDirectory(config: MemarConfig = loadConfig()): string {
  if (config.defaultDirectory) {
    const expanded = resolve(expandHome(config.defaultDirectory));
    if (existsSync(expanded)) return expanded;
  }
  return homedir();
}
