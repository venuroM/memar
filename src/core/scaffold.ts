import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";
import { evaluateCondition, renderContent, renderString, type RenderContext } from "./render.ts";
import { resolveVariables, type VarInput } from "./variables.ts";
import type { Blueprint } from "./template.ts";
import { asciiTree, buildTree, type TreeNode } from "./tree.ts";
import { VERSION } from "../version.ts";

export type PlanFileKind = "source" | "agents" | "manifest";

export interface PlanFile {
  /** POSIX-style path relative to the project root. */
  path: string;
  content: string;
  summary?: string;
  mode?: number;
  bytes: number;
  kind: PlanFileKind;
}

export interface PlanDirectory {
  path: string;
  summary?: string;
}

export interface PlanAfterStep {
  command: string;
  label?: string;
  auto?: boolean;
}

export interface ScaffoldPlan {
  blueprintId: string;
  blueprintName: string;
  language: string;
  category: string;
  description: string;
  targetDir: string;
  name: string;
  vars: Record<string, string | boolean>;
  directories: PlanDirectory[];
  files: PlanFile[];
  after: string[];
  afterSteps?: PlanAfterStep[];
  guide?: string;
  totalBytes: number;
  createdAt: string;
}

export interface ApplyResult {
  targetDir: string;
  created: string[];
  skipped: string[];
  directories: string[];
  bytes: number;
  durationMs: number;
}

export interface CreateResult {
  plan: ScaffoldPlan;
  result: ApplyResult;
}

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

/**
 * Validate and normalize a rendered, relative project path.
 * Rejects absolute paths, drive letters, `..`, and characters that break Windows.
 */
export function normalizeRelativePath(raw: string, source: string): string {
  const replaced = raw.replace(/\\/g, "/").trim();
  const invalid = (why: string): never => {
    throw new MemarError("RENDER_ERROR", `Invalid path "${raw}" from ${source}: ${why}.`, {
      hint: "Paths in blueprints must stay inside the project and use portable characters.",
    });
  };
  if (!replaced) return invalid("path is empty");
  if (replaced.startsWith("/") || /^[A-Za-z]:/.test(replaced)) return invalid("absolute paths are not allowed");
  const parts = replaced.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0) return invalid("path is empty");
  for (const part of parts) {
    if (part === "..") return invalid('".." is not allowed');
    if (/[\u0000-\u001f\u007f<>:"|?*]/.test(part)) return invalid(`"${part}" contains characters that are not portable`);
    if (/[. ]$/.test(part)) return invalid(`"${part}" cannot end with a dot or space`);
    if (WINDOWS_RESERVED.test(part)) return invalid(`"${part}" is a reserved name on Windows`);
  }
  return parts.join("/");
}

function renderPathTemplate(source: string, ctx: RenderContext, label: string): string {
  let rendered: string;
  try {
    rendered = renderString(source, ctx);
  } catch (error) {
    if (error instanceof MemarError) {
      throw new MemarError(error.code, `${label}: ${error.message}`, { hint: error.hint, cause: error });
    }
    throw error;
  }
  return normalizeRelativePath(rendered, label);
}

function dedent(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  let minIndent = Infinity;
  for (const line of lines) {
    if (line.trim() === "") continue;
    const indent = line.length - line.trimStart().length;
    if (indent < minIndent) minIndent = indent;
  }
  if (!Number.isFinite(minIndent)) return "";
  return lines.map((line) => (line.trim() === "" ? "" : line.slice(minIndent))).join("\n");
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export interface AgentsGuideInput {
  blueprint: Blueprint;
  name: string;
  description: string;
  vars: Record<string, string | boolean>;
  files: PlanFile[];
  directories: PlanDirectory[];
  tree: TreeNode[];
  guide?: string;
  after: string[];
}

/** Build the AGENTS.md that gives any coding agent the project's architecture brief. */
export function generateAgentsGuide(input: AgentsGuideInput): string {
  const { blueprint, name, description, vars, files, directories, tree, after } = input;
  const runtime = blueprint.runtime ? ` · ${blueprint.runtime}` : "";
  const lines: string[] = [];
  lines.push(`# ${name} — Agent Guide`);
  lines.push("");
  lines.push(description.trim());
  lines.push("");
  lines.push(
    `> Scaffolded by Memar from the \`${blueprint.id}\` blueprint (${blueprint.language}${runtime}). Resolved variables are recorded in \`.memar/manifest.json\`.`,
  );
  lines.push("");
  lines.push("## Architecture");
  lines.push("");
  lines.push("```text");
  lines.push(asciiTree(tree));
  lines.push("```");
  lines.push("");

  const guide = input.guide?.trim() ?? "";
  if (guide) {
    lines.push("## Conventions");
    lines.push("");
    lines.push(guide);
    lines.push("");
  }

  const keyFiles = files.filter((file) => file.summary && file.kind === "source");
  if (keyFiles.length > 0) {
    lines.push("## Key files");
    lines.push("");
    for (const file of keyFiles) {
      lines.push(`- \`${file.path}\` — ${file.summary}`);
    }
    lines.push("");
  }

  if (after.length > 0) {
    lines.push("## Commands");
    lines.push("");
    for (const command of after) {
      lines.push(`- \`${command}\``);
    }
    lines.push("");
  }

  const varKeys = Object.keys(vars);
  if (varKeys.length > 0) {
    lines.push("## Project variables");
    lines.push("");
    lines.push("| Variable | Value |");
    lines.push("| --- | --- |");
    for (const key of varKeys) {
      lines.push(`| \`${key}\` | ${escapeTableCell(String(vars[key])) || "—"} |`);
    }
    lines.push("");
  }

  lines.push("## Working agreements");
  lines.push("");
  lines.push("- Keep the architecture above intact: put new code in the layer that owns it, and update this guide when the layout changes.");
  lines.push("- Prefer the project's existing conventions and runtime/stdlib features before adding dependencies.");
  lines.push("- Run the relevant checks (tests, typecheck, lint, build) before calling work done.");
  lines.push("- Never commit secrets or generated build output.");
  lines.push("");
  return lines.join("\n");
}

function buildManifest(plan: Omit<ScaffoldPlan, "totalBytes"> & { totalBytes?: number }): string {
  const manifest = {
    schema: 1,
    generator: `memar ${VERSION}`,
    blueprint: {
      id: plan.blueprintId,
      name: plan.blueprintName,
      language: plan.language,
      category: plan.category,
    },
    project: {
      name: plan.name,
      createdAt: plan.createdAt,
    },
    vars: plan.vars,
    directories: plan.directories.map((dir) => dir.path),
    files: plan.files.map((file) => file.path),
    after: plan.after,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export interface PlanScaffoldOptions {
  blueprint: Blueprint;
  /** Absolute or relative target directory. */
  targetDir: string;
  /** Project name used for naming variables. Defaults to the target folder name. */
  name?: string;
  author?: string;
  overrides?: Record<string, VarInput>;
  now?: Date;
  /** Include AGENTS.md and .memar/manifest.json (default true). */
  includeMeta?: boolean;
}

/** Render every path and file in memory without touching the filesystem. */
export function planScaffold(options: PlanScaffoldOptions): ScaffoldPlan {
  const { blueprint } = options;
  const now = options.now ?? new Date();
  const targetDir = resolve(options.targetDir);
  const name = options.name ?? basename(targetDir);

  const { context, vars } = resolveVariables(blueprint, {
    name,
    author: options.author,
    overrides: options.overrides,
    now,
  });

  const renderMeta = (label: string, text: string): string => {
    try {
      return renderString(text, context);
    } catch (error) {
      if (error instanceof MemarError) {
        throw new MemarError(error.code, `${label}: ${error.message}`, { hint: error.hint, cause: error });
      }
      throw error;
    }
  };
  const renderSummary = (summary: string | undefined, label: string): string | undefined => {
    if (!summary) return undefined;
    return renderMeta(label, summary);
  };

  const description = renderMeta("blueprint.description", blueprint.description);
  const guide = blueprint.guide ? renderMeta("blueprint.guide", dedent(blueprint.guide)) : undefined;

  const after: string[] = [];
  const afterSteps: PlanAfterStep[] = [];
  if (blueprint.afterSteps && blueprint.afterSteps.length > 0) {
    blueprint.afterSteps.forEach((step, index) => {
      if (step.when) {
        let included: boolean;
        try {
          included = evaluateCondition(step.when, context);
        } catch (error) {
          throw new MemarError("RENDER_ERROR", `after[${index}]: ${errorMessage(error)}`, { cause: error });
        }
        if (!included) return;
      }
      const command = renderMeta(`after[${index}]`, step.run);
      const renderedStep: PlanAfterStep = { command };
      if (step.label) renderedStep.label = renderMeta(`after[${index}].label`, step.label);
      if (step.auto !== undefined) renderedStep.auto = step.auto;
      after.push(command);
      afterSteps.push(renderedStep);
    });
  } else {
    blueprint.after.forEach((command, index) => {
      const rendered = renderMeta(`after[${index}]`, command);
      after.push(rendered);
      afterSteps.push({ command: rendered });
    });
  }

  const directoryMap = new Map<string, PlanDirectory>();
  const addDirectory = (path: string, summary?: string) => {
    if (!directoryMap.has(path)) {
      const entry: PlanDirectory = { path };
      if (summary) entry.summary = summary;
      directoryMap.set(path, entry);
    }
  };

  blueprint.directories.forEach((dir, index) => {
    if (dir.when && !evaluateCondition(dir.when, context)) return;
    const rendered = renderPathTemplate(dir.path, context, `directories[${index}].path`);
    addDirectory(rendered, renderSummary(dir.summary, `directories[${index}].summary`));
  });

  const files: PlanFile[] = [];
  const seenPaths = new Map<string, string>();

  blueprint.files.forEach((file, index) => {
    const label = `files[${index}] ("${file.path}")`;
    if (file.when) {
      let included: boolean;
      try {
        included = evaluateCondition(file.when, context);
      } catch (error) {
        throw new MemarError("RENDER_ERROR", `${label}: ${errorMessage(error)}`, { cause: error });
      }
      if (!included) return;
    }
    const path = renderPathTemplate(file.path, context, `${label} path`);
    const key = path.toLowerCase();
    const previous = seenPaths.get(key);
    if (previous) {
      throw new MemarError("CONFLICT", `Files "${previous}" and "${path}" resolve to the same path.`, {
        hint: "Rename one of the files or use a `when` condition so only one is generated.",
      });
    }
    seenPaths.set(key, path);

    let content: string;
    try {
      content = renderContent(file.content, context);
    } catch (error) {
      if (error instanceof MemarError) {
        throw new MemarError(error.code, `${label}: ${error.message}`, { hint: error.hint, cause: error });
      }
      throw error;
    }

    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (parent) {
      const segments = parent.split("/");
      for (let i = 1; i <= segments.length; i++) {
        addDirectory(segments.slice(0, i).join("/"));
      }
    }

    const planFile: PlanFile = {
      path,
      content,
      bytes: Buffer.byteLength(content, "utf8"),
      kind: "source",
    };
    if (file.summary) planFile.summary = renderSummary(file.summary, `${label} summary`);
    if (file.mode) planFile.mode = parseInt(file.mode, 8);
    files.push(planFile);
  });

  const directories = [...directoryMap.values()].sort((a, b) => a.path.localeCompare(b.path));
  const includeMeta = options.includeMeta !== false;

  if (includeMeta) {
    const hasAgents = files.some((file) => file.path.toLowerCase() === "agents.md");
    if (!hasAgents) {
      const tree = buildTree(files, directories.map((dir) => dir.path));
      const guideContent = generateAgentsGuide({
        blueprint,
        name,
        description,
        vars,
        files,
        directories,
        tree,
        guide,
        after,
      });
      files.push({
        path: "AGENTS.md",
        content: guideContent,
        summary: "Project architecture guide for AI coding agents (generated by Memar)",
        bytes: Buffer.byteLength(guideContent, "utf8"),
        kind: "agents",
      });
    }
  }

  const acyclicMeta = files.some((file) => file.path.toLowerCase() === ".memar/manifest.json");
  if (includeMeta && !acyclicMeta) {
    const manifestText = buildManifest({
      blueprintId: blueprint.id,
      blueprintName: blueprint.name,
      language: blueprint.language,
      category: blueprint.category,
      description,
      targetDir,
      name,
      vars,
      directories,
      files: files.map((file) => ({ ...file })),
      after,
      guide,
      createdAt: now.toISOString(),
    });
    files.push({
      path: ".memar/manifest.json",
      content: manifestText,
      summary: "Memar manifest — blueprint, resolved variables and file map",
      bytes: Buffer.byteLength(manifestText, "utf8"),
      kind: "manifest",
    });
  }

  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);

  const plan: ScaffoldPlan = {
    blueprintId: blueprint.id,
    blueprintName: blueprint.name,
    language: blueprint.language,
    category: blueprint.category,
    description,
    targetDir,
    name,
    vars,
    directories,
    files,
    after,
    totalBytes,
    createdAt: now.toISOString(),
  };
  if (guide !== undefined) plan.guide = guide;
  if (blueprint.afterSteps && blueprint.afterSteps.length > 0) plan.afterSteps = afterSteps;
  return plan;
}

export interface ApplyPlanOptions {
  /** Allow writing into a non-empty folder; existing files are skipped, never overwritten. */
  into?: boolean;
  /** Overwrite conflicting files (implies `into`). */
  force?: boolean;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isNonEmptyDirectory(path: string): boolean {
  try {
    return readdirSync(path).length > 0;
  } catch {
    return false;
  }
}

/** Write a plan to disk. Never deletes files; existing files are skipped or overwritten by policy. */
export function applyPlan(plan: ScaffoldPlan, options: ApplyPlanOptions = {}): ApplyResult {
  const started = performance.now();
  const targetDir = resolve(plan.targetDir);
  const into = Boolean(options.into || options.force);
  const force = Boolean(options.force);

  let targetExists = false;
  try {
    const stats = statSync(targetDir);
    targetExists = true;
    if (!stats.isDirectory()) {
      throw new MemarError("TARGET_NOT_DIRECTORY", `Target exists and is not a folder: ${targetDir}`, {
        hint: "Choose another project name or location.",
      });
    }
  } catch (error) {
    if (error instanceof MemarError) throw error;
    targetExists = false;
  }

  if (targetExists && !into && isNonEmptyDirectory(targetDir)) {
    throw new MemarError("TARGET_NOT_EMPTY", `Folder already exists and is not empty: ${targetDir}`, {
      hint: "Pick another name, or add this architecture to the existing folder (CLI: --into to skip existing files, --force to overwrite conflicts).",
    });
  }

  try {
    mkdirSync(targetDir, { recursive: true });
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not create ${targetDir}: ${errorMessage(error)}`, { cause: error });
  }

  const realTargetDir = realpathSync(targetDir);
  const assertContained = (dest: string, displayPath: string): void => {
    const rel = relative(targetDir, dest);
    if (!rel || isAbsolute(rel) || rel.startsWith("..") || rel.includes(`..${sep}`)) {
      throw new MemarError("RENDER_ERROR", `Refusing to write outside the project folder: ${displayPath}`);
    }
    // Walk existing ancestors to ensure no symlink escapes targetDir.
    let probe = dest;
    while (probe && probe !== targetDir) {
      if (existsSync(probe)) {
        const st = lstatSync(probe);
        if (st.isSymbolicLink()) {
          const realProbe = realpathSync(probe);
          const realRel = relative(realTargetDir, realProbe);
          if (isAbsolute(realRel) || realRel.startsWith("..") || realRel.includes(`..${sep}`)) {
            throw new MemarError("RENDER_ERROR", `Refusing to follow symlink outside the project folder: ${displayPath}`);
          }
        }
        break;
      }
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  };

  for (const dir of plan.directories) {
    const dest = resolve(targetDir, ...dir.path.split("/"));
    assertContained(dest, dir.path);
    try {
      mkdirSync(dest, { recursive: true });
    } catch (error) {
      throw new MemarError("IO_ERROR", `Could not create folder ${dest}: ${errorMessage(error)}`, { cause: error });
    }
  }

  const created: string[] = [];
  const skipped: string[] = [];
  let bytes = 0;

  for (const file of plan.files) {
    const dest = resolve(targetDir, ...file.path.split("/"));
    assertContained(dest, file.path);

    if (existsSync(dest)) {
      if (isDirectory(dest)) {
        throw new MemarError("CONFLICT", `Cannot write file "${file.path}": a folder with that name exists.`, {
          hint: "Remove or rename the conflicting folder, or choose another project location.",
        });
      }
      if (!force) {
        if (into) {
          skipped.push(file.path);
          continue;
        }
        throw new MemarError("CONFLICT", `File already exists: ${file.path}`, {
          hint: "Use --force to overwrite conflicting files or --into to skip them.",
        });
      }
    }

    try {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, file.content, "utf8");
      if (file.mode !== undefined && process.platform !== "win32") {
        chmodSync(dest, file.mode);
      }
    } catch (error) {
      throw new MemarError("IO_ERROR", `Could not write ${file.path}: ${errorMessage(error)}`, { cause: error });
    }
    created.push(file.path);
    bytes += file.bytes;
  }

  return {
    targetDir,
    created,
    skipped,
    directories: plan.directories.map((dir) => dir.path),
    bytes,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
  };
}

export interface CreateProjectOptions extends PlanScaffoldOptions {
  into?: boolean;
  force?: boolean;
}

/** Plan and write a project in one call. */
export function createProject(options: CreateProjectOptions): CreateResult {
  const plan = planScaffold(options);
  const result = applyPlan(plan, { into: options.into, force: options.force });
  return { plan, result };
}

/** True when `dir` is a filesystem root (drive root or "/"), which we never scaffold "into". */
export function isFilesystemRoot(dir: string): boolean {
  const resolved = resolve(dir);
  return dirname(resolved) === resolved;
}
