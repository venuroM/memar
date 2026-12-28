/** Small text helpers for laying out terminal cells. All measures assume single-cell glyphs. */

export function fit(text: string, maxWidth: number): string {
  const flat = text.replace(/\r?\n/g, " ");
  if (maxWidth <= 0) return "";
  if (flat.length <= maxWidth) return flat;
  if (maxWidth === 1) return "…";
  return `${flat.slice(0, maxWidth - 1)}…`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Greedy word wrap. Never returns a line wider than `width` (unless width < 2). */
export function wrapText(text: string, width: number, maxLines = Number.POSITIVE_INFINITY): string[] {
  const limit = Math.max(4, Math.floor(width));
  const out: string[] = [];
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  for (const paragraph of paragraphs) {
    if (out.length >= maxLines) break;
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (out.length > 0) out.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      while (word.length > limit) {
        if (line) {
          out.push(line);
          line = "";
          if (out.length >= maxLines) break;
        }
        out.push(word.slice(0, limit));
        word = word.slice(limit);
        if (out.length >= maxLines) break;
      }
      if (out.length >= maxLines) break;
      if (!word) continue;
      if (!line) line = word;
      else if (line.length + 1 + word.length <= limit) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line && out.length < maxLines) out.push(line);
  }
  if (out.length > maxLines) out.length = maxLines;
  if (Number.isFinite(maxLines) && out.length === maxLines) {
    // Signal that more text was cut off.
    const consumed = out.join(" ").length;
    const total = String(text ?? "").replace(/\s+/g, " ").trim().length;
    if (total > consumed + 2) {
      const last = out[out.length - 1]!;
      out[out.length - 1] = last.length >= limit ? `${last.slice(0, Math.max(0, limit - 1))}…` : `${last}…`;
    }
  }
  return out.map((line) => fit(line, limit));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function plural(count: number, singular: string, pluralForm?: string): string {
  return count === 1 ? singular : (pluralForm ?? `${singular}s`);
}

/** Visible label of a checkbox. */
export function checkbox(checked: boolean): string {
  return checked ? "[✓]" : "[ ]";
}
