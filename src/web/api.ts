import type { AfterStepDef } from "../core/template.ts";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { validateOverrideKeys } from "../cli/overrides.ts";
import {
  KNOWN_AGENTS,
  detectAgents,
  launchAgentInTerminal,
  openInFileExplorer,
  requireAgent,
  selectAgent,
} from "../core/agents.ts";
import {
  binDir,
  collapseHome,
  configPath,
  defaultProjectsDirectory,
  expandHome,
  installedBinaryPath,
  loadConfig,
  memarHome,
  setConfigValue,
  templatesDir,
} from "../core/config.ts";
import { DOCS, findDoc } from "../core/docs.ts";
import {
  KNOWN_EDITORS,
  detectEditors,
  openInEditor,
  requireEditor,
  selectEditor,
} from "../core/editors.ts";
import { HTTP_STATUS_BY_CODE, MemarError, errorMessage } from "../core/errors.ts";
import { addPathEntry, installBinary, isCompiledBinary, pathStatus, uninstallBinary } from "../core/install.ts";
import {
  clearGeneratorCache,
  getGeneratorCacheStats,
  listOfficialGenerators,
  pruneGeneratorCache,
  snapshotDirectoryToBlueprint,
  syncAllReadyGenerators,
  syncOfficialGenerator,
} from "../core/live-scaffold.ts";
import { validateProjectName } from "../core/naming.ts";
import {
  findBlueprint,
  installBlueprintPlugin,
  loadRegistry,
  removeCustomBlueprint,
  saveCustomBlueprint,
  validateBlueprintSource,
} from "../core/registry.ts";
import { classifyCommand, runCommands, shouldRunSetup } from "../core/runner.ts";
import {
  dismissDefaultSuggestion,
  getDefaultBlueprintInfo,
  loadState,
  recordProjectCreated,
  setDefaultBlueprint,
} from "../core/state.ts";
import {
  checkBlueprintToolchains,
  detectAllToolchains,
  installToolchain,
} from "../core/toolchain.ts";
import {
  applyPlan,
  isFilesystemRoot,
  normalizeRelativePath,
  planScaffold,
  type PlanAfterStep,
  type PlanFile,
  type ScaffoldPlan,
} from "../core/scaffold.ts";
import { summarizeBlueprint, type LoadedBlueprint, type TemplateSummary } from "../core/template.ts";
import { buildTree, type TreeNode } from "../core/tree.ts";
import { buildBaseContext, type VarInput } from "../core/variables.ts";
import { serializeBlueprintDraft, type BlueprintDraft } from "../core/yaml-builder.ts";
import { VERSION } from "../version.ts";

const JSON_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof MemarError) {
    const status = HTTP_STATUS_BY_CODE[error.code] ?? 500;
    return jsonResponse(
      {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.hint ? { hint: error.hint } : {}),
          ...(error.field ? { field: error.field } : {}),
        },
      },
      status,
    );
  }
  const message = errorMessage(error);
  return jsonResponse(
    {
      ok: false,
      error: {
        code: "INTERNAL",
        message: `Unexpected server error: ${message}`,
      },
    },
    500,
  );
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  let text: string;
  try {
    text = await req.text();
  } catch (error) {
    throw new MemarError("BAD_REQUEST", `Could not read the request body: ${errorMessage(error)}`, { cause: error });
  }
  if (text.length > 8_000_000) {
    throw new MemarError("BAD_REQUEST", "Request body is too large (limit 8 MB).");
  }
  if (text.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new MemarError("BAD_REQUEST", "Request body must be valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new MemarError("BAD_REQUEST", "Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, key: string, label: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new MemarError("BAD_REQUEST", `${label} is required.`, { field: key });
  }
  return value;
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === "string" ? value : undefined;
}

function readOverrides(value: unknown, blueprint: LoadedBlueprint): Record<string, VarInput> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new MemarError("BAD_REQUEST", '"overrides" must be an object of variable values.');
  }
  const result: Record<string, VarInput> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "string" || typeof raw === "boolean" || typeof raw === "number") {
      result[key] = raw;
    } else {
      throw new MemarError("BAD_REQUEST", `Override "${key}" must be a string or boolean.`, { field: key });
    }
  }
  validateOverrideKeys(blueprint, result);
  return result;
}

interface BlueprintDetail extends TemplateSummary {
  version: number;
  raw: string;
  filePath: string | null;
  author: string | null;
  guide: string | null;
  afterSteps: Array<{ run: string; label?: string; when?: string; auto?: boolean }>;
  directories: Array<{ path: string; when?: string; summary?: string }>;
  fileDefs: Array<{ path: string; content: string; summary?: string; when?: string; mode?: string; bytes: number }>;
}

function blueprintDetail(blueprint: LoadedBlueprint): BlueprintDetail {
  const summary = summarizeBlueprint(blueprint);
  return {
    ...summary,
    version: blueprint.version,
    raw: blueprint.raw,
    filePath: blueprint.filePath ?? null,
    author: blueprint.author ?? null,
    guide: blueprint.guide ?? null,
    afterSteps: (blueprint.afterSteps?.length ? blueprint.afterSteps : blueprint.after.map((run) => ({ run })))
      .map((step: AfterStepDef) => ({ ...step, auto: shouldRunSetup({ command: step.run, auto: step.auto }) })),
    directories: blueprint.directories,
    fileDefs: blueprint.files.map((file) => ({
      path: file.path,
      content: file.content,
      ...(file.summary ? { summary: file.summary } : {}),
      ...(file.when ? { when: file.when } : {}),
      ...(file.mode ? { mode: file.mode } : {}),
      bytes: Buffer.byteLength(file.content, "utf8"),
    })),
  };
}

type PlanMeta = Omit<ScaffoldPlan, "files"> & { files: Array<Omit<PlanFile, "content">> };

function planMeta(plan: ScaffoldPlan): PlanMeta {
  return {
    ...plan,
    files: plan.files.map((file) => ({
      path: file.path,
      bytes: file.bytes,
      kind: file.kind,
      ...(file.summary ? { summary: file.summary } : {}),
      ...(file.mode !== undefined ? { mode: file.mode } : {}),
    })),
  };
}

function planTree(plan: ScaffoldPlan): TreeNode[] {
  return buildTree(plan.files, plan.directories.map((dir) => dir.path));
}

function resolveAuthor(body: Record<string, unknown>): string {
  const fromBody = optionalString(body, "author")?.trim();
  return fromBody || loadConfig().author;
}

function resolveBlueprint(id: string): LoadedBlueprint {
  return findBlueprint(id, loadRegistry());
}

/* ------------------------------- read APIs -------------------------------- */

function systemPayload() {
  const config = loadConfig();
  const state = loadState();
  const defaultInfo = getDefaultBlueprintInfo(state, config);
  const detected = detectAgents();
  const selected = selectAgent(config.agent, detected);
  const detectedEditors = detectEditors();
  const selectedEditor = selectEditor(config.editor, detectedEditors);
  const path = pathStatus();
  const toolchains = detectAllToolchains({ includeVersion: false });
  return {
    ok: true,
    version: VERSION,
    compiled: isCompiledBinary(),
    runtime: { bun: Bun.version, platform: process.platform, arch: process.arch },
    home: memarHome(),
    display: {
      home: collapseHome(memarHome()),
      templates: collapseHome(templatesDir()),
      bin: collapseHome(binDir()),
      config: collapseHome(configPath()),
    },
    paths: {
      home: memarHome(),
      templates: templatesDir(),
      bin: binDir(),
      config: configPath(),
      installedBinary: installedBinaryPath(),
      projectsDirectory: defaultProjectsDirectory(config),
    },
    pathStatus: path,
    config,
    state: {
      usage: state.usage,
      recentProjects: state.recentProjects,
      defaultInfo,
    },
    toolchainSummary: {
      installed: toolchains.filter((item) => item.installed).length,
      total: toolchains.length,
    },
    editors: {
      configured: config.editor,
      selected: selectedEditor ? { id: selectedEditor.id, name: selectedEditor.name, command: selectedEditor.command, path: selectedEditor.path } : null,
      detected: detectedEditors,
      known: KNOWN_EDITORS,
    },
    agents: {
      configured: config.agent,
      selected: selected ? { id: selected.id, name: selected.name, command: selected.command, path: selected.path } : null,
      detected: detected.map((agent) => ({
        id: agent.id,
        name: agent.name,
        command: agent.command,
        path: agent.path,
        description: agent.description,
        install: agent.install,
      })),
      known: KNOWN_AGENTS,
    },
  };
}

function templatesPayload() {
  const registry = loadRegistry();
  const templates = registry.blueprints.map((blueprint) => {
    const summary = summarizeBlueprint(blueprint);
    return { ...summary, filePath: blueprint.filePath ?? null, author: blueprint.author ?? null };
  });
  return {
    ok: true,
    templates,
    issues: registry.issues,
    templatesDirectory: registry.templatesDirectory,
    counts: {
      total: templates.length,
      builtin: templates.filter((item) => item.source === "builtin").length,
      custom: templates.filter((item) => item.source === "custom").length,
    },
  };
}

function fsListPayload(rawPath: string | null) {
  const home = homedir();
  const target = rawPath && rawPath.trim() !== "" ? resolve(expandHome(rawPath)) : home;
  if (!existsSync(target)) {
    throw new MemarError("NOT_FOUND", `Folder not found: ${target}`, {
      hint: "Pick another location from the list.",
    });
  }
  let stats;
  try {
    stats = statSync(target);
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not read ${target}: ${errorMessage(error)}`, { cause: error });
  }
  if (!stats.isDirectory()) {
    throw new MemarError("BAD_REQUEST", `Not a folder: ${target}`);
  }

  let entries;
  try {
    entries = readdirSync(target, { withFileTypes: true });
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not list ${target}: ${errorMessage(error)}`, {
      hint: "Check that you have permission to read this folder.",
      cause: error,
    });
  }

  const directories: Array<{ name: string; path: string }> = [];
  let files = 0;
  for (const entry of entries) {
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = statSync(join(target, entry.name)).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (isDir) directories.push({ name: entry.name, path: join(target, entry.name) });
    else files++;
  }
  directories.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));

  const parentPath = dirname(target);
  const parent = parentPath === target ? null : parentPath;
  const roots: string[] = [];
  if (process.platform === "win32") {
    for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZAB") {
      const candidate = `${letter}:\\`;
      try {
        if (existsSync(candidate)) roots.push(candidate);
      } catch {
        // ignore unavailable drives
      }
    }
  } else {
    roots.push("/");
  }

  return {
    ok: true,
    path: target,
    parent,
    home,
    separator: process.platform === "win32" ? "\\" : "/",
    directories,
    files,
    roots,
    display: { path: collapseHome(target), parent: parent ? collapseHome(parent) : null, home: "~" },
  };
}

function targetCheckPayload(parentRaw: string | null, nameRaw: string | null) {
  const name = (nameRaw ?? "").trim();
  const nameProblem = name === "" ? "Project name is required." : validateProjectName(nameRaw ?? "");
  const parent = parentRaw && parentRaw.trim() !== "" ? resolve(expandHome(parentRaw)) : defaultProjectsDirectory();
  let parentExists = false;
  let parentIsDir = false;
  try {
    parentExists = existsSync(parent);
    parentIsDir = parentExists && statSync(parent).isDirectory();
  } catch {
    parentIsDir = false;
  }
  const targetDir = name ? join(parent, name) : null;
  let exists = false;
  let isDirectory = false;
  let nonEmpty = false;
  let itemCount = 0;
  if (targetDir && !nameProblem && parentIsDir) {
    try {
      exists = existsSync(targetDir);
      if (exists) {
        const stats = statSync(targetDir);
        isDirectory = stats.isDirectory();
        if (isDirectory) {
          const entries = readdirSync(targetDir);
          itemCount = entries.length;
          nonEmpty = entries.length > 0;
        }
      }
    } catch {
      // treat unreadable as missing
    }
  }
  return {
    ok: true,
    valid: !nameProblem,
    problem: nameProblem ?? null,
    parent,
    parentExists,
    parentIsDirectory: parentIsDir,
    targetDir,
    exists,
    isDirectory,
    nonEmpty,
    itemCount,
    requiresInto: Boolean(exists && isDirectory && nonEmpty),
    blockedByFile: Boolean(exists && !isDirectory),
  };
}

/* ------------------------------ preview/create ----------------------------- */

function previewPayload(body: Record<string, unknown>) {
  const blueprint = resolveBlueprint(requireString(body, "blueprint", "Blueprint"));
  const rawName = typeof body.name === "string" ? body.name : "";
  const fallback = rawName.trim() === "";
  const name = fallback ? "my-app" : rawName;
  const overrides = readOverrides(body.overrides, blueprint);
  const author = resolveAuthor(body);
  const config = loadConfig();
  const plan = planScaffold({
    blueprint,
    targetDir: join(defaultProjectsDirectory(config), name),
    name,
    author,
    overrides,
  });
  const base = buildBaseContext({ name, author });
  const summary = summarizeBlueprint(blueprint);
  return {
    ok: true,
    blueprint: {
      id: summary.id,
      name: summary.name,
      language: summary.language,
      ...(summary.runtime ? { runtime: summary.runtime } : {}),
      category: summary.category,
      source: summary.source,
    },
    name: plan.name,
    nameFallback: fallback,
    vars: plan.vars,
    builtins: {
      slug: base.slug,
      snake: base.snake,
      pascal: base.pascal,
      camel: base.camel,
      title: base.title,
      author: base.author,
      year: base.year,
      date: base.date,
    },
    plan,
    tree: planTree(plan),
  };
}

function createPayload(body: Record<string, unknown>) {
  const blueprint = resolveBlueprint(requireString(body, "blueprint", "Blueprint"));
  const name = requireString(body, "name", "Project name");
  const nameProblem = validateProjectName(name);
  if (nameProblem) {
    throw new MemarError("INVALID_VAR", nameProblem, { field: "name" });
  }
  const parentRaw = requireString(body, "parentDir", "Project location");
  const parentDir = resolve(expandHome(parentRaw));
  if (!existsSync(parentDir)) {
    throw new MemarError("NOT_FOUND", `Parent folder does not exist: ${parentDir}`, {
      hint: "Choose an existing folder as the project location.",
    });
  }
  let parentStats;
  try {
    parentStats = statSync(parentDir);
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not read ${parentDir}: ${errorMessage(error)}`, { cause: error });
  }
  if (!parentStats.isDirectory()) {
    throw new MemarError("BAD_REQUEST", `Project location is not a folder: ${parentDir}`, {
      hint: "Pick a folder to hold the project.",
    });
  }
  const targetDir = join(parentDir, name);
  if (isFilesystemRoot(targetDir)) {
    throw new MemarError("USAGE", "Refusing to scaffold directly into a drive or filesystem root.");
  }
  const overrides = readOverrides(body.overrides, blueprint);
  const author = resolveAuthor(body);
  const into = body.into === true;
  const force = body.force === true;

  const plan = planScaffold({ blueprint, targetDir, name, author, overrides });
  const result = applyPlan(plan, { into, force });
  const config = loadConfig();
  const usage = recordProjectCreated(
    { blueprintId: blueprint.id, name: plan.name, targetDir: plan.targetDir },
    config,
  );
  const toolchains = checkBlueprintToolchains({
    language: blueprint.language,
    runtime: blueprint.runtime,
    requires: blueprint.requires,
    after: plan.after,
  });
  const rawAfterSteps: PlanAfterStep[] = plan.afterSteps ?? plan.after.map((command) => ({ command }));
  const afterSteps = rawAfterSteps.map((step) => {
    const info = classifyCommand(step.command);
    return {
      command: step.command,
      ...(step.label ? { label: step.label } : {}),
      auto: shouldRunSetup(step),
      longRunning: info.longRunning,
      available: info.available,
      executable: info.executable,
      toolchainId: info.toolchainId,
    };
  });
  const detected = detectAgents();
  const selected = selectAgent(config.agent, detected);

  return {
    ok: true,
    project: {
      name: plan.name,
      targetDir: plan.targetDir,
      parentDir,
      displayPath: collapseHome(plan.targetDir),
      blueprint: {
        id: plan.blueprintId,
        name: plan.blueprintName,
        language: plan.language,
        category: plan.category,
      },
      author,
      vars: plan.vars,
    },
    result,
    plan: planMeta(plan),
    tree: planTree(plan),
    toolchains,
    afterSteps,
    usage: {
      count: usage.count,
      shouldSuggestDefault: usage.shouldSuggestDefault,
    },
    suggestedAgent: selected
      ? { id: selected.id, name: selected.name, command: selected.command, path: selected.path }
      : null,
  };
}

function isExistingDir(dir: string): boolean {
  try {
    return existsSync(dir) && statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/* -------------------------------- API router ------------------------------- */

export async function handleApi(req: Request, url: URL): Promise<Response> {
  const method = req.method.toUpperCase();
  const pathname = url.pathname;

  try {
    let segments: string[];
    try {
      segments = pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    } catch {
      throw new MemarError("BAD_REQUEST", "Malformed URL encoding in request path.");
    }
    // segments[0] === "api"
    /* ---- /api/system ---- */
    if (pathname === "/api/system") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      return jsonResponse(systemPayload());
    }

    /* ---- /api/docs ---- */
    if (pathname === "/api/docs") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      return jsonResponse({
        ok: true,
        docs: DOCS.map(({ slug, title, summary }) => ({ slug, title, summary })),
      });
    }
    if (segments[0] === "api" && segments[1] === "docs" && segments.length === 3) {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      const doc = findDoc(segments[2]!);
      if (!doc) throw new MemarError("NOT_FOUND", `Unknown documentation topic "${segments[2]!}".`);
      return jsonResponse({ ok: true, doc });
    }

    /* ---- /api/templates ---- */
    if (pathname === "/api/templates") {
      if (method === "GET") return jsonResponse(templatesPayload());
      if (method === "POST") {
        const body = await readJsonBody(req);
        const source = requireString(body, "source", "Blueprint source");
        const format = body.format === "yaml" || body.format === "json" ? body.format : undefined;
        const saved = saveCustomBlueprint(source, {
          overwrite: body.overwrite === true,
          ...(format ? { format } : {}),
        });
        return jsonResponse({
          ok: true,
          created: saved.created,
          updated: !saved.created,
          filePath: saved.filePath,
          blueprint: blueprintDetail(saved.blueprint),
        });
      }
      return methodNotAllowed(method, pathname);
    }

    if (pathname === "/api/templates/install") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const source = requireString(body, "source", "Plugin path or URL");
      const saved = await installBlueprintPlugin(source, { overwrite: body.overwrite === true });
      return jsonResponse({
        ok: true,
        created: saved.created,
        updated: !saved.created,
        filePath: saved.filePath,
        blueprint: blueprintDetail(saved.blueprint),
      });
    }

    if (pathname === "/api/templates/snapshot") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const dir = resolve(expandHome(requireString(body, "dir", "Source folder")));
      const snap = snapshotDirectoryToBlueprint(dir, {
        id: optionalString(body, "id"),
        name: optionalString(body, "name"),
        language: optionalString(body, "language"),
        category: optionalString(body, "category"),
        description: optionalString(body, "description"),
        save: body.save === true,
        overwrite: body.overwrite === true,
      });
      const validated = validateBlueprintSource(snap.yaml, {
        name: "sample-project",
        author: resolveAuthor(body),
        filePath: null,
        now: new Date(),
      });
      return jsonResponse({
        ok: true,
        ...snap,
        blueprint: blueprintDetail(validated.blueprint),
      });
    }

    if (pathname === "/api/templates/serialize") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const draft = body.draft as BlueprintDraft | undefined;
      if (
        !draft ||
        typeof draft !== "object" ||
        typeof draft.name !== "string" ||
        !Array.isArray(draft.vars) ||
        !Array.isArray(draft.directories) ||
        !Array.isArray(draft.files) ||
        !Array.isArray(draft.after)
      ) {
        throw new MemarError("BAD_REQUEST", "Provide a valid blueprint draft object (name, vars, directories, files, after).");
      }
      const yaml = serializeBlueprintDraft(draft);
      if (body.validate === false) {
        return jsonResponse({ ok: true, source: yaml });
      }
      const name = optionalString(body, "name")?.trim() || "sample-project";
      const author = resolveAuthor(body);
      const validated = validateBlueprintSource(yaml, { name, author, filePath: null, now: new Date() });
      return jsonResponse({
        ok: true,
        valid: true,
        source: yaml,
        blueprint: blueprintDetail(validated.blueprint),
        summary: validated.summary,
        plan: validated.plan,
        tree: planTree(validated.plan),
        testedAs: name,
      });
    }

    if (pathname === "/api/templates/validate") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const source = requireString(body, "source", "Blueprint source");
      const name = optionalString(body, "name")?.trim() || "sample-project";
      const author = resolveAuthor(body);
      const validated = validateBlueprintSource(source, { name, author, filePath: null, now: new Date() });
      return jsonResponse({
        ok: true,
        valid: true,
        blueprint: blueprintDetail(validated.blueprint),
        summary: validated.summary,
        plan: validated.plan,
        tree: planTree(validated.plan),
        testedAs: name,
      });
    }

    if (segments[0] === "api" && segments[1] === "templates" && segments.length === 3) {
      const id = segments[2]!;
      if (method === "GET") {
        const blueprint = resolveBlueprint(id);
        return jsonResponse({ ok: true, blueprint: blueprintDetail(blueprint) });
      }
      if (method === "DELETE") {
        const filePath = removeCustomBlueprint(id);
        return jsonResponse({ ok: true, removed: id, filePath });
      }
      return methodNotAllowed(method, pathname);
    }

    /* ---- /api/preview ---- */
    if (pathname === "/api/preview") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      return jsonResponse(previewPayload(await readJsonBody(req)));
    }

    /* ---- /api/create ---- */
    if (pathname === "/api/create") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      return jsonResponse(createPayload(await readJsonBody(req)));
    }

    /* ---- /api/target ---- */
    if (pathname === "/api/target") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      return jsonResponse(targetCheckPayload(url.searchParams.get("parent"), url.searchParams.get("name")));
    }

    /* ---- /api/fs ---- */
    if (pathname === "/api/fs") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      return jsonResponse(fsListPayload(url.searchParams.get("path")));
    }
    if (pathname === "/api/fs/mkdir") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const parent = resolve(expandHome(requireString(body, "parent", "Parent folder")));
      const rawName = requireString(body, "name", "Folder name");
      if (!isExistingDir(parent)) {
        throw new MemarError("NOT_FOUND", `Parent folder does not exist: ${parent}`);
      }
      let safeName: string;
      try {
        safeName = normalizeRelativePath(rawName, "folder name");
      } catch (error) {
        throw new MemarError("BAD_REQUEST", errorMessage(error).replace(/\s*\(.*$/, "").replace(/^Invalid path .*? from folder name: /, "Invalid folder name: "), {
          hint: "Use a short name without slashes or reserved characters.",
          cause: error,
        });
      }
      if (safeName.includes("/")) {
        throw new MemarError("BAD_REQUEST", "Folder name cannot contain slashes.");
      }
      const dir = join(parent, safeName);
      if (existsSync(dir)) {
        throw new MemarError("CONFLICT", `A file or folder named "${safeName}" already exists here.`);
      }
      try {
        mkdirSync(dir);
      } catch (error) {
        throw new MemarError("IO_ERROR", `Could not create folder "${safeName}": ${errorMessage(error)}`, { cause: error });
      }
      return jsonResponse({ ok: true, path: dir, name: safeName });
    }

    /* ---- /api/agents/launch ---- */
    if (pathname === "/api/agents/launch") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const dir = resolve(expandHome(requireString(body, "dir", "Project folder")));
      if (!isExistingDir(dir)) {
        throw new MemarError("NOT_FOUND", `Project folder not found: ${dir}`);
      }
      const config = loadConfig();
      const requested = optionalString(body, "agent")?.trim();
      let preference = config.agent;
      let explicit = config.agent !== "auto";
      if (requested && requested !== "auto") {
        const known = KNOWN_AGENTS.some((a) => a.id === requested || a.command === requested || (a.aliases?.includes(requested) ?? false));
        if (!known && requested !== config.agent) {
          throw new MemarError("BAD_REQUEST", `Unknown coding agent "${requested}".`);
        }
        preference = requested;
        explicit = true;
      }
      const agent = requireAgent(preference, { explicit });
      launchAgentInTerminal(dir, agent);
      return jsonResponse({
        ok: true,
        dir,
        agent: { id: agent.id, name: agent.name, command: agent.command, path: agent.path },
      });
    }

    /* ---- /api/open-folder ---- */
    if (pathname === "/api/open-folder") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const dir = resolve(expandHome(requireString(body, "dir", "Folder")));
      if (!isExistingDir(dir)) {
        throw new MemarError("NOT_FOUND", `Folder not found: ${dir}`);
      }
      openInFileExplorer(dir);
      return jsonResponse({ ok: true, dir });
    }

    /* ---- /api/config ---- */
    if (pathname === "/api/config") {
      if (method === "GET") {
        const config = loadConfig();
        return jsonResponse({ ok: true, config, path: configPath(), projectsDirectory: defaultProjectsDirectory(config) });
      }
      if (method === "POST") {
        const body = await readJsonBody(req);
        const updated: string[] = [];
        if (typeof body.key === "string") {
          const value = body.value;
          if (value === undefined || value === null) {
            throw new MemarError("BAD_REQUEST", "A config value is required.");
          }
          setConfigValue(body.key, String(value));
          updated.push(body.key);
        } else if (body.values && typeof body.values === "object" && !Array.isArray(body.values)) {
          for (const [key, value] of Object.entries(body.values as Record<string, unknown>)) {
            if (value === undefined || value === null) continue;
            setConfigValue(key, String(value));
            updated.push(key);
          }
        } else {
          throw new MemarError("BAD_REQUEST", 'Pass { "key": "...", "value": ... } or { "values": { ... } }.');
        }
        const config = loadConfig();
        return jsonResponse({ ok: true, config, updated, path: configPath() });
      }
      return methodNotAllowed(method, pathname);
    }

    /* ---- /api/editors ---- */
    if (pathname === "/api/editors") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      const config = loadConfig();
      const detected = detectEditors();
      const selected = selectEditor(config.editor, detected);
      return jsonResponse({
        ok: true,
        configured: config.editor,
        selected: selected ?? null,
        detected,
        known: KNOWN_EDITORS,
      });
    }
    if (pathname === "/api/editors/open") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const dir = resolve(expandHome(requireString(body, "dir", "Project folder")));
      if (!isExistingDir(dir)) {
        throw new MemarError("NOT_FOUND", `Project folder not found: ${dir}`);
      }
      const config = loadConfig();
      const requested = optionalString(body, "editor")?.trim();
      if (requested && requested !== "auto") {
        const known = KNOWN_EDITORS.some((e) => e.id === requested || e.commands.includes(requested));
        if (!known && requested !== config.editor) {
          throw new MemarError("BAD_REQUEST", `Unknown code editor "${requested}".`);
        }
      }
      const preference = requested && requested !== "auto" ? requested : config.editor;
      const editor = requireEditor(preference, { explicit: preference !== "auto" });
      openInEditor(dir, editor);
      return jsonResponse({ ok: true, dir, editor: { id: editor.id, name: editor.name, command: editor.command } });
    }

    /* ---- /api/generators ---- */
    if (pathname === "/api/generators") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      const generators = listOfficialGenerators();
      return jsonResponse({ ok: true, generators, stats: getGeneratorCacheStats({ statuses: generators }) });
    }
    if (pathname === "/api/generators/sync") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const id = requireString(body, "id", "Generator id");
      const res = await syncOfficialGenerator(id);
      return jsonResponse({ ok: true, entry: res.entry, fileCount: res.fileCount, stats: getGeneratorCacheStats() });
    }
    if (pathname === "/api/generators/sync-all") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const result = await syncAllReadyGenerators({ force: body.force === true });
      return jsonResponse({ ok: true, allPassed: result.failed.length === 0, ...result, stats: getGeneratorCacheStats() });
    }
    if (pathname === "/api/generators/prune") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const result = pruneGeneratorCache();
      return jsonResponse({ ok: true, ...result, stats: getGeneratorCacheStats() });
    }
    if (segments[0] === "api" && segments[1] === "generators" && segments[2] === "cache" && segments.length === 4) {
      if (method !== "DELETE") return methodNotAllowed(method, pathname);
      const removeFile = url.searchParams.get("removeFile") === "true";
      const result = clearGeneratorCache(segments[3]!, { removeFile });
      return jsonResponse({ ok: true, ...result, stats: getGeneratorCacheStats() });
    }

    /* ---- /api/toolchains ---- */
    if (pathname === "/api/toolchains") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      const toolchains = detectAllToolchains();
      return jsonResponse({ ok: true, toolchains });
    }
    if (pathname === "/api/toolchains/check") {
      if (method !== "GET") return methodNotAllowed(method, pathname);
      const id = url.searchParams.get("blueprint")?.trim();
      if (!id) throw new MemarError("BAD_REQUEST", "Missing blueprint query parameter.");
      const blueprint = resolveBlueprint(id);
      const toolchains = checkBlueprintToolchains({
        language: blueprint.language,
        runtime: blueprint.runtime,
        requires: blueprint.requires,
        after: blueprint.after,
      });
      return jsonResponse({
        ok: true,
        blueprint: blueprint.id,
        toolchains,
        missing: toolchains.filter((item) => !item.installed),
      });
    }
    if (pathname === "/api/toolchains/install") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const id = requireString(body, "id", "Toolchain id");
      if (body.confirm !== true) {
        throw new MemarError("BAD_REQUEST", "Explicit confirmation (confirm: true) is required to install a toolchain.");
      }
      const result = await installToolchain(id, { confirmed: true });
      return jsonResponse({ ok: true, installed: result.ok, result });
    }

    /* ---- /api/run-commands ---- */
    if (pathname === "/api/run-commands") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const dir = resolve(expandHome(requireString(body, "dir", "Project folder")));
      if (!isExistingDir(dir)) {
        throw new MemarError("NOT_FOUND", `Project folder not found: ${dir}`);
      }
      const commandsRaw = body.commands;
      if (!Array.isArray(commandsRaw) || commandsRaw.length === 0) {
        throw new MemarError("BAD_REQUEST", "Provide a non-empty list of commands to run.");
      }
      const commands = commandsRaw
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean);
      if (commands.length === 0) {
        throw new MemarError("BAD_REQUEST", "Provide at least one non-empty command.");
      }
      const results = await runCommands(commands, {
        cwd: dir,
        stopOnError: body.stopOnError !== false,
        timeoutMs: 3 * 60 * 1000,
      });
      return jsonResponse({
        ok: true,
        allPassed: results.every((item) => item.ok),
        results,
      });
    }

    /* ---- /api/state/default ---- */
    if (pathname === "/api/state/default") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const action = optionalString(body, "action") ?? "set";
      if (action === "dismiss") {
        const id = requireString(body, "blueprintId", "Blueprint id");
        const state = dismissDefaultSuggestion(id);
        return jsonResponse({ ok: true, defaultInfo: getDefaultBlueprintInfo(state) });
      }
      const blueprintId = optionalString(body, "blueprintId") ?? "";
      const config = setDefaultBlueprint(blueprintId);
      const state = loadState();
      return jsonResponse({ ok: true, config, defaultInfo: getDefaultBlueprintInfo(state, config) });
    }

    /* ---- /api/setup ---- */
    if (pathname === "/api/setup/install") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const body = await readJsonBody(req);
      const result = installBinary({ addPath: body.addPath !== false });
      return jsonResponse({ ok: true, result, status: pathStatus() });
    }
    if (pathname === "/api/setup/path") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const result = addPathEntry(binDir());
      return jsonResponse({ ok: true, result, status: pathStatus() });
    }
    if (pathname === "/api/setup/uninstall") {
      if (method !== "POST") return methodNotAllowed(method, pathname);
      const result = uninstallBinary();
      return jsonResponse({ ok: true, result, status: pathStatus() });
    }

    throw new MemarError("NOT_FOUND", `Unknown API endpoint: ${method} ${pathname}`);
  } catch (error) {
    return errorResponse(error);
  }
}

function methodNotAllowed(method: string, pathname: string): Response {
  return jsonResponse(
    { ok: false, error: { code: "USAGE", message: `${method} is not supported for ${pathname}.` } },
    405,
  );
}
