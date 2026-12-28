<div align="center">
  <img src="docs/logo.svg" alt="Memar logo" width="88" height="88" />
  <h1>Memar</h1>
  <p><strong>Architecture-first project scaffolding powered by Bun and TypeScript.</strong></p>
  <p>
    <a href="https://github.com/venuroM/memar/actions/workflows/ci.yml"><img src="https://github.com/venuroM/memar/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/venuroM/memar/releases"><img src="https://img.shields.io/github/v/release/venuroM/memar?color=19a79b" alt="Release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-e6a83c" alt="MIT License" /></a>
  </p>
</div>

Pick a blueprint, verify required compilers and runtimes, render an idiomatic folder layout with live preview, run post-scaffold setup commands, and hand the generated `AGENTS.md` context straight to your editor or coding agent.

Memar ships four interfaces over one core engine:

- **CLI** — scriptable and CI-ready (`--yes`, `--set`, `--json`)
- **Terminal Studio (TUI)** — full-screen OpenTUI workspace with live tree preview, folder picker, and visual blueprint builder
- **Web Studio** — zero-framework browser studio served directly by Bun with no frontend bundler or build step
- **MCP Server** — built-in stdio Model Context Protocol server (`memar mcp`) for AI coding agents

---

## Table of Contents

- [Requirements & Installation](#requirements--installation)
- [Quick Start](#quick-start)
- [Web Studio Walkthrough](#web-studio-walkthrough)
- [Interfaces](#interfaces)
- [Built-in Blueprints](#built-in-blueprints)
- [Official Generator Sync & Cache (v2)](#official-generator-sync--cache-v2)
- [Toolchains & Post-Scaffold Commands](#toolchains--post-scaffold-commands)
- [Custom Blueprints & Plugins](#custom-blueprints--plugins)
  - [Blueprint Schema](#blueprint-schema)
  - [Built-in Variables, Filters & Conditions](#built-in-variables-filters--conditions)
- [Editors & Coding Agents](#editors--coding-agents)
- [CLI Reference](#cli-reference)
- [Configuration & Environment](#configuration--environment)
- [Design Principles & Safety Guarantees](#design-principles--safety-guarantees)
- [Architecture](#architecture)
- [Development & CI](#development--ci)
- [Documentation & MCP Server](#documentation--mcp-server)
- [License](#license)

---

## Requirements & Installation

### Prebuilt binaries (recommended)

Download from [GitHub Releases](https://github.com/venuroM/memar/releases/latest). Memar itself requires no separately installed Bun or Node.js runtime.

| Platform | Native installer | Portable archive |
| --- | --- | --- |
| Windows x64 | `memar-windows-x64.msi` | `memar-windows-x64.zip` |
| Debian/Ubuntu x64 | `memar-linux-x64.deb` | `memar-linux-x64.tar.gz` |
| Debian/Ubuntu ARM64 | `memar-linux-arm64.deb` | `memar-linux-arm64.tar.gz` |
| macOS Intel | `memar-darwin-x64.pkg` | `memar-darwin-x64.tar.gz` |
| macOS Apple Silicon | `memar-darwin-arm64.pkg` | `memar-darwin-arm64.tar.gz` |

- **Windows:** double-click MSI (administrator approval), then open a new terminal. Uninstall using Installed Apps.
- **Debian/Ubuntu:** run `sudo apt install ./memar-linux-x64.deb` (use arm64 on ARM64). Uninstall with `sudo apt remove memar`.
- **macOS:** open the matching PKG or run `sudo installer -pkg ./memar-darwin-arm64.pkg -target /`. Uninstall with `sudo /usr/local/share/memar/uninstall.sh`.
- **Portable:** extract the archive and run the executable, or run `./memar install` (Windows: `.\memar.exe install`) for a user-local installation. Remove that installation with `memar uninstall`.

Install the newer package of the same type to upgrade; don't mix native and per-user installations. Native packages preserve user settings on uninstall. The native assets are unsigned/not notarized until signing credentials are configured: Windows SmartScreen or macOS Gatekeeper may require approval. Verify the published SHA-256 digest before installation. Linux builds target glibc (not musl/Alpine). The DEB packages conservatively require glibc 2.35 for x64 and 2.39 for ARM64, matching the tested runner generations. Windows ARM64 does not have a native package; x64 emulation is not tested. Compatibility on older OS versions is not guaranteed.

**Verify:** open a fresh terminal and run `memar --version`, `memar --help`, and `memar tui --check`.

### User-local installation scripts

Installers download the portable archive, verify its SHA-256, install into `~/.memar/bin`, and update PATH without admin access.

**macOS / Linux:**

```sh
curl -fsSL https://github.com/venuroM/memar/releases/latest/download/install.sh | sh
```

**Windows (PowerShell):**

```powershell
irm https://github.com/venuroM/memar/releases/latest/download/install.ps1 | iex
```

To install a specific release tag, set `MEMAR_VERSION=v1.1.3`. Set `MEMAR_NO_PATH=1` to leave your shell profiles and PATH unchanged.

### Publishing a release

Push a version tag matching `package.json` (e.g. `v1.1.3`) to build and publish. Ordinary branch pushes run CI only. Each target builds on its native runner, smoke-tests the compiled executable (`--version`, `--help`, `list`, `docs`, `tui --check`, and project scaffolding), and packages both the native installer and portable archive. Publication uses a draft and verifies all downloaded SHA-256 checksums before marking the release public.

For a test-only package build, manually run **Release & Packages** on `main` with an empty tag. To publish a new version from the default branch, enter the matching tag and select **Create a new tag after tests pass**. This never moves an existing tag. For a failed release, re-run failed jobs or dispatch using the existing tag with creation disabled. Published releases are not mutated.

The release also contains `package-manager-manifests.zip` with checksum-pinned Homebrew formula, Scoop manifest, and WinGet submission manifest. These are preparation for separate ecosystem publication, not claims that the package is registered. See [distribution guide](packaging/README.md).

### Run from source

Requires [Bun](https://bun.sh) 1.3.14 or newer (CI uses 1.4.5).

```sh
git clone https://github.com/venuroM/memar.git
cd memar
bun install
bun run src/cli.ts
```

### Compile a standalone binary locally

```sh
bun run build
./dist/memar install        # Windows: .\dist\memar.exe install
```

`bun run build` compiles `./src/cli.ts` with `--compile --minify` into `dist/memar` (`dist/memar.exe` on Windows). It also accepts `--target=<bun-target>` and `--outfile=<path>`. `memar install` copies the binary into `~/.memar/bin` and adds that directory to your `PATH`. Run `memar uninstall` to reverse it.

### Dependencies

Memar declares **4 runtime dependencies** in `package.json`:

| Package | Purpose |
| --- | --- |
| `yaml` | Strict YAML parsing with duplicate-key errors and accurate line locations |
| `react`, `@opentui/core`, `@opentui/react` | Lazily loaded only when `memar tui` runs |

The Web Studio uses plain HTML, CSS, and ES2020 JavaScript embedded into the compiled binary.

---

## Quick Start

For a first project, try the static website template. Serve it over HTTP to enable JavaScript modules. With Bun installed, run the following commands.

```sh
memar new web-static ./hello-memar --dry-run
memar new web-static ./hello-memar -y
cd hello-memar
bunx serve .
```

Use `--no-meta` to omit generated agent metadata. Inspect changes to existing folders with `--into --dry-run` or `--force --dry-run`. Only run setup commands from trusted blueprints. They execute in your shell with your permissions.


Launch the interactive selector with no arguments:

```sh
memar
```

Use `↑`/`↓` to choose **Terminal Studio (TUI)**, **Web Studio (Browser)**, or **Quick Create (CLI)**. Pin your preference with:

```sh
memar config set defaultMode tui   # ask | tui | web
```

Common one-liners:

```sh
# Preview what a blueprint would generate without writing any files
memar preview go-http-service orders-api

# Guided scaffolding in the terminal
memar new

# Non-interactive scaffolding with variable overrides and JSON output
memar new python-package ./tools/log-parser -y \
  --set description="Structured log parser" \
  --json

# Scaffold, run trusted setup commands, and open in VS Code
memar new typescript-bun-cli ./apps/billing --run-after --editor=vscode

# Scaffold and hand off immediately to a detected coding agent
memar new rust-cli ./tools/invoice --agent=opencode
```

---

## Web Studio Walkthrough

End-to-end flow of scaffolding a project (`orders-api` from `typescript-bun-api`), authoring custom blueprints, verifying toolchains/cache, and configuring editors and coding agents:

### 1. Choose a blueprint
Filter by language or custom plugins, search instantly, or click any card to advance straight to configuration.

![Memar Web Studio — Step 1: Choose a blueprint](docs/screenshots/01-create-blueprints.png)

### 2. Configure the project
Verify required toolchains up front, set the project name and target folder (with live resolved path preview), and fill in blueprint variables.

![Memar Web Studio — Step 2: Configure project](docs/screenshots/02-create-configure.png)

### 3. Preview generated files
Inspect the complete rendered folder tree and every generated file (including `AGENTS.md` and `.memar/manifest.json`) before anything is written to disk.

![Memar Web Studio — Step 3: File tree and code preview](docs/screenshots/03-create-preview.png)

### 4. Created — run commands & open immediately
Review setup commands before running them (common development servers are detected by name), open the generated project in any detected editor, or launch a verified coding agent.

![Memar Web Studio — Step 4: Project created modal](docs/screenshots/04-create-done.png)

### Visual Blueprint Builder
Build reusable blueprints without writing YAML: manage folders and files in a unified explorer, insert built-in or custom `{{var}}` tokens, capture existing folders via **From folder**, or import plugin files/folders/URLs.

![Memar Web Studio — Visual Blueprint Builder](docs/screenshots/05-blueprint-builder.png)

### Tools & Official Generator Cache (v2)
Inspect detected compilers/runtimes, install missing ones from official sources with explicit confirmation, and manage SHA-256 verified upstream generator caches.

![Memar Web Studio — Tools and generator cache](docs/screenshots/06-tools-cache.png)

### Settings & Environment Detection
Configure defaults, startup mode, preferred code editor, and coding agent. Memar automatically detects installed editors and CLI coding agents on your system.

![Memar Web Studio — Settings](docs/screenshots/07-settings.png)

---

## Interfaces

### CLI
Best for automation, repeatable templates, and CI. Every query and scaffolding command supports `--json`.

### Terminal Studio (`memar tui [blueprint]`)
Keyboard-first full-screen studio built with OpenTUI:

- Live ASCII file-tree preview that updates as you type
- Interactive directory picker (`Ctrl+O` on the location field)
- Visual no-code blueprint builder (`n` new, `e` edit/remix, `d` delete custom blueprints) with 4 tabs (`Basics`, `Structure`, `Options`, `Commands`) and real-time YAML preview
- Post-creation actions: open in detected editor, launch coding agent, run setup commands, install missing toolchain, or pin as default blueprint

### Web Studio (`memar web [--port 4310] [--host 127.0.0.1]`)
Single-purpose pages backed by a local Bun HTTP API:

| Tab | Shortcut | Responsibility |
| --- | --- | --- |
| **Create** | `Alt+1` | 3-step wizard (`Choose blueprint` → `Configure` → `Preview & create`) with quick-start bar, language filters, and one-click advance |
| **Blueprints** | `Alt+2` | No-code visual builder (unified file-manager explorer, variable preset chips, auto-derived keys, live validation, optional YAML view) and plugin importer (local file, folder, or URL) |
| **Tools** | `Alt+3` | Toolchain readiness/installers and official generator cache dashboard (health badges, SHA-256 checksum info, sync all, prune corrupted, clear cache) |
| **Docs** | `Alt+4` | Built-in searchable documentation rendered directly from `docs/*.md` |
| **Settings** | `Alt+5` | Author, projects folder, startup mode, default blueprint, preferred editor, preferred coding agent, CLI/PATH status |

Press `Ctrl+K` (`Cmd+K` on macOS) anywhere in the Web Studio to open the command palette and jump directly to a page, blueprint, or action.

---

## Built-in Blueprints

17 presets are embedded directly in `src/presets/`:

| Language | Blueprint IDs |
| --- | --- |
| TypeScript | `typescript-bun-library`, `typescript-bun-cli`, `typescript-bun-api`, `typescript-react-vite` |
| Web | `web-static` |
| Python | `python-package`, `python-fastapi` |
| Go | `go-cli`, `go-http-service` |
| Rust | `rust-cli`, `rust-library` |
| Java | `java-maven` |
| C# | `csharp-dotnet` |
| C / C++ | `c-cmake`, `cpp-cmake` |
| Ruby | `ruby-gem` |
| Elixir | `elixir-mix` |

### Default blueprint learning

Memar records local blueprint usage counts in `~/.memar/state.json`. After 3 projects created with the same blueprint, it offers to pin that blueprint as your default and prompts whether to reuse it or choose another. Override or reset it anytime:

```sh
memar config set defaultBlueprint typescript-bun-api
memar config set defaultBlueprint -   # back to automatic suggestion
```

---

## Official Generator Sync & Cache (v2)

Instead of bundling static copies of fast-moving framework starters, Memar can execute official upstream CLIs once, capture their generated files into reusable YAML blueprints under `~/.memar/templates`, and reuse the cached snapshot instantaneously offline.

| Generator ID | Upstream Command | Required Tool |
| --- | --- | --- |
| `flutter-official` | `flutter create --no-pub <name>` | `flutter` |
| `vite-react-official` | `npm create vite@latest <name> -- --template react-ts` | `node` |
| `rust-cli-official` | `cargo init --bin --name <name>` | `rust` |
| `go-module-official` | `go mod init <name>` | `go` |
| `dotnet-console-official` | `dotnet new console -n <name> --no-restore` | `dotnet` |
| `elixir-mix-official` | `mix new <name>` | `elixir` |
| `bun-init-official` | `bun init -y` | `bun` |

```sh
memar templates sync                 # list generators, tool status, and cache health
memar templates sync <id>            # run one upstream generator and cache its blueprint
memar templates sync --all           # sync every installed uncached/outdated generator
memar templates sync --all --force   # force refresh all installed generators
memar templates sync --stats         # inspect schema version, TTL, file count, and size
memar templates sync --prune         # remove corrupted or missing cache entries
memar templates sync --clear <id>    # remove one cache entry
```

### Cache design (`~/.memar/cache-index.json`)

- **Atomic writes:** index updates write to a temp file and rename into place so crashes cannot leave partial JSON.
- **SHA-256 integrity:** each cached YAML file is hashed on write and verified on read. Tampered or missing files are flagged `corrupted` and can be cleaned with `--prune`.
- **Version & TTL drift:** entries become `outdated` when the installed toolchain version changes (`tool-updated`) or the 14-day TTL expires (`expired`).
- **Multi-case templatization:** sample names in `snake_case`, `kebab-case`, `PascalCase`, and `Title Case` are converted to placeholders, and literal `{{` sequences (such as GitHub Actions expressions) are escaped automatically.
- **v1 compatibility:** legacy flat-map cache indexes are read transparently without migration errors.

---

## Toolchains & Post-Scaffold Commands

Memar detects 14 compilers and runtimes across `PATH` and standard install locations: `bun`, `node`, `python`, `go`, `rust`, `java`, `maven`, `dotnet`, `gcc`, `gpp`, `cmake`, `ruby`, `elixir`, and `flutter`.

```sh
memar tools                      # list installed toolchains and detected versions
memar tools check <blueprint>    # verify every tool required by a blueprint
memar tools install <id>         # install from an official source (requires confirmation)
```

Installation uses only official platform package managers or vendor installers and refuses to run without explicit confirmation.

Post-scaffold `after` commands execute inside the generated project folder with missing-tool checks and timeouts. Long-running dev servers and watchers (e.g., `npm run dev`, `uvicorn --reload`, `flutter run`) are classified automatically so Memar never hangs waiting for them to exit.

---

## Custom Blueprints & Plugins

Custom blueprints are stored in `~/.memar/templates` (override with `MEMAR_HOME`). Two layouts are supported:

- Single files: `*.yaml`, `*.yml`, `*.json`
- Plugin folders containing `blueprint.yaml`, `memar.yaml`, or `template.yaml` (also `.yml` / `.json`)

Author blueprints visually in the **Web Studio** or **TUI**, or install existing plugins from a local file, folder, or HTTP(S) URL:

```sh
memar templates path
memar templates add ./team-service.yaml
memar templates install ./my-plugin-folder
memar templates install https://example.com/blueprint.yaml
memar templates snapshot ./my-existing-app   # capture any folder into a reusable blueprint
memar templates validate ./team-service.yaml --name demo-app
memar templates export <id> [out]
memar templates remove <id>
```

### Blueprint Schema

```yaml
version: 1
id: team-node-api
name: Team Node API
language: TypeScript
runtime: Node
category: API
description: Internal HTTP API service.
tags: [api, node]
requires:
  - node
vars:
  - key: description
    label: Description
    type: string
    default: "{{title}} service."
    placeholder: One-line summary
  - key: license
    label: License
    type: select
    options: [MIT, Apache-2.0, Proprietary]
    default: MIT
  - key: withDocker
    label: Include Dockerfile
    type: boolean
    default: false
    description: Add a production multi-stage Dockerfile.
directories:
  - path: src
    summary: Application source code
files:
  - path: package.json
    summary: Node package manifest
    content: |
      {
        "name": "{{slug}}",
        "description": "{{description}}",
        "license": "{{license}}"
      }
  - path: Dockerfile
    when: withDocker
    content: |
      FROM node:22-alpine
      WORKDIR /app
      COPY . .
      CMD ["node", "src/index.js"]
after:
  - run: npm install
    label: Install dependencies
    auto: true
  - npm test
  - npm run dev
```

`after` accepts both simple strings (`- npm install`) and structured objects (`run`, `label`, `when`, `auto`).

### Built-in Variables, Filters & Conditions

**Built-in variables** available in every blueprint:

| Variable | Example for `"My App"` |
| --- | --- |
| `{{name}}` | `My App` |
| `{{slug}}` | `my-app` |
| `{{snake}}` | `my_app` |
| `{{pascal}}` | `MyApp` |
| `{{camel}}` | `myApp` |
| `{{title}}` | `My App` |
| `{{author}}` | Configured author (fallback: `Your Name`) |
| `{{year}}` | Current 4-digit year |
| `{{date}}` | Local date (`YYYY-MM-DD`) |
| `{{packagePath}}` | Slash-separated path derived from a `package` variable, or `slug` |

**Supported variable types:** `string`, `text`, `boolean`, `select` (with optional `description`, `placeholder`, `required`, and `default`).

**Output filters** include `json`, `toml`, `ruby` and `elixir` for quoted string literals, `markup` for HTML/XML text and quoted attributes, and `line` for single-line comments.

**Pipe filters:** `kebab` / `slug`, `snake`, `pascal`, `camel`, `title`, `upper`, `lower`, `trim`. Example: `{{name | trim | snake}}`.

**Escaping:**
- `\{{` outputs a literal `{{`.
- `${{ ... }}` passes through untouched so GitHub Actions workflows and similar syntaxes work without escaping.

**`when` condition expressions** (supported on directories, files, and `after` steps):
- Operators: `||`, `&&`, `==`, `!=`, `!`, `(` `)`
- Literals: booleans, strings, numbers, `null`, and variable identifiers
- Example: `withDocker && license != "Proprietary"`

---

## Editors & Coding Agents

Every scaffolded project receives:

- `AGENTS.md` — concise project brief describing the architecture, files, variables, and commands.
- `.memar/manifest.json` — machine-readable metadata about how the project was created.

Memar scans `PATH` and standard platform install directories (Windows `%LOCALAPPDATA%\Programs`, `%APPDATA%`, macOS `/Applications`, Linux `~/.local/bin`, `/opt/homebrew/bin`, etc.):

- **15 code editors:** VS Code, Cursor, Windsurf, Zed, Antigravity, WebStorm, IntelliJ IDEA, PyCharm, GoLand, RustRover, Rider, Android Studio, Sublime Text, Neovim, Vim.
- **23 CLI coding agents:** OpenCode, Claude Code, Codex CLI, Gemini CLI, Cursor Agent, Amp, GitHub Copilot CLI, Aider, Goose, Qwen Code, Cline CLI, Kilo Code, Crush, Continue CLI, Antigravity CLI, Amazon Q Developer CLI, Kiro CLI, Factory Droid, Auggie, Mistral Vibe, Plandex, OpenHands CLI, Mentat.

```sh
memar editors [--json]
memar agents [--json]
memar config set editor <id|auto|command>
memar config set agent <id|auto|command>
```

---

## CLI Reference

```text
memar                              Interactive launcher (TUI / Web / Quick Create)
memar new [blueprint] [folder]     Scaffold a project
memar tui [blueprint]              Open the OpenTUI terminal studio
memar web [--port N] [--host H]    Open the browser studio
memar mcp                          Run the MCP server over stdio
memar docs [topic]                 Read built-in documentation
memar list                         List built-in and custom blueprints
memar show <blueprint>             Inspect metadata, variables, files, and commands
memar preview <blueprint> [name]   Dry-run render without writing files
memar tools [list|check|install]   Inspect toolchains and install missing ones
memar editors [--json]             List detected code editors
memar agents [--json]              List detected CLI coding agents
memar templates <subcommand>       path | add | install | snapshot | remove | validate | export | sync
memar config [get|set|path]        Inspect or modify preferences
memar doctor                       Check runtimes, agents, PATH, and config
memar install [--from <path>]      Install binary into ~/.memar/bin
memar uninstall                    Remove installed binary and PATH entry
```

### `memar new` flags

| Flag | Description |
| --- | --- |
| `-y, --yes` | Non-interactive defaults (requires `folder`) |
| `--set k=v` | Set a blueprint variable (repeatable) |
| `--author <name>` | Override author for this scaffold |
| `--into` | Write into a non-empty folder, keeping existing files |
| `--force` | Overwrite conflicting files (implies `--into`; never deletes unrelated files) |
| `--agent[=<id>]` | Launch a coding agent attached after creation |
| `--no-agent` | Never launch an agent |
| `--editor[=<id>]` | Open the generated project in a detected editor |
| `--run-after` | Run non-server post-scaffold commands automatically |
| `--no-run-after` | Skip prompting to run post-scaffold commands |
| `--json` | Emit structured JSON output |

Run `memar help <command>` for full command-specific usage and examples.

---

## Configuration & Environment

Settings are stored in `~/.memar/config.json`:

| Key | Description |
| --- | --- |
| `author` | Default value for `{{author}}` |
| `defaultDirectory` | Suggested parent folder for new projects (`""` = home folder) |
| `agent` | Preferred coding agent id, custom command, or `"auto"` |
| `editor` | Preferred editor id, custom command, or `"auto"` |
| `launchAgent` | Offer to launch a coding agent after scaffolding (`true` / `false`) |
| `webPort` | Default port for `memar web` (`1–65535`) |
| `defaultMode` | Default launch mode for `memar`: `ask`, `tui`, or `web` |
| `defaultBlueprint` | Pinned default blueprint id (`"-"` resets to automatic suggestion) |

### Environment variables

| Variable | Effect |
| --- | --- |
| `MEMAR_HOME` | Override the data directory (default: `~/.memar`) |
| `MEMAR_AUTHOR` | Override the default author name |
| `MEMAR_CACHE_TTL_DAYS` | Override official generator cache freshness TTL in days (default: `14`) |
| `NO_COLOR` | Disable ANSI colors in CLI output |

---

## Design Principles & Safety Guarantees

- **Non-destructive scaffolding:** writing into a non-empty folder fails with `TARGET_NOT_EMPTY` unless `--into` or `--force` is passed. Even `--force` only overwrites conflicting files and never deletes unrelated files.
- **Explicit consent for system changes:** toolchain installers refuse to execute without explicit user confirmation and only invoke official sources.
- **Strict validation before write:** duplicate YAML keys, unknown variables, invalid identifiers, and Windows reserved device names (`CON`, `PRN`, etc.) fail before anything touches disk.
- **One core, four interfaces:** business logic lives strictly in `src/core/`; CLI, TUI, Web Studio and MCP are thin frontends over the same typed modules and `MemarError` codes.

---

## Architecture

```text
src/
├─ cli/          Argument parser, arrow-key prompts, help text, subcommands
├─ core/         Scaffolding engine, YAML parser, renderer & condition evaluator,
│                variables, toolchain detector/installer, command runner,
│                generator cache v2, agent & editor detection, plugin registry,
│                config, state, structured errors
├─ presets/      17 embedded built-in YAML blueprints
├─ tui/          OpenTUI (React) terminal studio (lazy-loaded)
└─ web/          Bun HTTP API + plain HTML/CSS/JS studio (no bundler)
docs/            Built-in Markdown guides, logo.svg, and screenshots
packaging/       Windows WiX MSI definition, MIT RTF license, macOS uninstall script
scripts/         build.ts, package.py, release-assets.py, install.sh, install.ps1, check-presets.ts, smoke-web.ts
tests/           Unit and integration suite (bun test)
```

---

## Development & CI

```sh
bun run typecheck                 # strict tsc --noEmit
bun test                          # unit and integration tests
bun run scripts/check-presets.ts  # plan all 17 built-in blueprints
bun run scripts/smoke-web.ts      # end-to-end Web Studio HTTP & asset smoke tests
```

GitHub Actions runs CI on pull requests and pushes to `main` or `master`, including a Windows user PATH check. The release workflow builds and tests all five native targets on version tags or manual dispatch. See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines on adding blueprints, plugins, editors, or coding agents.

## Documentation & MCP Server

Full guides live in [`docs/`](./docs/) and are rendered everywhere — in the **Web Studio (`Docs` tab, `Alt+4`)**, in the **TUI (`?`)**, and in the **CLI (`memar docs [topic]`)**.

- [Getting Started](./docs/getting-started.md)
- [Blueprints & Plugins](./docs/blueprints.md)
- [MCP Server Guide](./docs/mcp.md) — connect Memar (`memar mcp`) to Claude Code, Cursor, VS Code Copilot, Zed, Codex CLI, OpenCode, Gemini CLI, and Antigravity
- [CLI Reference](./docs/cli.md)
- [Toolchains, Cache & Detection](./docs/tools-and-cache.md)

`memar mcp` implements **dual-era Model Context Protocol** over `stdio`: both the stateless `2026-07-28` specification (`server/discover`, per-request `_meta`, `resultType`, `-32022` version errors) and legacy handshake clients (`2025-11-25` through `2024-11-05`).

## License

[MIT](./LICENSE)
