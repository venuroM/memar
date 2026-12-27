import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { isBuiltinBlueprintId, loadBuiltinBlueprints } from "./builtins.ts";
import { templatesDir } from "./config.ts";
import { MemarError, errorMessage, isMemarError, type ErrorCode } from "./errors.ts";
import { planScaffold, type ScaffoldPlan } from "./scaffold.ts";
import {
  parseBlueprintText,
  summarizeBlueprint,
  type LoadedBlueprint,
  type TemplateSummary,
} from "./template.ts";

export interface BlueprintIssue {
  file: string;
  code: ErrorCode | "CONFLICT";
  message: string;
  hint?: string;
}

export interface Registry {
  blueprints: LoadedBlueprint[];
  issues: BlueprintIssue[];
  templatesDirectory: string;
}

const CUSTOM_EXTENSIONS = new Set([".yaml", ".yml", ".json"]);
const PLUGIN_MANIFEST_NAMES = [
  "blueprint.yaml",
  "blueprint.yml",
  "blueprint.json",
  "memar.yaml",
  "memar.yml",
  "memar.json",
  "template.yaml",
  "template.yml",
  "template.json",
];

/** Locate all custom blueprint files inside `dir`, including plugin subfolders. */
function listCustomBlueprintFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isFile()) {
      if (CUSTOM_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        files.push(fullPath);
      }
      continue;
    }
    if (entry.isDirectory()) {
      const manifest = PLUGIN_MANIFEST_NAMES.find((candidate) => existsSync(join(fullPath, candidate)));
      if (manifest) files.push(join(fullPath, manifest));
    }
  }
  return files;
}

/** Load built-in blueprints plus every valid user blueprint (files & plugin folders). */
export function loadRegistry(options: { templatesDirectory?: string } = {}): Registry {
  const dir = resolve(options.templatesDirectory ?? templatesDir());
  const blueprints: LoadedBlueprint[] = [...loadBuiltinBlueprints()];
  const issues: BlueprintIssue[] = [];
  const builtinIds = new Set(blueprints.map((blueprint) => blueprint.id));
  const customIds = new Map<string, string>();

  let files: string[] = [];
  try {
    files = listCustomBlueprintFiles(dir);
  } catch (error) {
    issues.push({ file: dir, code: "IO_ERROR", message: `Could not read templates folder: ${errorMessage(error)}` });
  }

  for (const filePath of files) {
    try {
      const text = readFileSync(filePath, "utf8");
      const blueprint = parseBlueprintText(text, { source: "custom", filePath });
      if (builtinIds.has(blueprint.id)) {
        issues.push({
          file: filePath,
          code: "CONFLICT",
          message: `Blueprint id "${blueprint.id}" is reserved by a built-in preset.`,
          hint: "Change `id` to a unique value (for example add your name as a suffix).",
        });
        continue;
      }
      const existing = customIds.get(blueprint.id);
      if (existing) {
        issues.push({
          file: filePath,
          code: "CONFLICT",
          message: `Duplicate blueprint id "${blueprint.id}" (already defined in ${existing}).`,
          hint: "Rename the file or change its `id` so every blueprint is unique.",
        });
        continue;
      }
      customIds.set(blueprint.id, filePath);
      blueprints.push(blueprint);
    } catch (error) {
      const issue: BlueprintIssue = {
        file: filePath,
        code: isMemarError(error) ? error.code : "TEMPLATE_PARSE",
        message: errorMessage(error),
      };
      if (isMemarError(error) && error.hint) issue.hint = error.hint;
      issues.push(issue);
    }
  }

  return { blueprints, issues, templatesDirectory: dir };
}

export function summarizeAll(registry: Registry = loadRegistry()): TemplateSummary[] {
  return registry.blueprints.map(summarizeBlueprint);
}

function editDistance(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      const substitution = previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1);
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, substitution);
    }
    previous = current;
  }
  return previous[right.length]!;
}

function closeMatches(needle: string, registry: Registry): string[] {
  const query = needle.trim().toLowerCase();
  const scored: Array<{ id: string; score: number }> = [];
  for (const blueprint of registry.blueprints) {
    const haystacks = [blueprint.id, blueprint.name, blueprint.language, blueprint.category, ...blueprint.tags];
    let score = 0;
    for (const haystack of haystacks) {
      const value = haystack.toLowerCase();
      if (value === query) {
        score = Math.max(score, 100);
        continue;
      }
      if (value.includes(query)) {
        score = Math.max(score, 82 + (query.length / value.length) * 13);
        continue;
      }
      if (value.length >= 3 && query.includes(value)) {
        score = Math.max(score, 56 + (value.length / query.length) * 14);
        continue;
      }
      const longest = Math.max(query.length, value.length);
      const similarity = longest > 0 ? 1 - editDistance(query, value) / longest : 0;
      if (similarity >= 0.45) score = Math.max(score, 35 + similarity * 55);
      const tokens = query.split(/[-_\s]+/).filter((token) => token.length > 1);
      const hits = tokens.filter((token) => value.includes(token)).length;
      if (hits > 0) score = Math.max(score, 18 + hits * 8);
    }
    if (score > 0) scored.push({ id: blueprint.id, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, 5)
    .map((entry) => entry.id);
}

/** Find a blueprint by id, name, language or category; throws NOT_FOUND with suggestions. */
export function findBlueprint(idOrAlias: string, registry: Registry = loadRegistry()): LoadedBlueprint {
  const needle = idOrAlias.trim().toLowerCase();
  if (!needle) {
    throw new MemarError("NOT_FOUND", "No blueprint id was given.", {
      hint: "Run `memar list` to see every available blueprint.",
    });
  }
  const exact =
    registry.blueprints.find((blueprint) => blueprint.id.toLowerCase() === needle) ??
    registry.blueprints.find((blueprint) => blueprint.name.toLowerCase() === needle);
  if (exact) return exact;

  const matches = registry.blueprints.filter(
    (blueprint) => blueprint.language.toLowerCase() === needle || blueprint.category.toLowerCase() === needle,
  );
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new MemarError("NOT_FOUND", `"${idOrAlias}" matches several blueprints.`, {
      hint: `Pick one by id: ${matches.map((blueprint) => blueprint.id).join(", ")}.`,
    });
  }

  const suggestions = closeMatches(idOrAlias, registry);
  const hint = suggestions.length > 0
    ? `Did you mean: ${suggestions.join(", ")}? Run \`memar list\` to see everything.`
    : "Run `memar list` to see every available blueprint.";
  throw new MemarError("NOT_FOUND", `No blueprint with id "${idOrAlias}".`, { hint });
}

function sampleOverrides(blueprint: LoadedBlueprint): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (const def of blueprint.vars) {
    if (def.default === undefined && (def.type === "string" || def.type === "text")) {
      overrides[def.key] = def.placeholder ?? "sample";
    }
  }
  return overrides;
}

export interface ValidationResult {
  blueprint: LoadedBlueprint;
  summary: TemplateSummary;
  plan: ScaffoldPlan;
}

/**
 * Validate a blueprint source fully: schema, then a dry-run render with its default
 * variables. Catches unknown placeholders, bad file paths and duplicate rendered paths
 * before a blueprint is saved or used.
 */
export function validateBlueprintSource(
  text: string,
  options: { name?: string; author?: string; now?: Date; filePath?: string | null } = {},
): ValidationResult {
  const blueprint = parseBlueprintText(text, {
    source: "custom",
    ...(options.filePath === null ? {} : { filePath: options.filePath ?? "(blueprint source)" }),
  });
  const summary = summarizeBlueprint(blueprint);
  const name = options.name ?? "sample-project";
  const plan = planScaffold({
    blueprint,
    targetDir: join(options.filePath ? resolve(options.filePath, "..") : resolve("."), name),
    name,
    author: options.author ?? "Memar",
    overrides: sampleOverrides(blueprint),
    now: options.now,
  });
  return { blueprint, summary, plan };
}

export interface SaveBlueprintResult {
  blueprint: LoadedBlueprint;
  filePath: string;
  created: boolean;
}

function detectFormat(text: string, format?: "yaml" | "json"): "yaml" | "json" {
  if (format) return format;
  return text.trimStart().startsWith("{") ? "json" : "yaml";
}

/** Validate a blueprint and save it into the user's templates folder. */
export function saveCustomBlueprint(
  text: string,
  options: { overwrite?: boolean; format?: "yaml" | "json"; templatesDirectory?: string } = {},
): SaveBlueprintResult {
  const dir = resolve(options.templatesDirectory ?? templatesDir());
  const blueprint = parseBlueprintText(text, {
    source: "custom",
    filePath: join(dir, `(unsaved blueprint ${detectFormat(text, options.format)})`),
  });
  // Dry-run render with defaults/sample values so broken placeholders never reach disk.
  planScaffold({
    blueprint,
    targetDir: join(dir, "sample-project"),
    name: "sample-project",
    overrides: sampleOverrides(blueprint),
  });

  if (isBuiltinBlueprintId(blueprint.id)) {
    throw new MemarError("CONFLICT", `"${blueprint.id}" is a built-in blueprint id and cannot be replaced.`, {
      hint: `Change \`id\` in your blueprint to something unique, such as \`team-${blueprint.id}\`.`,
    });
  }

  // Find any existing custom files (including plugin folders) that already use this id.
  const existingFiles: string[] = [];
  for (const filePath of listCustomBlueprintFiles(dir)) {
    try {
      const parsed = parseBlueprintText(readFileSync(filePath, "utf8"), { source: "custom", filePath });
      if (parsed.id === blueprint.id) existingFiles.push(filePath);
    } catch {
      // Unparseable files can't claim the id; ignore them here.
    }
  }

  if (existingFiles.length > 0 && !options.overwrite) {
    throw new MemarError("CONFLICT", `A custom blueprint with id "${blueprint.id}" already exists.`, {
      hint: `Overwrite it explicitly (CLI: --force, web: save as update) or choose another id. Existing file: ${existingFiles[0]}`,
    });
  }

  const format = detectFormat(text, options.format);
  const preferredExt = format === "json" ? ".json" : ".yaml";
  const matchingExisting = existingFiles.find((file) => extname(file).toLowerCase() === preferredExt);
  const target = matchingExisting ?? join(dir, `${blueprint.id}${preferredExt}`);
  if (matchingExisting && !lstatSync(target).isFile()) {
    throw new MemarError("CONFLICT", `Expected a regular blueprint file: ${target}`);
  }
  if (!matchingExisting && existsSync(target)) {
    throw new MemarError("CONFLICT", `A different or unreadable blueprint occupies ${target}.`);
  }

  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, text.endsWith("\n") ? text : `${text}\n`, { flag: matchingExisting ? "w" : "wx" });
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not save blueprint to ${target}: ${errorMessage(error)}`, { cause: error });
  }

  // If the same id previously lived in another file, remove the stale duplicates (never built-ins).
  for (const duplicate of existingFiles) {
    if (resolve(duplicate) !== resolve(target)) {
      try {
        rmSync(duplicate, { force: true });
      } catch {
        // The target is saved; a leftover duplicate will surface as a registry issue.
      }
    }
  }

  const saved = parseBlueprintText(readFileSync(target, "utf8"), { source: "custom", filePath: target });
  return { blueprint: saved, filePath: target, created: existingFiles.length === 0 };
}

/** Remove a user blueprint by id. Built-ins can never be removed. */
export function removeCustomBlueprint(id: string, options: { templatesDirectory?: string } = {}): string {
  const trimmed = id.trim();
  if (isBuiltinBlueprintId(trimmed)) {
    throw new MemarError("CONFLICT", `"${trimmed}" is a built-in blueprint and cannot be removed.`, {
      hint: "Only blueprints you added yourself (custom templates) can be removed.",
    });
  }
  const dir = resolve(options.templatesDirectory ?? templatesDir());
  for (const filePath of listCustomBlueprintFiles(dir)) {
    try {
      const parsed = parseBlueprintText(readFileSync(filePath, "utf8"), { source: "custom", filePath });
      if (parsed.id === trimmed) {
        rmSync(filePath, { force: true });
        return filePath;
      }
    } catch {
      // Skip invalid files.
    }
  }
  throw new MemarError("NOT_FOUND", `No custom blueprint with id "${trimmed}".`, {
    hint: `Run \`memar list\` or open ${dir} to see your custom blueprints.`,
  });
}

/**
 * Install a blueprint plugin from a local YAML/JSON file, a plugin directory
 * (containing blueprint.yaml / memar.yaml / template.yaml), or an HTTP(S) URL.
 */
export async function installBlueprintPlugin(
  source: string,
  options: { overwrite?: boolean; templatesDirectory?: string } = {},
): Promise<SaveBlueprintResult> {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new MemarError("BAD_REQUEST", "Provide a local file path, plugin folder, or URL.");
  }

  let text: string;
  if (/^https?:\/\//i.test(trimmed)) {
    let response: Response;
    try {
      response = await fetch(trimmed, { signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      throw new MemarError("IO_ERROR", `Could not download blueprint from ${trimmed}: ${errorMessage(error)}`, {
        hint: "Check the URL and your network connection.",
        cause: error,
      });
    }
    if (!response.ok) {
      throw new MemarError("IO_ERROR", `Failed to fetch ${trimmed} (HTTP ${response.status}).`);
    }
    const maxBytes = 2_000_000;
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new MemarError("BAD_REQUEST", "Blueprint file is too large (max 2 MB).");
    }
    const reader = response.body?.getReader();
    if (reader) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new MemarError("BAD_REQUEST", "Blueprint file is too large (max 2 MB).");
        }
        chunks.push(value);
      }
      text = Buffer.concat(chunks).toString("utf8");
    } else {
      text = await response.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new MemarError("BAD_REQUEST", "Blueprint file is too large (max 2 MB).");
      }
    }
  } else {
    const resolved = resolve(trimmed);
    if (!existsSync(resolved)) {
      throw new MemarError("NOT_FOUND", `Plugin source not found: ${resolved}`);
    }
    const stats = statSync(resolved);
    let targetFile = resolved;
    if (stats.isDirectory()) {
      const manifest = PLUGIN_MANIFEST_NAMES.find((candidate) => existsSync(join(resolved, candidate)));
      if (!manifest) {
        throw new MemarError(
          "NOT_FOUND",
          `No blueprint manifest found in ${resolved}.`,
          { hint: `Expected one of: ${PLUGIN_MANIFEST_NAMES.slice(0, 3).join(", ")}.` },
        );
      }
      targetFile = join(resolved, manifest);
    }
    try {
      const fileStats = statSync(targetFile);
      if (fileStats.size > 2_000_000) {
        throw new MemarError("BAD_REQUEST", "Blueprint file is too large (max 2 MB).");
      }
      text = readFileSync(targetFile, "utf8");
    } catch (error) {
      if (error instanceof MemarError) throw error;
      throw new MemarError("IO_ERROR", `Could not read blueprint file ${targetFile}: ${errorMessage(error)}`, { cause: error });
    }
  }

  return saveCustomBlueprint(text, {
    overwrite: options.overwrite,
    templatesDirectory: options.templatesDirectory,
  });
}
