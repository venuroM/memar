import { MemarError } from "./errors.ts";
import { camelCase, kebabCase, pascalCase, snakeCase, titleCase } from "./naming.ts";

export type RenderValue = string | boolean | number;
export type RenderContext = Record<string, RenderValue>;

const FILTERS: Record<string, (value: string) => string> = {
  kebab: kebabCase,
  slug: kebabCase,
  snake: snakeCase,
  pascal: pascalCase,
  camel: camelCase,
  title: titleCase,
  upper: (v) => v.toUpperCase(),
  lower: (v) => v.toLowerCase(),
  trim: (v) => v.trim(),
  json: (v) => JSON.stringify(v),
  toml: (v) => JSON.stringify(v).replace(/\u007f/g, "\\u007f"),
  markup: (v) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"),
  // Both languages interpolate hashes inside double-quoted strings.
  ruby: (v) => JSON.stringify(v).replace(/#(?=[{@$])/g, "\\#"),
  elixir: (v) => JSON.stringify(v).replaceAll("#{", "\\#{"),
  line: (v) => v.replace(/[\r\n]+/g, " "),
};

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function invalidPlaceholder(expr: string, message: string): MemarError {
  return new MemarError("RENDER_ERROR", `Invalid placeholder "${expr}": ${message}`, {
    hint: 'Use {{variable}}, {{variable | snake}}, or ${{ ... }} for literal template syntax such as GitHub Actions.',
  });
}

function evaluatePlaceholder(expr: string, ctx: RenderContext): string {
  const [rawKey = "", ...rawFilters] = expr.split("|");
  const key = rawKey.trim();
  if (!IDENTIFIER.test(key)) {
    throw invalidPlaceholder(expr, "expected a variable name with optional filters");
  }
  if (!Object.prototype.hasOwnProperty.call(ctx, key)) {
    throw new MemarError("RENDER_ERROR", `Unknown variable "{{${expr.trim()}}}"`, {
      hint: "Declare the variable under `vars` in the blueprint, or fix the spelling.",
    });
  }
  let value = String(ctx[key]);
  for (const rawFilter of rawFilters) {
    const filter = rawFilter.trim();
    const fn = Object.prototype.hasOwnProperty.call(FILTERS, filter) ? FILTERS[filter] : undefined;
    if (!fn) {
      throw invalidPlaceholder(expr, `unknown filter "${filter}" (available: ${Object.keys(FILTERS).join(", ")})`);
    }
    value = fn(value);
  }
  return value;
}

/**
 * Render inline placeholders in a single string.
 *
 * - `{{var}}` and `{{var | filter | filter}}` are interpolated.
 * - `\{{` escapes a literal `{{`.
 * - `${{ ... }}` is passed through untouched (for GitHub Actions and friends).
 */
export function renderString(input: string, ctx: RenderContext): string {
  if (!input.includes("{{")) return input;
  let out = "";
  let cursor = 0;
  while (cursor < input.length) {
    const open = input.indexOf("{{", cursor);
    if (open === -1) {
      out += input.slice(cursor);
      break;
    }
    if (open > 0 && input[open - 1] === "\\") {
      let slashCount = 0;
      while (open - 1 - slashCount >= cursor && input[open - 1 - slashCount] === "\\") {
        slashCount++;
      }
      if (slashCount % 2 === 1) {
        out += input.slice(cursor, open - 1) + "{{";
        cursor = open + 2;
        continue;
      }
    }
    if (open > 0 && input[open - 1] === "$") {
      const close = input.indexOf("}}", open + 2);
      if (close === -1) {
        throw invalidPlaceholder(input.slice(open), 'unclosed "${{" placeholder');
      }
      out += input.slice(cursor, close + 2);
      cursor = close + 2;
      continue;
    }
    out += input.slice(cursor, open);
    const close = input.indexOf("}}", open + 2);
    if (close === -1) {
      throw invalidPlaceholder(input.slice(open), 'unclosed "{{" placeholder');
    }
    const expr = input.slice(open + 2, close);
    out += evaluatePlaceholder(expr, ctx);
    cursor = close + 2;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Condition expressions                                                       */
/* -------------------------------------------------------------------------- */

type Token =
  | { type: "identifier"; value: string }
  | { type: "string"; value: string }
  | { type: "number"; value: number }
  | { type: "boolean"; value: boolean }
  | { type: "null" }
  | { type: "op"; value: "||" | "&&" | "==" | "!=" | "!" | "(" | ")" }
  | { type: "eof" };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "||" || two === "&&" || two === "==" || two === "!=") {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }
    if (ch === "!" || ch === "(" || ch === ")") {
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let value = "";
      i++;
      let closed = false;
      while (i < source.length) {
        const c = source[i]!;
        if (c === "\\") {
          const next = source[i + 1];
          if (next === undefined) break;
          value += next === "n" ? "\n" : next === "t" ? "\t" : next;
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) throw new MemarError("RENDER_ERROR", `Unterminated string in condition: ${source}`);
      tokens.push({ type: "string", value });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[0-9.]/.test(source[j]!)) j++;
      tokens.push({ type: "number", value: Number(source.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_]/.test(source[j]!)) j++;
      const word = source.slice(i, j);
      if (word === "true" || word === "false") tokens.push({ type: "boolean", value: word === "true" });
      else if (word === "null") tokens.push({ type: "null" });
      else tokens.push({ type: "identifier", value: word });
      i = j;
      continue;
    }
    throw new MemarError("RENDER_ERROR", `Unexpected character "${ch}" in condition: ${source}`);
  }
  tokens.push({ type: "eof" });
  return tokens;
}

/**
 * Evaluate a small, safe boolean expression without `eval`.
 * Supports: var, !var, ==, !=, &&, ||, parentheses, string/number/boolean literals.
 */
export function evaluateCondition(source: string, ctx: RenderContext): boolean {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos]!;
  const next = () => tokens[pos++]!;

  const parseOr = (): RenderValue | boolean => {
    let left: RenderValue | boolean = parseAnd();
    while (peek().type === "op" && (peek() as { value: string }).value === "||") {
      next();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const parseAnd = (): RenderValue | boolean => {
    let left: RenderValue | boolean = parseEquality();
    while (peek().type === "op" && (peek() as { value: string }).value === "&&") {
      next();
      const right = parseEquality();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const parseEquality = (): RenderValue | boolean => {
    let left: RenderValue | boolean | null = parseUnary();
    while (peek().type === "op" && ((peek() as { value: string }).value === "==" || (peek() as { value: string }).value === "!=")) {
      const op = (next() as { value: string }).value;
      const right: RenderValue | boolean | null = parseUnary();
      const equal = String(left) === String(right) && typeof left === typeof right;
      left = op === "==" ? equal : !equal;
    }
    return left as RenderValue | boolean;
  };

  const parseUnary = (): RenderValue | boolean | null => {
    const token = peek();
    if (token.type === "op" && token.value === "!") {
      next();
      return !parseUnary();
    }
    if (token.type === "op" && token.value === "(") {
      next();
      const value = parseOr();
      const close = next();
      if (close.type !== "op" || close.value !== ")") {
        throw new MemarError("RENDER_ERROR", `Expected ")" in condition: ${source}`);
      }
      return value;
    }
    return parsePrimary();
  };

  const parsePrimary = (): RenderValue | boolean | null => {
    const token = next();
    switch (token.type) {
      case "identifier": {
        if (!Object.prototype.hasOwnProperty.call(ctx, token.value)) {
          throw new MemarError("RENDER_ERROR", `Unknown variable "${token.value}" in condition "${source}"`, {
            hint: "Declare the variable under `vars` in the blueprint, or fix the spelling.",
          });
        }
        return ctx[token.value] ?? "";
      }
      case "string":
      case "number":
      case "boolean":
        return token.value;
      case "null":
        return null;
      default:
        throw new MemarError("RENDER_ERROR", `Unexpected token in condition: ${source}`);
    }
  };

  const result = parseOr();
  if (peek().type !== "eof") {
    throw new MemarError("RENDER_ERROR", `Unexpected trailing input in condition: ${source}`);
  }
  return Boolean(result);
}

/* -------------------------------------------------------------------------- */
/* Line-level conditionals + interpolation for file bodies                     */
/* -------------------------------------------------------------------------- */

const IF_OPEN = /^\{\{\s*#if\s+(.+?)\s*\}\}$/;
const UNLESS_OPEN = /^\{\{\s*#unless\s+(.+?)\s*\}\}$/;
const ELSE_LINE = /^\{\{\s*else\s*\}\}$/;
const BLOCK_CLOSE = /^\{\{\s*\/(if|unless)\s*\}\}$/;

interface Frame {
  kind: "if" | "unless";
  parentActive: boolean;
  condition: boolean;
  inElse: boolean;
  active: boolean;
  line: number;
}

/**
 * Render a file body.
 *
 * Control tags must sit on their own line (indentation allowed):
 *
 *   {{#if flag}}
 *   ...
 *   {{else}}
 *   ...
 *   {{/if}}
 *
 *   {{#unless flag}}
 *   ...
 *   {{/unless}}
 *
 * Every other emitted line goes through renderString().
 */
export function renderContent(content: string, ctx: RenderContext): string {
  const lines = content.split("\n");
  const stack: Frame[] = [];
  const out: string[] = [];
  const isActive = () => stack.length === 0 || stack[stack.length - 1]!.active;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const trimmed = line.trim();

    if (trimmed.startsWith("{{")) {
      const ifMatch = IF_OPEN.exec(trimmed);
      const unlessMatch = ifMatch ? null : UNLESS_OPEN.exec(trimmed);
      if (ifMatch || unlessMatch) {
        const kind: "if" | "unless" = ifMatch ? "if" : "unless";
        const expr = (ifMatch?.[1] ?? unlessMatch?.[1] ?? "").trim();
        const parentActive = isActive();
        let condition = false;
        try {
          condition = evaluateCondition(expr, ctx);
        } catch (error) {
          throw withLine(error, index + 1);
        }
        if (kind === "unless") condition = !condition;
        stack.push({ kind, parentActive, condition, inElse: false, active: parentActive && condition, line: index + 1 });
        continue;
      }
      if (ELSE_LINE.test(trimmed)) {
        const top = stack[stack.length - 1];
        if (!top) {
          throw new MemarError("RENDER_ERROR", `Unexpected {{else}} on line ${index + 1} without an open {{#if}}.`);
        }
        if (top.inElse) {
          throw new MemarError("RENDER_ERROR", `Duplicate {{else}} on line ${index + 1}.`);
        }
        top.inElse = true;
        top.active = top.parentActive && !top.condition;
        continue;
      }
      const closeMatch = BLOCK_CLOSE.exec(trimmed);
      if (closeMatch) {
        const kind = closeMatch[1]!;
        const top = stack[stack.length - 1];
        if (!top) {
          throw new MemarError("RENDER_ERROR", `Unexpected {{/${kind}}} on line ${index + 1} without an open block.`);
        }
        if (top.kind !== kind) {
          throw new MemarError("RENDER_ERROR", `Mismatched {{/${kind}}} on line ${index + 1}; expected {{/${top.kind}}}.`);
        }
        stack.pop();
        continue;
      }
    }

    if (!isActive()) continue;
    try {
      out.push(renderString(line, ctx));
    } catch (error) {
      throw withLine(error, index + 1);
    }
  }

  if (stack.length > 0) {
    const open = stack[stack.length - 1]!;
    throw new MemarError("RENDER_ERROR", `Unclosed {{#${open.kind}}} block opened on line ${open.line}.`);
  }
  return out.join("\n");
}

function withLine(error: unknown, line: number): MemarError {
  if (error instanceof MemarError) {
    return new MemarError(error.code, `${error.message} (on line ${line})`, { hint: error.hint, cause: error });
  }
  return new MemarError("RENDER_ERROR", `Template rendering failed on line ${line}: ${String(error)}`, { cause: error });
}

export const FILTER_NAMES = Object.keys(FILTERS);
