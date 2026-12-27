const NO_COLOR = Boolean(process.env.NO_COLOR) || process.env.TERM === "dumb";
const COLOR_ENABLED = !NO_COLOR && (process.env.FORCE_COLOR === "1" || Boolean(process.stdout.isTTY));

function wrap(code: string): (text: string) => string {
  return (text: string) => (COLOR_ENABLED ? `\x1b[${code}m${text}\x1b[0m` : text);
}

export const bold = wrap("1");
export const dim = wrap("2");
export const italic = wrap("3");
export const underline = wrap("4");
export const muted = wrap("38;5;245");
export const teal = wrap("38;5;37");
export const aqua = wrap("38;5;44");
export const gold = wrap("38;5;179");
export const coral = wrap("38;5;203");
export const red = wrap("38;5;203");
export const green = wrap("38;5;78");

export function colorsEnabled(): boolean {
  return COLOR_ENABLED;
}

/** Visible length of a string, ignoring ANSI SGR sequences. */
export function visibleWidth(text: string): number {
  return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

/** Pad to a column width using the visible (ANSI-free) length. */
export function padEnd(text: string, width: number): string {
  const gap = width - visibleWidth(text);
  return gap > 0 ? `${text}${" ".repeat(gap)}` : text;
}

export function padStart(text: string, width: number): string {
  const gap = width - visibleWidth(text);
  return gap > 0 ? `${" ".repeat(gap)}${text}` : text;
}

/** Truncate plain text to `width` visible characters, adding an ellipsis when cut. */
export function truncate(text: string, width: number): string {
  if (width <= 0) return "";
  if (text.length <= width) return text;
  if (width === 1) return "…";
  return `${text.slice(0, width - 1)}…`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = value >= 10 ? value.toFixed(0) : value.toFixed(1);
  return `${rounded} ${units[unit]}`;
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`);
}

export function brandLine(): string {
  return `${teal("◆")} ${bold("memar")}  ${dim("معمار")}`;
}

export interface KeyValueRow {
  label: string;
  value: string;
}

/** Render aligned key/value rows with a fixed label column. */
export function keyValueBlock(rows: KeyValueRow[], indent = "  "): string[] {
  const width = rows.reduce((max, row) => Math.max(max, row.label.length), 0);
  return rows.map((row) => `${indent}${muted(padEnd(row.label, width))}  ${row.value}`);
}

export function statusIcon(ok: boolean): string {
  return ok ? green("✓") : red("✗");
}

/** Lightweight bordered section heading for CLI output. */
export function sectionTitle(title: string): string {
  return `${bold(title)} ${dim("─".repeat(Math.max(2, 46 - title.length)))}`;
}
