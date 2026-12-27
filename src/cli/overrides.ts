import { MemarError } from "../core/errors.ts";
import { BUILTIN_VAR_KEYS, type Blueprint } from "../core/template.ts";

/** Reject --set keys that are built-in or not declared by the blueprint. */
export function validateOverrideKeys(blueprint: Blueprint, overrides: Record<string, unknown>): void {
  const known = new Set(blueprint.vars.map((def) => def.key));
  for (const key of Object.keys(overrides)) {
    if ((BUILTIN_VAR_KEYS as readonly string[]).includes(key)) {
      throw new MemarError("USAGE", `"${key}" is a built-in variable and cannot be set with --set.`, {
        hint: "Built-ins come from the project name, author and date (or from config).",
      });
    }
    if (!known.has(key)) {
      const available = blueprint.vars.length > 0 ? blueprint.vars.map((def) => def.key).join(", ") : "(none)";
      throw new MemarError("USAGE", `Blueprint "${blueprint.id}" has no variable named "${key}".`, {
        hint: `Available variables for this blueprint: ${available}.`,
      });
    }
  }
}
