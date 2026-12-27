import { MemarError } from "../core/errors.ts";

export type FlagType = "boolean" | "value" | "multi" | "optional";

export interface FlagSpec {
  name: string;
  /** Single-letter alias without the dash. */
  alias?: string;
  type: FlagType;
  valueName?: string;
}

export type ParsedFlags = Record<string, string | boolean | string[] | undefined>;

export interface ParsedCommandArgs {
  flags: ParsedFlags;
  positionals: string[];
}

/**
 * Small, predictable option parser used by every CLI command.
 *
 * - `--flag`, `--flag=value`, `--flag value`
 * - `-f` single-letter aliases (`-f value` for value flags)
 * - `--` ends option parsing
 * - `--agent` (optional) only takes a value via `=`
 */
export function parseCommandArgs(argv: string[], specs: FlagSpec[]): ParsedCommandArgs {
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const byAlias = new Map(specs.filter((spec) => spec.alias).map((spec) => [spec.alias!, spec]));
  const flags: ParsedFlags = {};
  for (const spec of specs) {
    if (spec.type === "multi") flags[spec.name] = [];
  }
  const positionals: string[] = [];
  let endOfOptions = false;
  let index = 0;

  const assign = (spec: FlagSpec, inline: string | undefined, flagLabel: string): void => {
    if (spec.type === "boolean") {
      if (inline !== undefined) throw new MemarError("USAGE", `${flagLabel} does not take a value.`);
      flags[spec.name] = true;
      return;
    }
    if (spec.type === "optional") {
      flags[spec.name] = inline === undefined ? true : inline;
      return;
    }
    let value = inline;
    if (value === undefined) {
      const next = argv[index];
      if (next === undefined || (next.startsWith("-") && next !== "-")) {
        const valueName = spec.valueName ? ` <${spec.valueName}>` : "";
        throw new MemarError("USAGE", `${flagLabel} needs a value${valueName}.`);
      }
      value = next;
      index++;
    }
    if (spec.type === "multi") {
      (flags[spec.name] as string[]).push(value);
    } else {
      flags[spec.name] = value;
    }
  };

  while (index < argv.length) {
    const token = argv[index++]!;
    if (endOfOptions) {
      positionals.push(token);
      continue;
    }
    if (token === "--") {
      endOfOptions = true;
      continue;
    }
    if (token.startsWith("--") && token.length > 2) {
      const eq = token.indexOf("=");
      const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
      const inline = eq === -1 ? undefined : token.slice(eq + 1);
      const spec = byName.get(name);
      if (!spec) throw new MemarError("USAGE", `Unknown option "--${name}".`);
      assign(spec, inline, `--${name}`);
      continue;
    }
    if (token.startsWith("-") && token.length > 1 && token !== "-") {
      const body = token.slice(1);
      const eq = body.indexOf("=");
      const alias = eq === -1 ? body : body.slice(0, eq);
      const inline = eq === -1 ? undefined : body.slice(eq + 1);
      const spec = byAlias.get(alias);
      if (!spec || alias.length !== 1) {
        throw new MemarError("USAGE", `Unknown option "-${alias}".`);
      }
      assign(spec, inline, `-${alias}`);
      continue;
    }
    positionals.push(token);
  }

  return { flags, positionals };
}

export function flagBool(flags: ParsedFlags, name: string): boolean {
  return flags[name] === true;
}

export function flagString(flags: ParsedFlags, name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

export function flagList(flags: ParsedFlags, name: string): string[] {
  const value = flags[name];
  return Array.isArray(value) ? value : [];
}

/** Parse repeatable `key=value` options. */
export function parseKeyValueOptions(entries: string[], optionLabel = "--set"): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf("=");
    if (eq <= 0) {
      throw new MemarError("USAGE", `Expected key=value for ${optionLabel}, got "${entry}".`, {
        hint: "Example: --set license=Apache-2.0",
      });
    }
    const key = entry.slice(0, eq).trim();
    const value = entry.slice(eq + 1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new MemarError("USAGE", `"${key}" is not a valid variable name.`, {
        hint: "Variable names use letters, digits and underscores and cannot start with a digit.",
      });
    }
    result[key] = value;
  }
  return result;
}
