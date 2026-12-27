import { MemarError } from "./errors.ts";
import { camelCase, kebabCase, pascalCase, snakeCase, titleCase, validateProjectName } from "./naming.ts";
import { renderString, type RenderContext, type RenderValue } from "./render.ts";
import type { Blueprint, VarDef } from "./template.ts";

const JAVA_RESERVED = new Set(
  `abstract assert boolean break byte case catch char class const continue default
   do double else enum extends final finally float for goto if implements
   import instanceof int interface long native new package private protected public return
   short static strictfp super switch synchronized this throw throws transient try void
   volatile while true false null _`.split(/\s+/),
);

export interface BaseContextInput {
  name: string;
  author?: string;
  now?: Date;
}

export function localDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Compute the built-in variables from a project name. */
export function buildBaseContext(input: BaseContextInput): RenderContext {
  const now = input.now ?? new Date();
  const name = input.name;
  return {
    name,
    slug: kebabCase(name),
    snake: snakeCase(name),
    pascal: pascalCase(name),
    camel: camelCase(name),
    title: titleCase(name),
    author: input.author?.trim() || "Your Name",
    year: String(now.getFullYear()),
    date: localDate(now),
  };
}

export type VarInput = string | boolean | number | null | undefined;

export interface ResolveVariablesInput extends BaseContextInput {
  overrides?: Record<string, VarInput>;
}

export interface ResolvedVariables {
  context: RenderContext;
  /** Only the variables declared by the blueprint, with their final coerced values. */
  vars: Record<string, string | boolean>;
}

function coerceBoolean(def: VarDef, value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "y", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "n", "off", ""].includes(normalized)) return false;
  }
  throw new MemarError("INVALID_VAR", `"${def.label}" must be true or false.`, { field: def.key });
}

function coerceVar(def: VarDef, value: unknown): string | boolean {
  if (def.type === "boolean") return coerceBoolean(def, value);
  if (def.type === "select") {
    const str = String(value);
    const option = def.options?.find((opt) => opt.value === str);
    if (!option) {
      const allowed = def.options?.map((opt) => opt.value).join(", ") ?? "";
      throw new MemarError("INVALID_VAR", `"${def.label}" must be one of: ${allowed}.`, { field: def.key });
    }
    return option.value;
  }
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/**
 * Resolve built-in and blueprint-declared variables.
 * Defaults may reference earlier variables and built-ins: `default: "{{title}} package"`.
 */
export function resolveVariables(blueprint: Blueprint, input: ResolveVariablesInput): ResolvedVariables {
  const nameError = validateProjectName(input.name);
  if (nameError) {
    throw new MemarError("INVALID_VAR", nameError, { field: "name" });
  }

  const context: RenderContext = buildBaseContext(input);
  context.venvPython = process.platform === "win32" ? ".venv\\Scripts\\python.exe" : ".venv/bin/python";
  context.pythonCommand = process.platform === "win32" ? "python" : "python3";
  const overrides = input.overrides ?? {};
  const vars: Record<string, string | boolean> = {};

  for (const def of blueprint.vars) {
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, def.key) && overrides[def.key] !== undefined;
    let raw: unknown;

    if (hasOverride) {
      raw = overrides[def.key];
    } else if (typeof def.default === "string") {
      raw = renderString(def.default, context);
    } else if (def.default !== undefined) {
      raw = def.default;
    } else {
      raw = def.type === "boolean" ? false : "";
    }

    const value = coerceVar(def, raw);
    if (def.required && (value === "" || (typeof value === "string" && value.trim() === ""))) {
      throw new MemarError("MISSING_VAR", `"${def.label}" is required.`, { field: def.key });
    }
    vars[def.key] = value;
    context[def.key] = value as RenderValue;
  }

  if (blueprint.id === "java-maven" && typeof vars.package === "string") {
    if (vars.package.split(".").some(part => !/^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(part) || JAVA_RESERVED.has(part))) {
      throw new MemarError("INVALID_VAR", "Use a Java package such as com.example.demo.", { field: "package" });
    }
  }
  if ((blueprint.id === "go-cli" || blueprint.id === "go-http-service") && typeof vars.module === "string") {
    if (vars.module.split("/").some(part => !/^[A-Za-z0-9_~-][A-Za-z0-9_.~-]*$/.test(part) || part.endsWith("."))) {
      throw new MemarError("INVALID_VAR", "Use a Go module path such as example.com/demo.", { field: "module" });
    }
  }

  // `package` is a common user-defined variable (Java and friends). Expose a
  // slash-separated path for it; otherwise fall back to the project slug.
  const pkg = context.package;
  if (typeof pkg === "string" && pkg.trim() !== "") {
    context.packagePath = pkg.trim().replace(/\./g, "/");
  } else {
    context.packagePath = context.slug!;
  }

  return { context, vars };
}
