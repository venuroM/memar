import { parseDocument } from "yaml";
import { MemarError } from "./errors.ts";
import { titleCase } from "./naming.ts";

export type VarType = "string" | "text" | "boolean" | "select";

export interface VarOption {
  value: string;
  label: string;
}

export interface VarDef {
  key: string;
  label: string;
  type: VarType;
  description?: string;
  default?: string | boolean;
  options?: VarOption[];
  placeholder?: string;
  required?: boolean;
}

export interface DirDef {
  path: string;
  when?: string;
  summary?: string;
}

export interface FileDef {
  path: string;
  content: string;
  summary?: string;
  when?: string;
  /** Octal string such as "755". Applied on POSIX; ignored on Windows. */
  mode?: string;
}

export interface AfterStepDef {
  run: string;
  label?: string;
  when?: string;
  /** Suggest running this command automatically after scaffolding. */
  auto?: boolean;
}

export interface Blueprint {
  version: 1;
  id: string;
  name: string;
  language: string;
  runtime?: string;
  category: string;
  description: string;
  tags: string[];
  /** Optional explicit toolchain ids required by this blueprint (e.g. ["node", "python"]). */
  requires?: string[];
  author?: string;
  vars: VarDef[];
  directories: DirDef[];
  files: FileDef[];
  guide?: string;
  after: string[];
  afterSteps?: AfterStepDef[];
}

export interface LoadedBlueprint extends Blueprint {
  source: "builtin" | "custom";
  raw: string;
  filePath?: string;
}

/** Names that are always computed by Memar and cannot be declared as vars. */
export const BUILTIN_VAR_KEYS = [
  "name",
  "slug",
  "snake",
  "pascal",
  "camel",
  "title",
  "author",
  "year",
  "date",
  "packagePath",
  "venvPython",
  "pythonCommand",
] as const;

const RESERVED_VAR_KEYS = new Set<string>(BUILTIN_VAR_KEYS);

const TOP_KEYS = new Set([
  "version",
  "id",
  "name",
  "language",
  "runtime",
  "category",
  "description",
  "tags",
  "requires",
  "author",
  "vars",
  "directories",
  "files",
  "guide",
  "after",
]);
const VAR_KEYS = new Set(["key", "label", "type", "description", "help", "default", "options", "placeholder", "required"]);
const FILE_KEYS = new Set(["path", "content", "summary", "when", "mode"]);
const DIR_KEYS = new Set(["path", "when", "summary"]);
const AFTER_KEYS = new Set(["run", "label", "when", "auto"]);

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const VAR_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VAR_TYPES = new Set<VarType>(["string", "text", "boolean", "select"]);

type PlainObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string, field?: string): never {
  throw new MemarError("TEMPLATE_INVALID", message, field ? { field } : {});
}

function checkKeys(obj: PlainObject, allowed: Set<string>, where: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      fail(`Unknown field "${key}" in ${where}. Allowed: ${[...allowed].join(", ")}.`, where);
    }
  }
}

function requireString(obj: PlainObject, key: string, where: string): string {
  const value = obj[key];
  if (typeof value !== "string" || value.trim() === "") {
    fail(`"${key}" is required in ${where} and must be a non-empty string.`, `${where}.${key}`);
  }
  return value;
}

function optionalString(obj: PlainObject, key: string, where: string): string | undefined {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    fail(`"${key}" in ${where} must be a string.`, `${where}.${key}`);
  }
  return value;
}

function parseVars(raw: unknown): VarDef[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail('"vars" must be a list.', "vars");

  const seen = new Set<string>();
  return raw.map((entry, index) => {
    const where = `vars[${index}]`;
    if (!isPlainObject(entry)) fail(`${where} must be an object.`, where);
    checkKeys(entry, VAR_KEYS, where);

    const key = requireString(entry, "key", where);
    if (!VAR_KEY_PATTERN.test(key)) {
      fail(`Variable key "${key}" must be an identifier (letters, digits, underscore).`, `${where}.key`);
    }
    if (RESERVED_VAR_KEYS.has(key)) {
      fail(`Variable key "${key}" is reserved by Memar (${BUILTIN_VAR_KEYS.join(", ")}).`, `${where}.key`);
    }
    if (seen.has(key)) {
      fail(`Duplicate variable key "${key}".`, `${where}.key`);
    }
    seen.add(key);

    const type = (entry.type ?? "string") as VarType;
    if (!VAR_TYPES.has(type)) {
      fail(`Variable "${key}" has unknown type "${String(entry.type)}". Use string, text, boolean or select.`, `${where}.type`);
    }

    const label = optionalString(entry, "label", where)?.trim() || titleCase(key);
    const description = optionalString(entry, "description", where) ?? optionalString(entry, "help", where);
    const placeholder = optionalString(entry, "placeholder", where);

    let required: boolean | undefined;
    if (entry.required !== undefined) {
      if (typeof entry.required !== "boolean") fail(`"required" in ${where} must be true or false.`, `${where}.required`);
      required = entry.required;
    }

    const def: VarDef = { key, label, type };
    if (description !== undefined) def.description = description;
    if (placeholder !== undefined) def.placeholder = placeholder;
    if (required !== undefined) def.required = required;

    if (type === "select") {
      if (!Array.isArray(entry.options) || entry.options.length === 0) {
        fail(`Select variable "${key}" needs a non-empty "options" list.`, `${where}.options`);
      }
      const options: VarOption[] = entry.options.map((opt, optIndex) => {
        if (typeof opt === "string" && opt.trim() !== "") {
          return { value: opt, label: opt };
        }
        if (isPlainObject(opt)) {
          const value = requireString(opt, "value", `${where}.options[${optIndex}]`);
          const optLabel = optionalString(opt, "label", `${where}.options[${optIndex}]`) ?? value;
          return { value, label: optLabel };
        }
        return fail(`${where}.options[${optIndex}] must be a string or { value, label }.`, `${where}.options`);
      });
      def.options = options;
      const defaultValue = entry.default ?? options[0]!.value;
      if (typeof defaultValue !== "string" || !options.some((opt) => opt.value === defaultValue)) {
        fail(`Default for select variable "${key}" must be one of its option values.`, `${where}.default`);
      }
      def.default = defaultValue;
    } else if (type === "boolean") {
      const defaultValue = entry.default ?? false;
      if (typeof defaultValue !== "boolean") {
        fail(`Default for boolean variable "${key}" must be true or false.`, `${where}.default`);
      }
      def.default = defaultValue;
    } else {
      if (entry.default !== undefined && typeof entry.default !== "string") {
        fail(`Default for "${key}" must be a string.`, `${where}.default`);
      }
      if (typeof entry.default === "string") def.default = entry.default;
    }
    return def;
  });
}

function parseDirectories(raw: unknown): DirDef[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail('"directories" must be a list.', "directories");
  const seen = new Set<string>();
  return raw.map((entry, index) => {
    const where = `directories[${index}]`;
    let obj: PlainObject;
    if (typeof entry === "string") {
      obj = { path: entry };
    } else if (isPlainObject(entry)) {
      checkKeys(entry, DIR_KEYS, where);
      obj = entry;
    } else {
      fail(`${where} must be a path string or { path, when?, summary? }.`, where);
    }
    const path = requireString(obj, "path", where);
    if (seen.has(path)) fail(`Duplicate directory "${path}".`, `${where}.path`);
    seen.add(path);
    const dir: DirDef = { path };
    const when = optionalString(obj, "when", where);
    const summary = optionalString(obj, "summary", where);
    if (when !== undefined) dir.when = when;
    if (summary !== undefined) dir.summary = summary;
    return dir;
  });
}

function parseFiles(raw: unknown): FileDef[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail('"files" is required and must contain at least one file.', "files");
  }
  const seen = new Set<string>();
  return raw.map((entry, index) => {
    const where = `files[${index}]`;
    if (!isPlainObject(entry)) fail(`${where} must be an object.`, where);
    checkKeys(entry, FILE_KEYS, where);

    const path = requireString(entry, "path", where);
    if (seen.has(path)) fail(`Duplicate file path "${path}".`, `${where}.path`);
    seen.add(path);

    if (typeof entry.content !== "string") {
      fail(`"content" for "${path}" is required and must be a string (use content: | in YAML).`, `${where}.content`);
    }
    const file: FileDef = { path, content: entry.content };
    const summary = optionalString(entry, "summary", where);
    const when = optionalString(entry, "when", where);
    if (summary !== undefined) file.summary = summary;
    if (when !== undefined) {
      if (when.trim() === "") fail(`"when" for "${path}" cannot be empty.`, `${where}.when`);
      file.when = when;
    }
    if (entry.mode !== undefined) {
      const mode = typeof entry.mode === "string" ? entry.mode : String(entry.mode);
      if (!/^[0-7]{3,4}$/.test(mode)) {
        fail(`"mode" for "${path}" must be an octal string such as "755".`, `${where}.mode`);
      }
      file.mode = mode;
    }
    return file;
  });
}

function parseStringList(raw: unknown, key: string): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) fail(`"${key}" must be a list of strings.`, key);
  return raw.map((entry, index) => {
    if (typeof entry !== "string" || entry.trim() === "") {
      fail(`"${key}[${index}]" must be a non-empty string.`, `${key}[${index}]`);
    }
    return entry.trim();
  });
}

function parseAfterSteps(raw: unknown): { after: string[]; afterSteps: AfterStepDef[]; hasStructured: boolean } {
  if (raw === undefined || raw === null) return { after: [], afterSteps: [], hasStructured: false };
  if (!Array.isArray(raw)) fail('"after" must be a list of strings.', "after");
  const after: string[] = [];
  const afterSteps: AfterStepDef[] = [];
  let hasStructured = false;
  raw.forEach((entry, index) => {
    const where = `after[${index}]`;
    if (typeof entry === "string") {
      if (entry.trim() === "") fail(`"${where}" must be a non-empty string.`, where);
      const command = entry.trim();
      after.push(command);
      afterSteps.push({ run: command });
      return;
    }
    if (isPlainObject(entry)) {
      hasStructured = true;
      checkKeys(entry, AFTER_KEYS, where);
      const run = requireString(entry, "run", where).trim();
      const step: AfterStepDef = { run };
      const label = optionalString(entry, "label", where);
      const when = optionalString(entry, "when", where);
      if (label !== undefined) step.label = label.trim();
      if (when !== undefined) {
        if (when.trim() === "") fail(`"when" in ${where} cannot be empty.`, `${where}.when`);
        step.when = when.trim();
      }
      if (entry.auto !== undefined) {
        if (typeof entry.auto !== "boolean") fail(`"auto" in ${where} must be true or false.`, `${where}.auto`);
        step.auto = entry.auto;
      }
      after.push(run);
      afterSteps.push(step);
      return;
    }
    fail(`"${where}" must be a non-empty string or { run, label?, when?, auto? }.`, where);
  });
  return { after, afterSteps, hasStructured };
}

/** Validate and normalize a raw blueprint object (parsed YAML/JSON). */
export function normalizeBlueprint(input: unknown): Blueprint {
  if (!isPlainObject(input)) {
    fail("A blueprint must be a YAML or JSON object at the top level.");
  }
  checkKeys(input, TOP_KEYS, "blueprint");

  if (input.version !== 1) {
    fail(`"version" must be 1 (the current blueprint format version).`, "version");
  }

  const id = requireString(input, "id", "blueprint");
  if (!ID_PATTERN.test(id)) {
    fail(`Blueprint id "${id}" must be lowercase letters, digits and dashes (e.g. "my-service").`, "id");
  }

  const { after, afterSteps, hasStructured } = parseAfterSteps(input.after);
  const requires = parseStringList(input.requires, "requires");

  const blueprint: Blueprint = {
    version: 1,
    id,
    name: requireString(input, "name", "blueprint"),
    language: requireString(input, "language", "blueprint"),
    category: requireString(input, "category", "blueprint"),
    description: requireString(input, "description", "blueprint"),
    tags: parseStringList(input.tags, "tags"),
    vars: parseVars(input.vars),
    directories: parseDirectories(input.directories),
    files: parseFiles(input.files),
    after,
  };

  if (requires.length > 0) blueprint.requires = requires;
  if (hasStructured) blueprint.afterSteps = afterSteps;
  const runtime = optionalString(input, "runtime", "blueprint");
  if (runtime !== undefined) blueprint.runtime = runtime;
  const author = optionalString(input, "author", "blueprint");
  if (author !== undefined) blueprint.author = author;
  const guide = optionalString(input, "guide", "blueprint");
  if (guide !== undefined) blueprint.guide = guide;

  return blueprint;
}

/** Parse YAML (or JSON — valid JSON is valid YAML) into a blueprint. */
export function parseBlueprintText(text: string, options: { source: "builtin" | "custom"; filePath?: string }): LoadedBlueprint {
  if (typeof text !== "string" || text.trim() === "") {
    throw new MemarError("TEMPLATE_PARSE", "Blueprint source is empty.");
  }
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  if (doc.errors.length > 0) {
    const first = doc.errors[0]!;
    const message = first.message.split("\n")[0] ?? first.message;
    throw new MemarError("TEMPLATE_PARSE", `Could not parse blueprint${options.filePath ? ` (${options.filePath})` : ""}: ${message}`, {
      hint: "Check YAML indentation, quoting and duplicate keys.",
      cause: first,
    });
  }
  let data: unknown;
  try {
    data = doc.toJS();
  } catch (error) {
    throw new MemarError("TEMPLATE_PARSE", `Could not read blueprint data: ${String(error)}`, { cause: error });
  }
  const blueprint = normalizeBlueprint(data);
  const loaded: LoadedBlueprint = { ...blueprint, source: options.source, raw: text };
  if (options.filePath) loaded.filePath = options.filePath;
  return loaded;
}

export interface TemplateSummary {
  id: string;
  name: string;
  language: string;
  runtime?: string;
  category: string;
  description: string;
  tags: string[];
  requires?: string[];
  vars: VarDef[];
  fileCount: number;
  dirCount: number;
  source: "builtin" | "custom";
  after: string[];
}

export function summarizeBlueprint(blueprint: LoadedBlueprint): TemplateSummary {
  const dirs = new Set<string>();
  for (const entry of blueprint.files) {
    const normalized = entry.path.replace(/\\/g, "/");
    const parts = normalized.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (parent) dirs.add(parent);
    }
  }
  for (const dir of blueprint.directories) dirs.add(dir.path.replace(/\/+$/, ""));
  const summary: TemplateSummary = {
    id: blueprint.id,
    name: blueprint.name,
    language: blueprint.language,
    category: blueprint.category,
    description: blueprint.description,
    tags: blueprint.tags,
    vars: blueprint.vars,
    fileCount: blueprint.files.length,
    dirCount: dirs.size,
    source: blueprint.source,
    after: blueprint.after,
  };
  if (blueprint.runtime !== undefined) summary.runtime = blueprint.runtime;
  if (blueprint.requires !== undefined) summary.requires = blueprint.requires;
  return summary;
}
