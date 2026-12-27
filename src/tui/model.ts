import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { selectAgent, type DetectedAgent } from "../core/agents.ts";
import { collapseHome, defaultProjectsDirectory, expandHome, type MemarConfig } from "../core/config.ts";
import { errorMessage } from "../core/errors.ts";
import { validateProjectName } from "../core/naming.ts";
import { planScaffold, type ApplyResult, type ScaffoldPlan } from "../core/scaffold.ts";
import type { LoadedBlueprint, VarDef } from "../core/template.ts";
import { asciiTreeLines, buildTree } from "../core/tree.ts";
import { resolveVariables, type VarInput } from "../core/variables.ts";

/* --------------------------------- project draft -------------------------------- */

export interface Step2Draft {
  blueprintId: string;
  /** Raw location text as typed by the user (may start with `~`). */
  parentDir: string;
  name: string;
  overrides: Record<string, VarInput>;
  launch: boolean;
  into: boolean;
  force: boolean;
}

export interface TuiProjectResult {
  name: string;
  targetDir: string;
  blueprintId: string;
  blueprintName: string;
  plan: ScaffoldPlan;
  result: ApplyResult;
  overrides: Record<string, VarInput>;
}

export interface TuiResumeInfo {
  project: TuiProjectResult;
  agentName?: string;
  exitCode?: number;
  error?: string;
  summary?: string;
}

export type TuiOutcome =
  | { kind: "exit"; code: number }
  | { kind: "agent"; dir: string; agent: DetectedAgent; project: TuiProjectResult }
  | { kind: "commands"; dir: string; commands: string[]; project: TuiProjectResult }
  | { kind: "install-tool"; toolId: string; toolName: string; project: TuiProjectResult };

export type ExistingMode = "off" | "skip" | "overwrite";

export type Step2Field =
  | { kind: "name"; key: "name"; label: string }
  | { kind: "location"; key: "location"; label: string }
  | { kind: "existing"; key: "existing"; label: string }
  | { kind: "var"; key: string; label: string; varDef: VarDef }
  | { kind: "launch"; key: "launch"; label: string }
  | { kind: "create"; key: "create"; label: string };

/* ------------------------------------ naming ------------------------------------ */

const LANG_PREFIX = /^(typescript|javascript|python|rust|go|java|csharp|cpp|c|ruby|elixir|web)-/;
const RUNTIME_PREFIX = /^(bun|node|deno)-/;

/** A friendly default project name derived from the blueprint id (e.g. `typescript-bun-cli` → `my-cli`). */
export function defaultProjectName(blueprint: Pick<LoadedBlueprint, "id">): string {
  let stem = blueprint.id.toLowerCase();
  const withoutLang = stem.replace(LANG_PREFIX, "");
  if (withoutLang !== stem && withoutLang.length >= 2) {
    stem = withoutLang;
    const withoutRuntime = stem.replace(RUNTIME_PREFIX, "");
    if (withoutRuntime !== stem && withoutRuntime.length >= 2) stem = withoutRuntime;
  }
  const clean = stem.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return clean ? `my-${clean}`.slice(0, 60) : "my-app";
}

export function createDraft(blueprint: LoadedBlueprint, config: MemarConfig): Step2Draft {
  return {
    blueprintId: blueprint.id,
    parentDir: defaultProjectsDirectory(config),
    name: defaultProjectName(blueprint),
    overrides: {},
    launch: config.launchAgent,
    into: false,
    force: false,
  };
}

/* ----------------------------------- registry ----------------------------------- */

/** Filter blueprints by whitespace-separated search tokens. */
export function filterBlueprints(blueprints: LoadedBlueprint[], query: string): LoadedBlueprint[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return blueprints;
  return blueprints.filter((blueprint) => {
    const haystack = [
      blueprint.id,
      blueprint.name,
      blueprint.language,
      blueprint.runtime ?? "",
      blueprint.category,
      blueprint.description,
      blueprint.source === "custom" ? "custom" : "builtin",
      ...blueprint.tags,
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Valid name, or `my-app` while the typed name is not usable yet. */
export function effectiveProjectName(name: string): string {
  return validateProjectName(name) ? "my-app" : name;
}

/**
 * Resolved default for one variable when no overrides are set (so it may reference `{{name}}`),
 * or `undefined` when the default cannot be resolved (e.g. a required variable without a default).
 */
export function defaultForVar(
  blueprint: LoadedBlueprint,
  key: string,
  input: { name: string; author: string; now: Date },
): string | boolean | undefined {
  try {
    const resolved = resolveVariables(blueprint, {
      name: effectiveProjectName(input.name),
      author: input.author,
      now: input.now,
      overrides: {},
    });
    return resolved.vars[key];
  } catch {
    return undefined;
  }
}

/**
 * Store one variable override, dropping it when it matches the resolved default so untouched
 * variables keep following values derived from the project name.
 */
export function withVarValue(
  draft: Step2Draft,
  blueprint: LoadedBlueprint,
  config: Pick<MemarConfig, "author">,
  now: Date,
  key: string,
  value: string | boolean,
): Step2Draft {
  const fallback = defaultForVar(blueprint, key, { name: draft.name, author: config.author, now });
  const overrides = { ...draft.overrides };
  if (fallback !== undefined && fallback === value) delete overrides[key];
  else overrides[key] = value;
  return { ...draft, overrides };
}

/** How many two-line blueprint rows fit in step 1 for the current height. */
export function chooseVisibleItems(mainHeight: number, hasNotice: boolean): number {
  const innerH = Math.max(6, mainHeight - 2);
  const listRows = Math.max(2, innerH - 3 - (hasNotice ? 1 : 0));
  return Math.max(1, Math.floor(listRows / 2));
}

/** Fill required string/text variables with placeholder sample values for a step-1 preview. */
export function sampleOverrides(blueprint: LoadedBlueprint): Record<string, VarInput> {
  const overrides: Record<string, VarInput> = {};
  for (const def of blueprint.vars) {
    if (def.default === undefined && (def.type === "string" || def.type === "text")) {
      overrides[def.key] = def.placeholder ?? "sample";
    }
  }
  return overrides;
}

export function buildTreeLines(files: Array<{ path: string }>, directories: Array<{ path: string }>): string[] {
  const tree = buildTree(files, directories.map((dir) => dir.path));
  return asciiTreeLines(tree);
}

/* ------------------------------------ target ------------------------------------ */

export interface TargetInspection {
  /** Absolute parent folder ("" when the location is empty). */
  parentResolved: string;
  parentProblem?: string;
  targetDir: string;
  exists: boolean;
  isDirectory: boolean;
  isFile: boolean;
  nonEmpty: boolean;
  itemCount: number;
}

export function inspectTarget(parentInput: string, name: string): TargetInspection {
  const raw = parentInput.trim();
  const parentResolved = raw ? resolve(expandHome(raw)) : "";
  let parentProblem: string | undefined;
  if (!raw) {
    parentProblem = "Location is required.";
  } else if (existsSync(parentResolved)) {
    try {
      if (!statSync(parentResolved).isDirectory()) parentProblem = "Location is not a folder.";
    } catch {
      parentProblem = "Location cannot be read.";
    }
  }

  const cleanName = name.trim();
  const targetDir = parentResolved ? resolve(parentResolved, cleanName || "project") : "";
  let exists = false;
  let isDirectory = false;
  let isFile = false;
  let nonEmpty = false;
  let itemCount = 0;

  if (targetDir && existsSync(targetDir)) {
    try {
      const stats = statSync(targetDir);
      exists = true;
      isDirectory = stats.isDirectory();
      isFile = !isDirectory;
      if (isDirectory) {
        itemCount = readdirSync(targetDir).length;
        nonEmpty = itemCount > 0;
      }
    } catch {
      exists = false;
    }
  }

  const result: TargetInspection = {
    parentResolved,
    targetDir,
    exists,
    isDirectory,
    isFile,
    nonEmpty,
    itemCount,
  };
  if (parentProblem) result.parentProblem = parentProblem;
  return result;
}

/* ----------------------------------- variables ---------------------------------- */

function fallbackValue(def: VarDef, override: VarInput | undefined): string | boolean {
  if (def.type === "boolean") {
    if (typeof override === "boolean") return override;
    return def.default === true;
  }
  if (def.type === "select") {
    if (typeof override === "string" && def.options?.some((option) => option.value === override)) return override;
    const fallback = def.default !== undefined ? String(def.default) : (def.options?.[0]?.value ?? "");
    return fallback;
  }
  if (override !== undefined && override !== null) return String(override);
  if (typeof def.default === "string") return def.default.replace(/\{\{[^}]*\}\}/g, "").replace(/\s+/g, " ").trim();
  return "";
}

export interface EvaluateDraftResult {
  nameError?: string;
  /** Valid name, or `my-app` when the typed name is not usable yet. */
  effectiveName: string;
  vars: Record<string, string | boolean>;
  defaults: Record<string, string | boolean>;
  varsError?: string;
  target: TargetInspection;
  plan?: ScaffoldPlan;
  planError?: string;
  treeLines: string[];
}

/** Resolve variables, inspect the target folder and dry-run the scaffold for live preview. */
export function evaluateDraft(
  blueprint: LoadedBlueprint,
  draft: Step2Draft,
  config: MemarConfig,
  now: Date,
): EvaluateDraftResult {
  const nameError = validateProjectName(draft.name);
  const effectiveName = nameError ? "my-app" : draft.name;
  const target = inspectTarget(draft.parentDir, effectiveName);

  let vars: Record<string, string | boolean> = {};
  let defaults: Record<string, string | boolean> = {};
  let varsError: string | undefined;
  const baseInput = { name: effectiveName, author: config.author, now, overrides: draft.overrides };
  try {
    vars = resolveVariables(blueprint, baseInput).vars;
  } catch (error) {
    varsError = errorMessage(error);
    for (const def of blueprint.vars) {
      vars[def.key] = fallbackValue(def, draft.overrides[def.key]);
    }
  }
  try {
    defaults = resolveVariables(blueprint, { ...baseInput, overrides: {} }).vars;
  } catch {
    defaults = {};
  }

  let plan: ScaffoldPlan | undefined;
  let planError: string | undefined;
  if (!varsError && !target.parentProblem) {
    const targetDir = target.targetDir || resolve(homedir(), effectiveName || "my-app");
    try {
      plan = planScaffold({
        blueprint,
        targetDir,
        name: effectiveName,
        author: config.author,
        overrides: draft.overrides,
        now,
      });
    } catch (error) {
      planError = errorMessage(error);
    }
  } else if (target.parentProblem) {
    planError = target.parentProblem;
  }

  const result: EvaluateDraftResult = { effectiveName, vars, defaults, target, treeLines: [] };
  if (nameError) result.nameError = nameError;
  if (varsError) result.varsError = varsError;
  if (plan) {
    result.plan = plan;
    result.treeLines = buildTreeLines(plan.files, plan.directories);
  }
  if (planError) result.planError = planError;
  return result;
}

/** Text of the guidance line under the form when the target needs attention. */
export interface WarningInfo {
  text: string;
  tone: "err" | "gold" | "teal" | "terra";
}

export interface CreateReadiness {
  canCreate: boolean;
  /** Why creation is blocked (when `canCreate` is false). */
  reason?: string;
  /** `err` for invalid input, `gold` for a choice the user needs to make. */
  tone?: "err" | "gold";
  /** Non-blocking note shown when the user can create right now. */
  info?: WarningInfo;
}

/** Decide whether the Create button is enabled and what to tell the user. */
export function createReadiness(evaluation: EvaluateDraftResult, draft: Pick<Step2Draft, "into" | "force" | "parentDir">): CreateReadiness {
  if (evaluation.nameError) return { canCreate: false, reason: evaluation.nameError, tone: "err" };
  if (evaluation.varsError) return { canCreate: false, reason: evaluation.varsError, tone: "err" };
  const target = evaluation.target;
  if (target.parentProblem) {
    return { canCreate: false, reason: target.parentProblem, tone: draft.parentDir.trim() ? "err" : "gold" };
  }
  if (target.isFile) {
    return {
      canCreate: false,
      tone: "err",
      reason: "A file already exists at the target path — pick another name or location.",
    };
  }
  if (target.nonEmpty && existingModeOf(draft) === "off") {
    return {
      canCreate: false,
      tone: "gold",
      reason: "This folder isn't empty. On Existing folder choose Add into or Overwrite conflicts (Space or ←→), or pick another name.",
    };
  }
  if (evaluation.planError) return { canCreate: false, reason: evaluation.planError, tone: "err" };
  if (!evaluation.plan) return { canCreate: false, reason: "Nothing to create yet.", tone: "err" };
  if (target.nonEmpty) {
    const info = existingWarning(target, draft);
    if (info) return { canCreate: true, info };
  }
  return { canCreate: true };
}

export function existingModeOf(draft: Pick<Step2Draft, "into" | "force">): ExistingMode {
  return draft.force ? "overwrite" : draft.into ? "skip" : "off";
}

export function cycleExistingMode(mode: ExistingMode, direction: 1 | -1): ExistingMode {
  const order: ExistingMode[] = ["off", "skip", "overwrite"];
  const index = order.indexOf(mode);
  return order[(index + direction + order.length) % order.length]!;
}

export function existingWarning(target: TargetInspection, draft: Pick<Step2Draft, "into" | "force">): WarningInfo | null {
  if (target.isFile) {
    return { tone: "err", text: "A file already exists at the target path — pick another name or location." };
  }
  if (!target.nonEmpty) return null;
  const mode = existingModeOf(draft);
  if (mode === "overwrite") {
    return { tone: "terra", text: "Existing folder: conflicting files will be overwritten. Extra files are never deleted." };
  }
  if (mode === "skip") {
    return { tone: "teal", text: "Existing folder: existing files stay untouched; only new files are added." };
  }
  return { tone: "gold", text: "Existing folder isn't empty. Choose how to add into it below." };
}

export function existingModeLabel(mode: ExistingMode): string {
  if (mode === "overwrite") return "Overwrite files";
  if (mode === "skip") return "Add into · skip";
  return "Off · don't add";
}

/* ------------------------------------- fields ----------------------------------- */

export interface BuildFieldsInput {
  blueprint: LoadedBlueprint;
  evaluation: EvaluateDraftResult;
  availableAgent?: DetectedAgent;
  agentPreference: string;
}

export function buildStep2Fields(input: BuildFieldsInput): Step2Field[] {
  const { blueprint, evaluation } = input;
  const fields: Step2Field[] = [
    { kind: "name", key: "name", label: "Project name" },
    { kind: "location", key: "location", label: "Location" },
  ];
  if (evaluation.target.nonEmpty) {
    fields.push({ kind: "existing", key: "existing", label: "Existing folder" });
  }
  for (const def of blueprint.vars) {
    fields.push({ kind: "var", key: def.key, label: def.label, varDef: def });
  }
  fields.push({ kind: "launch", key: "launch", label: "Launch agent" });
  fields.push({ kind: "create", key: "create", label: "Create project" });
  return fields;
}

export function isTextInputField(field: Step2Field | undefined): boolean {
  if (!field) return false;
  if (field.kind === "name" || field.kind === "location") return true;
  if (field.kind === "var") return field.varDef.type === "string" || field.varDef.type === "text";
  return false;
}

export function fieldHelp(
  field: Step2Field | undefined,
  input: {
    blueprint: LoadedBlueprint;
    draft: Step2Draft;
    evaluation: EvaluateDraftResult;
    availableAgent?: DetectedAgent;
    agentPreference: string;
    config: MemarConfig;
  },
): string {
  if (!field) return "";
  const { draft, evaluation, availableAgent, agentPreference } = input;
  switch (field.kind) {
    case "name":
      return "Drives the folder name, title, slug, package names and built-in variables. Letters, numbers, spaces, dots, dashes and underscores.";
    case "location": {
      const target = collapseHome(evaluation.target.targetDir || "");
      return target ? `Parent folder — the project is created at ${target}. ~ is expanded to your home folder.` : "Parent folder where the new project folder will be created.";
    }
    case "existing": {
      const mode = existingModeOf(draft);
      if (mode === "skip") return "Add into the folder: new files are written, existing files are skipped. Nothing is ever deleted.";
      if (mode === "overwrite") return "Add into the folder and overwrite conflicting files. Other existing files are left untouched.";
      return "This folder already has files. Choose Add into (skip existing) or Overwrite conflicts to continue.";
    }
    case "var": {
      const def = field.varDef;
      const bits: string[] = [];
      if (def.description) bits.push(def.description);
      if (def.type === "boolean") {
        bits.push("On/off switch — press Space or ←→ to toggle.");
      } else if (def.type === "select") {
        bits.push("Press Space or ←→ to cycle options.");
      } else if (bits.length === 0) {
        const candidate = evaluation.defaults[def.key] ?? evaluation.vars[def.key];
        if (typeof candidate === "string" && candidate.trim().length > 0) {
          const shown = candidate.length > 56 ? `${candidate.slice(0, 55)}…` : candidate;
          bits.push(`Default “${shown}” — type to override it for this project.`);
        } else if (def.required) {
          bits.push("Required — type a value to continue.");
        } else if (def.type === "text") {
          bits.push("Optional free-text variable — type a value to include it.");
        } else {
          bits.push(`Optional variable {{${def.key}}} — leave empty for none.`);
        }
      } else if (def.required) {
        bits.push("Required.");
      }
      return bits.join(" ");
    }
    case "launch": {
      if (availableAgent) {
        return `After creating, open ${availableAgent.name} in the new project. The agent reads AGENTS.md for the architecture brief.`;
      }
      if (agentPreference !== "auto") {
        return `Configured agent "${agentPreference}" isn't installed. Install it, or set agent to auto with: memar config set agent auto`;
      }
      return "No coding agent detected on PATH. You can still create the project, then install an agent later (memar agents).";
    }
    case "create": {
      const plan = evaluation.plan;
      if (!plan) return "Fix the highlighted fields first.";
      const target = collapseHome(evaluation.target.targetDir || plan.targetDir);
      return `Write ${plan.files.length} files (including AGENTS.md and .memar/manifest.json) into ${target}.`;
    }
  }
}

/* ------------------------------------ agents ------------------------------------ */

export function chooseAgent(config: MemarConfig, agents: DetectedAgent[]): DetectedAgent | undefined {
  return selectAgent(config.agent, agents);
}

export interface Step3Action {
  id: "agent" | "editor" | "commands" | "install-tool" | "pin-default" | "folder" | "new" | "quit";
  label: string;
}

export interface Step3ActionOptions {
  setupCommandCount?: number;
  missingTool?: { id: string; name: string };
  editorName?: string;
  isDefaultBlueprint?: boolean;
  suggestDefault?: boolean;
}

export function step3Actions(
  agent: DetectedAgent | undefined,
  agentSessionDone: boolean,
  options: Step3ActionOptions = {},
): Step3Action[] {
  const actions: Step3Action[] = [];
  if (options.missingTool) {
    actions.push({ id: "install-tool", label: `Install ${options.missingTool.name}` });
  }
  if (options.setupCommandCount && options.setupCommandCount > 0) {
    actions.push({
      id: "commands",
      label: `Run setup (${options.setupCommandCount} cmd${options.setupCommandCount === 1 ? "" : "s"})`,
    });
  }
  if (agent) {
    actions.push({ id: "agent", label: agentSessionDone ? `Open ${agent.name} again` : `Open ${agent.name}` });
  }
  if (options.editorName) {
    actions.push({ id: "editor", label: `Open in ${options.editorName}` });
  }
  if (options.suggestDefault !== undefined || options.isDefaultBlueprint !== undefined) {
    actions.push({
      id: "pin-default",
      label: options.isDefaultBlueprint ? "Clear default blueprint" : "Set as default blueprint",
    });
  }
  actions.push({ id: "folder", label: "Open folder" });
  actions.push({ id: "new", label: "New project" });
  actions.push({ id: "quit", label: "Quit" });
  return actions;
}

export function defaultStep3Focus(actions: Step3Action[], launchRequested: boolean, hasAgent: boolean): number {
  if (hasAgent && launchRequested) {
    const index = actions.findIndex((action) => action.id === "agent");
    if (index >= 0) return index;
  }
  if (hasAgent) {
    const index = actions.findIndex((action) => action.id === "folder");
    if (index >= 0) return index;
  }
  return 0;
}
