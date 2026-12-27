import blueprintsMd from "../../docs/blueprints.md" with { type: "text" };
import cliMd from "../../docs/cli.md" with { type: "text" };
import gettingStartedMd from "../../docs/getting-started.md" with { type: "text" };
import mcpMd from "../../docs/mcp.md" with { type: "text" };
import toolsAndCacheMd from "../../docs/tools-and-cache.md" with { type: "text" };

export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  content: string;
}

/** Built-in Markdown guides bundled from `docs/` (available in source, binary, CLI, TUI, Web Studio, and MCP). */
export const DOCS: DocPage[] = [
  {
    slug: "getting-started",
    title: "Getting Started",
    summary: "Install Memar, choose CLI/TUI/Web, and create your first project.",
    content: gettingStartedMd,
  },
  {
    slug: "blueprints",
    title: "Blueprints & Plugins",
    summary: "Visual builder, snapshots, plugins, variables, filters, and `when` conditions.",
    content: blueprintsMd,
  },
  {
    slug: "mcp",
    title: "MCP Server",
    summary: "Connect Memar to Claude Code, Cursor, VS Code, Zed, Codex, OpenCode & 2026+ stateless agents.",
    content: mcpMd,
  },
  {
    slug: "cli",
    title: "CLI Reference",
    summary: "Commands, `memar new` flags, config keys, and environment variables.",
    content: cliMd,
  },
  {
    slug: "tools-and-cache",
    title: "Tools, Cache & Detection",
    summary: "Toolchains, SHA-256 generator cache v2, and verified agent/editor detection.",
    content: toolsAndCacheMd,
  },
];

export function findDoc(slug: string): DocPage | undefined {
  const needle = slug.trim().toLowerCase().replace(/\.md$/, "");
  return DOCS.find((doc) => doc.slug === needle);
}

/** Strip inline markdown markers and optionally apply ANSI styling for terminal rendering. */
function formatInline(text: string, color: boolean): string {
  const boldOn = color ? "\x1b[1m" : "";
  const dimOn = color ? "\x1b[2m" : "";
  const tealOn = color ? "\x1b[36m" : "";
  const reset = color ? "\x1b[0m" : "";

  return text
    .replace(/`([^`]+)`/g, (_m, code: string) => (color ? `${tealOn}${code}${reset}` : code))
    .replace(/\*\*([^*]+)\*\*/g, (_m, bold: string) => (color ? `${boldOn}${bold}${reset}` : bold))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) =>
      color ? `${label} ${dimOn}(${url})${reset}` : `${label} (${url})`,
    );
}

/** Render a Markdown document into clean, readable terminal output with optional ANSI colors. */
export function renderMarkdownForTerminal(markdown: string, options: { color?: boolean } = {}): string {
  const color = options.color !== false;
  const boldOn = color ? "\x1b[1m" : "";
  const goldOn = color ? "\x1b[33m" : "";
  const tealOn = color ? "\x1b[36m" : "";
  const dimOn = color ? "\x1b[2m" : "";
  const reset = color ? "\x1b[0m" : "";

  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;

  for (const raw of lines) {
    if (/^```/.test(raw.trim())) {
      inCode = !inCode;
      if (inCode) out.push(`${dimOn}  ┌───${reset}`);
      else out.push(`${dimOn}  └───${reset}`);
      continue;
    }
    if (inCode) {
      out.push(`${dimOn}  │ ${reset}${tealOn}${raw}${reset}`);
      continue;
    }
    const h1 = raw.match(/^#\s+(.*)$/);
    if (h1) {
      out.push(`\n${tealOn}◆${reset} ${boldOn}${h1[1]}${reset}`);
      continue;
    }
    const h2 = raw.match(/^##\s+(.*)$/);
    if (h2) {
      out.push(`\n${goldOn}${boldOn}${h2[1]}${reset}`);
      continue;
    }
    const h3 = raw.match(/^###\s+(.*)$/);
    if (h3) {
      out.push(`\n${boldOn}${h3[1]}${reset}`);
      continue;
    }
    if (/^\|[\s-:|]+\|$/.test(raw.trim())) {
      continue;
    }
    if (/^\|.*\|$/.test(raw.trim())) {
      const cells = raw
        .trim()
        .slice(1, -1)
        .split("|")
        .map((c) => formatInline(c.trim(), color));
      out.push(`  ${cells.join(`  ${dimOn}·${reset}  `)}`);
      continue;
    }
    const bullet = raw.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      out.push(`  ${tealOn}•${reset} ${formatInline(bullet[1]!, color)}`);
      continue;
    }
    const ordered = raw.match(/^\s*(\d+)\.\s+(.*)$/);
    if (ordered) {
      out.push(`  ${goldOn}${ordered[1]}.${reset} ${formatInline(ordered[2]!, color)}`);
      continue;
    }
    if (raw.trim() === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    out.push(`  ${formatInline(raw, color)}`);
  }

  return out.join("\n").replace(/^\n+/, "");
}
