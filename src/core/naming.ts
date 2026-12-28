/**
 * Naming helpers used to derive the built-in template variables:
 * slug/kebab, snake, pascal, camel and title.
 */

const WORD_BOUNDARY_1 = /([a-z0-9])([A-Z])/g;
const WORD_BOUNDARY_2 = /([A-Z]+)([A-Z][a-z])/g;
const NON_WORD = /[^\p{L}\p{N}]+/u;

/** Split any project name into human words ("myCoolApp" -> ["my", "Cool", "App"]). */
export function words(input: string): string[] {
  const spaced = input
    .normalize("NFC")
    .replace(WORD_BOUNDARY_2, "$1 $2")
    .replace(WORD_BOUNDARY_1, "$1 $2");
  return spaced
    .split(NON_WORD)
    .map((part) => part.trim())
    .filter(Boolean);
}

function capitalize(word: string): string {
  if (!word) return word;
  const [first = "", ...rest] = Array.from(word);
  return first.toUpperCase() + rest.join("").toLowerCase();
}

export function kebabCase(input: string): string {
  const parts = words(input).map((w) => w.toLowerCase());
  return parts.length > 0 ? parts.join("-") : "project";
}

export function snakeCase(input: string): string {
  const parts = words(input).map((w) => w.toLowerCase());
  return parts.length > 0 ? parts.join("_") : "project";
}

export function pascalCase(input: string): string {
  const parts = words(input).map(capitalize);
  return parts.length > 0 ? parts.join("") : "Project";
}

export function camelCase(input: string): string {
  const parts = words(input);
  if (parts.length === 0) return "project";
  const [first = "", ...rest] = parts;
  return first.toLowerCase() + rest.map(capitalize).join("");
}

export function titleCase(input: string): string {
  const parts = words(input).map(capitalize);
  return parts.length > 0 ? parts.join(" ") : "Project";
}

/** Validate a folder / project name before it is used as a path segment. */
export function validateProjectName(name: string): string | undefined {
  const value = name.trim();
  if (!value) return "Project name is required.";
  if (value !== name) return "Project name cannot start or end with spaces.";
  if (value.length > 100) return "Project name is too long (max 100 characters).";
  if (!/^[\p{L}][\p{L}\p{N} _.-]*$/u.test(value)) {
    return "Use letters, numbers, spaces, dots, dashes or underscores, and start with a letter.";
  }
  if (/[. ]$/.test(value)) return "Project name cannot end with a dot or a space.";
  const stem = value.split(".")[0]!.toUpperCase();
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)) {
    return `"${value}" is a reserved device name on Windows.`;
  }
  return undefined;
}
