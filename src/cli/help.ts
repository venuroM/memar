import { VERSION } from "../version.ts";
import { bold, dim, teal } from "./ui.ts";

function heading(title: string): string {
  return `${teal("◆")} ${bold(title)}`;
}

function optionsBlock(rows: Array<[string, string]>): string {
  const width = rows.reduce((max, [flag]) => Math.max(max, flag.length), 0);
  return rows.map(([flag, text]) => `  ${teal(flag.padEnd(width))}  ${text}`).join("\n");
}

export function mainHelp(): string {
  return `${heading("memar")} ${dim("معمار")}  ${dim(`v${VERSION}`)}
Architecture-first project scaffolding — choose a blueprint, shape it, create it,
and hand the result to your coding agent.

${bold("Usage")}
  memar [command] [options]        Run without a command to choose Web Studio, TUI or CLI

${bold("Create")}
  ${teal("new")} [blueprint] [folder]     Scaffold a project (interactive in a terminal)
  ${teal("tui")} [blueprint]              Full-screen terminal studio (OpenTUI)
  ${teal("web")} [--port N] [--host H]    Browser studio with folder picker and editor
  ${teal("mcp")}                          Run dual-era MCP server over stdio (2024–2027)
  ${teal("docs")} [topic]                 Read built-in Markdown docs in the terminal

${bold("Explore")}
  ${teal("list")}                         List built-in and custom blueprints
  ${teal("show")} <blueprint>             Show details, variables and files
  ${teal("preview")} <blueprint> [name]   Render the architecture without writing files

${bold("Customize")}
  ${teal("templates path")}               Print the custom blueprints folder
  ${teal("templates add")} <file>         Validate and add a custom YAML/JSON blueprint
  ${teal("templates remove")} <id>        Delete a custom blueprint
  ${teal("templates validate")} <file>    Check schema, defaults and rendered paths
  ${teal("templates export")} <id> [out]  Print a blueprint or save its source

${bold("Agents & setup")}
  ${teal("tools")} [check|install]        Check compilers/runtimes and install missing ones
  ${teal("editors")}                      Show detected code editors (VS Code, Cursor, Zed…)
  ${teal("agents")}                       Show detected coding agents and install hints
  ${teal("config")} [get|set|path]        View or change preferences
  ${teal("install")} [--from <path>]      Copy memar to ~/.memar/bin and add it to PATH
  ${teal("uninstall")}                    Remove the installed binary and PATH entry
  ${teal("doctor")}                       Check runtimes, agents, PATH and configuration

${bold("Options")}
  -h, --help                      Show this help (or: memar help <command>)
  -v, --version                   Show the version

${bold("Environment")}
  MEMAR_HOME     Override the data folder (default: ~/.memar)
  MEMAR_AUTHOR   Default author name (overrides config author)
  NO_COLOR       Disable colored output

${bold("Examples")}
  memar new typescript-bun-cli my-app
  memar new python-fastapi ./services/billing --set description="Billing API" --agent=opencode
  memar new rust-cli ./tools/invoice --agent --set description="Invoice CLI"
  memar preview rust-cli invoice-tool
  memar templates add ./blueprints/team-service.yaml
  memar web --port 4310

Run ${teal("memar help <command>")} for options and examples of a command.`;
}

const HELP: Record<string, () => string> = {
  new: () => `${heading("memar new")} — scaffold a project

${bold("Usage")}
  memar new [blueprint] [folder] [options]

${bold("Arguments")}
  blueprint    Blueprint id, name or language. Omit in a terminal to pick from a list.
  folder       Target folder; its folder name becomes the project name.
               Omit in a terminal to choose a parent folder and project name.

${bold("Options")}
${optionsBlock([
  ["-y, --yes", "Accept defaults and never prompt (folder is required)"],
  ["--set k=v", "Set a blueprint variable (repeatable)"],
  ["--author <name>", "Author used for licenses and the AGENTS.md context"],
  ["--into", "Add files into a non-empty folder; existing files are kept"],
  ["--no-meta", "Omit generated AGENTS.md and .memar/manifest.json"],
  ["--dry-run", "Check the destination and list file actions without writing"],
  ["--force", "Overwrite conflicting files (implies --into)"],
  ["--agent[=<id>]", "Launch a coding agent attached to this terminal afterwards;"],
  ["", "no value uses the configured agent (pass =auto for auto-selection)"],
  ["--no-agent", "Never launch an agent"],
  ["--editor[=<id>]", "Open the generated project in a code editor afterwards"],
  ["--run-after", "Run setup commands from a trusted blueprint"],
  ["--no-run-after", "Skip offering to run post-scaffold commands"],
  ["--json", "Print the plan and result as JSON (non-interactive)"],
  ["-h, --help", "Show this help"],
])}

${bold("Variables")}
  Without -y or --set, you are prompted for each blueprint variable with its default.
  Built-ins you can use in templates: name, slug, snake, pascal, camel, title, author,
  year, date, and packagePath (for a user variable named "package").

${bold("Agent launching")}
  An attached agent needs an interactive terminal, so it is only launched when you
  pass --agent[=<id>] or accept the launch prompt. -y and --json never prompt or launch.

${bold("Examples")}
  memar new
  memar new typescript-bun-library ./packages/ledger
  memar new go-http-service ./services/orders --set module=github.com/acme/orders --agent
  memar new python-package ./tools/parser -y --set description="Log parser" --json
  memar new java-maven ./billing --set package=com.acme.billing --set javaVersion=25`,

  tui: () => `${heading("memar tui")} — full-screen terminal studio (OpenTUI)

${bold("Usage")}
  memar tui [blueprint]
  memar tui --check  # Verify the native terminal library

${bold("Keys")}
  ↑/↓ or j/k    Move through blueprints, variables and actions
  Enter         Choose a blueprint / continue / create
  Tab           Move between fields and buttons (Shift+Tab goes back)
  Space         Toggle switches and selected options
  /             Search blueprints
  Esc           Go back one step or cancel a prompt
  q             Quit (Ctrl+C quits from anywhere)

The TUI walks through three steps: pick a blueprint, shape the project (folder, name,
variables, into/force, agent toggle), then create. After creating you can launch the
agent without leaving memar; when the agent exits, memar returns to the finish screen.`,

  web: () => `${heading("memar web")} — browser studio

${bold("Usage")}
  memar web [options]

${bold("Options")}
${optionsBlock([
  ["-p, --port <n>", "Port to listen on (default: config webPort, initially 4310)"],
  ["--host <host>", "Host interface to bind (default: 127.0.0.1)"],
  ["--no-open", "Do not open the browser automatically"],
  ["-h, --help", "Show this help"],
])}

Serves a dependency-free single-page studio for browsing blueprints, previewing the
architecture tree and file contents, choosing a folder, creating projects and managing
custom blueprints. If the default port is busy, the next free port is used.`,

  list: () => `${heading("memar list")} — list blueprints

${bold("Usage")}
  memar list [--json] [--builtin] [--custom]

${bold("Options")}
${optionsBlock([
  ["--builtin", "Only built-in presets"],
  ["--custom", "Only your custom blueprints"],
  ["--json", "Print a JSON array of blueprint summaries"],
  ["-h, --help", "Show this help"],
])}

Custom blueprints are read from the templates folder shown by ${teal("memar templates path")}.
Invalid or conflicting files are reported as warnings instead of breaking the list.`,

  show: () => `${heading("memar show")} — inspect a blueprint

${bold("Usage")}
  memar show <blueprint> [--raw] [--json]

${bold("Options")}
${optionsBlock([
  ["--raw", "Print the blueprint's original YAML/JSON source"],
  ["--json", "Print the full blueprint object and summary as JSON"],
  ["-h, --help", "Show this help"],
])}

The blueprint can be referenced by id, display name, language or category.`,

  preview: () => `${heading("memar preview")} — render a project in memory

${bold("Usage")}
  memar preview <blueprint> [name] [options]

${bold("Options")}
${optionsBlock([
  ["--set k=v", "Set a blueprint variable (repeatable)"],
  ["--author <name>", "Author used for licenses and the AGENTS.md context"],
  ["--json", "Print the complete plan (paths, contents, vars) as JSON"],
  ["--files", "Also print the rendered files to stdout"],
  ["-h, --help", "Show this help"],
])}

Renders every path and file with the resolved variables, then prints the resolved
variables, architecture tree, file map and next steps. Nothing is written to disk.
The project name defaults to the blueprint id when omitted.`,

  templates: () => `${heading("memar templates")} — manage custom blueprints

${bold("Usage")}
  memar templates path
  memar templates add <file> [--force] [--json]
  memar templates remove <id> [--json]
  memar templates validate <file> [--name <project>] [--json]
  memar templates export <id> [output] [--force]

${bold("Where blueprints live")}
  User blueprints are YAML or JSON files in the templates folder. Built-in presets are
  embedded in the binary and can never be overwritten or removed.

${bold("Subcommands")}
${optionsBlock([
  ["path", "Print the templates folder path"],
  ["add <file>", "Validate and copy a YAML/JSON blueprint into the templates folder"],
  ["", "(--force replaces an existing custom blueprint with the same id)"],
  ["install <src>", "Install a plugin from a local file, folder, or HTTP(S) URL"],
  ["snapshot <dir>", "Capture an existing project folder as a reusable blueprint"],
  ["sync [id]", "Run official CLI generators once and cache their blueprints"],
  ["remove <id>", "Delete a custom blueprint (alias: rm)"],
  ["validate <file>", "Parse, render default output and report size and file count"],
  ["export <id> [out]", "Print raw source, or write it to a file (--force to overwrite)"],
])}

Use ${teal("-")} as <file> to read from stdin.

${bold("Minimal blueprint")}
  version: 1
  id: team-service
  name: Team Service
  language: TypeScript
  category: API
  description: Our house service layout
  files:
    - path: README.md
      content: |
        # {{title}}
        {{description}}`,

  tools: () => `${heading("memar tools")} — language compilers & runtimes

${bold("Usage")}
  memar tools [list] [--json]
  memar tools check <blueprint> [--json]
  memar tools install <id> [-y] [--json]

Checks whether compilers and runtimes are installed on PATH, reports their versions,
and installs missing tools from their official sources after confirmation.

${bold("Options")}
${optionsBlock([
  ["-y, --yes", "Confirm automatic installation without prompting"],
  ["--json", "Print machine-readable JSON"],
  ["-h, --help", "Show this help"],
])}`,

  editors: () => `${heading("memar editors")} — code editor detection

${bold("Usage")}
  memar editors [--json]

Detects installed code editors and IDEs on PATH (VS Code, Cursor, Windsurf, Zed,
Antigravity, JetBrains IDEs, Android Studio, Sublime Text, Neovim, Vim).`,

  agents: () => `${heading("memar agents")} — coding agent detection

${bold("Usage")}
  memar agents [--json]

Shows every coding agent Memar knows about, whether it is on PATH, where it was found
and how to install it if missing. Also prints the configured preference and which agent
would be selected.

${bold("Supported agents")}
  23 coding agents (including opencode, claude, codex, gemini, cursor-agent,
  amp, copilot, aider, goose, qwen, cline, kilocode, crush, continue, antigravity,
  amazon-q, kiro, droid, auggie, vibe, plandex, openhands, mentat).

${bold("Options")}
${optionsBlock([
  ["--json", "Print detection results and the selected agent as JSON"],
  ["-h, --help", "Show this help"],
])}`,

  config: () => `${heading("memar config")} — preferences

${bold("Usage")}
  memar config [--json]
  memar config path
  memar config get <key>
  memar config set <key> <value>

${bold("Keys")}
${optionsBlock([
  ["author", "Name used for licenses and the author variable"],
  ["defaultDirectory", "Suggested parent folder for new projects (\"\" = home)"],
  ["agent", "Preferred agent id, a custom command, or \"auto\""],
  ["editor", "Preferred editor id, a custom command, or \"auto\""],
  ["launchAgent", "Offer to launch an agent by default (true/false)"],
  ["webPort", "Default port for memar web (1-65535)"],
  ["defaultMode", "Startup mode: ask, tui, or web"],
  ["defaultBlueprint", "Pinned default blueprint id (\"-\" = auto after 3 builds)"],
])}

${bold("Examples")}
  memar config set author "Ada Lovelace"
  memar config set defaultDirectory ~/Projects
  memar config set agent claude
  memar config set launchAgent false

The config file lives at ~/.memar/config.json (override the folder with MEMAR_HOME).`,

  install: () => `${heading("memar install")} — put memar on your PATH

${bold("Usage")}
  memar install [--from <path>] [--no-path] [--json]

Copies the compiled memar binary to ~/.memar/bin and adds that folder to your user PATH.
On Windows this updates the user Path environment variable; on macOS and Linux it adds
a marked block to ~/.bashrc, ~/.zshrc and (if configured) fish.

${bold("Options")}
${optionsBlock([
  ["--from <path>", "Install a specific compiled binary instead of the running one"],
  ["--no-path", "Copy the binary but leave PATH untouched"],
  ["--json", "Print the result as JSON"],
  ["-h, --help", "Show this help"],
])}

Running from source (bun run ...) is refused unless --from points at a compiled binary;
build one first with "bun run build".`,

  uninstall: () => `${heading("memar uninstall")} — remove the installed binary

${bold("Usage")}
  memar uninstall [--json]

Removes ~/.memar/bin/memar(.exe) and its PATH entry. Your config and custom blueprints
in ~/.memar are kept. On Windows, if you run this from the installed memar.exe itself,
deletion finishes from a short-lived background shell right after the process exits.`,

  doctor: () => `${heading("memar doctor")} — environment check

${bold("Usage")}
  memar doctor [--json]

Checks the memar version and runtime, data folder, config, custom blueprint issues,
installed binary and PATH visibility, default projects folder, available secure web
port setting, detected coding agents and common language runtimes on PATH.`,

  mcp: () => `${heading("memar mcp")} — dual-era MCP server over stdio

${bold("Usage")}
  memar mcp

Starts a zero-dependency Model Context Protocol (MCP) server over newline-delimited
JSON-RPC 2.0 on stdio. Supports both the stateless 2026-07-28 era (server/discover,
per-request _meta, resultType) and handshake clients (2025-11-25 through 2024-11-05).

Run ${teal("memar docs mcp")} for client config snippets (Claude Code, Cursor, VS Code,
Zed, Codex CLI, OpenCode, Gemini CLI, Antigravity).`,

  docs: () => `${heading("memar docs")} — built-in documentation reader

${bold("Usage")}
  memar docs [topic] [--raw] [--json]

Lists built-in documentation pages from docs/, or renders a topic directly in the
terminal. The same guides are rendered inside the Web Studio (Docs tab) and TUI (?).`,

  help: () => `${heading("memar help")} — command help

${bold("Usage")}
  memar help [command]

Prints the main help, or detailed help for a command such as ${teal("new")}, ${teal("web")} or ${teal("templates")}.`,
};

export const HELP_TOPICS = Object.keys(HELP);

export function helpFor(topic: string): string | undefined {
  const key = topic.trim().toLowerCase();
  return HELP[key]?.();
}

export function commandHelp(key: keyof typeof HELP | string): string {
  return helpFor(key) ?? mainHelp();
}
