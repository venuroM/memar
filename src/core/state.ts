import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, memarHome, setConfigValue, type MemarConfig } from "./config.ts";
import { MemarError, errorMessage } from "./errors.ts";

/** Number of builds with the same blueprint before Memar suggests making it the default. */
export const DEFAULT_SUGGEST_THRESHOLD = 3;
const MAX_RECENT_PROJECTS = 12;

export interface BlueprintUsage {
  count: number;
  lastUsedAt: string;
}

export interface RecentProject {
  name: string;
  blueprintId: string;
  targetDir: string;
  createdAt: string;
}

export interface MemarState {
  usage: Record<string, BlueprintUsage>;
  dismissedDefaults: string[];
  recentProjects: RecentProject[];
}

export function statePath(): string {
  return join(memarHome(), "state.json");
}

export function emptyState(): MemarState {
  return {
    usage: {},
    dismissedDefaults: [],
    recentProjects: [],
  };
}

function sanitizeState(raw: unknown): MemarState {
  const state = emptyState();
  if (typeof raw !== "object" || raw === null) return state;
  const obj = raw as Record<string, unknown>;

  if (obj.usage && typeof obj.usage === "object" && !Array.isArray(obj.usage)) {
    for (const [id, entry] of Object.entries(obj.usage as Record<string, unknown>)) {
      if (id === "__proto__" || id === "constructor" || id === "prototype") continue;
      if (typeof entry !== "object" || entry === null) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.count === "number" && Number.isInteger(item.count) && item.count > 0) {
        state.usage[id] = {
          count: item.count,
          lastUsedAt: typeof item.lastUsedAt === "string" ? item.lastUsedAt : "",
        };
      }
    }
  }

  if (Array.isArray(obj.dismissedDefaults)) {
    state.dismissedDefaults = obj.dismissedDefaults.filter((item): item is string => typeof item === "string" && item.trim() !== "");
  }

  if (Array.isArray(obj.recentProjects)) {
    state.recentProjects = obj.recentProjects
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .filter(
        (item) =>
          typeof item.name === "string" &&
          typeof item.blueprintId === "string" &&
          typeof item.targetDir === "string" &&
          typeof item.createdAt === "string",
      )
      .map((item) => ({
        name: String(item.name),
        blueprintId: String(item.blueprintId),
        targetDir: String(item.targetDir),
        createdAt: String(item.createdAt),
      }))
      .slice(0, MAX_RECENT_PROJECTS);
  }

  return state;
}

export function loadState(): MemarState {
  const path = statePath();
  if (!existsSync(path)) return emptyState();
  try {
    return sanitizeState(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return emptyState();
  }
}

export function saveState(state: MemarState): void {
  const path = statePath();
  try {
    mkdirSync(memarHome(), { recursive: true });
    writeFileSync(path, `${JSON.stringify(sanitizeState(state), null, 2)}\n`, "utf8");
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not save state to ${path}: ${errorMessage(error)}`, { cause: error });
  }
}

export interface RecordProjectInput {
  blueprintId: string;
  name: string;
  targetDir: string;
  now?: Date;
}

export interface RecordProjectResult {
  state: MemarState;
  count: number;
  /** True when the user just reached the threshold to suggest setting this blueprint as default. */
  shouldSuggestDefault: boolean;
}

/** Record a successful project creation and check whether to suggest pinning this blueprint as default. */
export function recordProjectCreated(
  input: RecordProjectInput,
  config: MemarConfig = loadConfig(),
): RecordProjectResult {
  const state = loadState();
  const timestamp = (input.now ?? new Date()).toISOString();
  const prev = state.usage[input.blueprintId]?.count ?? 0;
  const count = prev + 1;

  state.usage[input.blueprintId] = { count, lastUsedAt: timestamp };
  state.recentProjects = [
    { name: input.name, blueprintId: input.blueprintId, targetDir: input.targetDir, createdAt: timestamp },
    ...state.recentProjects.filter((item) => item.targetDir !== input.targetDir),
  ].slice(0, MAX_RECENT_PROJECTS);

  saveState(state);

  const alreadyDefault = config.defaultBlueprint === input.blueprintId;
  const dismissed = state.dismissedDefaults.includes(input.blueprintId);
  const shouldSuggestDefault = !alreadyDefault && !dismissed && count >= DEFAULT_SUGGEST_THRESHOLD;

  return { state, count, shouldSuggestDefault };
}

export interface DefaultBlueprintInfo {
  blueprintId: string;
  /** "pinned" when explicitly set in config; "frequent" when learned from usage counts. */
  source: "pinned" | "frequent";
  count: number;
}

/** Return the user's pinned default blueprint, or their most-used blueprint once it reaches the threshold. */
export function getDefaultBlueprintInfo(
  state: MemarState = loadState(),
  config: MemarConfig = loadConfig(),
): DefaultBlueprintInfo | null {
  if (config.defaultBlueprint) {
    return {
      blueprintId: config.defaultBlueprint,
      source: "pinned",
      count: state.usage[config.defaultBlueprint]?.count ?? 0,
    };
  }
  let best: { id: string; count: number; lastUsedAt: string } | undefined;
  for (const [id, entry] of Object.entries(state.usage)) {
    if (entry.count < DEFAULT_SUGGEST_THRESHOLD) continue;
    if (state.dismissedDefaults.includes(id)) continue;
    if (
      !best ||
      entry.count > best.count ||
      (entry.count === best.count && entry.lastUsedAt > best.lastUsedAt)
    ) {
      best = { id, count: entry.count, lastUsedAt: entry.lastUsedAt };
    }
  }
  return best ? { blueprintId: best.id, source: "frequent", count: best.count } : null;
}

/** Explicitly pin or clear the user's default blueprint in config. */
export function setDefaultBlueprint(blueprintId: string): MemarConfig {
  const trimmed = blueprintId.trim();
  const { config } = setConfigValue("defaultBlueprint", trimmed);
  if (trimmed) {
    const state = loadState();
    const next = state.dismissedDefaults.filter((id) => id !== trimmed);
    if (next.length !== state.dismissedDefaults.length) {
      state.dismissedDefaults = next;
      saveState(state);
    }
  }
  return config;
}

/** Suppress future "set as default?" prompts for a blueprint until it is explicitly pinned. */
export function dismissDefaultSuggestion(blueprintId: string): MemarState {
  const state = loadState();
  const trimmed = blueprintId.trim();
  if (trimmed && !state.dismissedDefaults.includes(trimmed)) {
    state.dismissedDefaults.push(trimmed);
    saveState(state);
  }
  return state;
}
