# Getting Started

**Memar** (`معمار`) is a local project scaffolding tool with a **CLI**, an **OpenTUI terminal studio**, a **zero-framework web studio**, and a **dual-era MCP server** for AI coding agents.

## Install

### Standalone binary (recommended)

**macOS / Linux:**

```sh
curl -fsSL https://github.com/VenuroM/memar/releases/latest/download/install.sh | sh
```

**Windows (PowerShell):**

```powershell
irm https://github.com/VenuroM/memar/releases/latest/download/install.ps1 | iex
```

Both installers verify SHA-256 checksums, install to `~/.memar/bin`, and add that folder to your `PATH` automatically.

### From source (Bun 1.3.14+)

```sh
bun install
bun run src/cli.ts
```

## Choose your workflow

Run `memar` with no arguments to pick a mode using `↑`/`↓`:

- **Terminal Studio (`memar tui`)** — keyboard-first UI with live file tree, folder picker (`Ctrl+O`), visual blueprint builder (`n` / `e` / `d`), and in-app docs (`?`).
- **Web Studio (`memar web`)** — visual 3-step creation wizard, no-code blueprint & variable builder, plugin installer, toolchain/cache manager, and rendered docs. Press `Ctrl+K` to jump anywhere.
- **Quick Create (`memar new`)** — interactive or scriptable CLI (`-y`, `--set`, `--json`).

Pin a default launch mode anytime:

```sh
memar config set defaultMode web   # ask | tui | web
```

## Your first project

```sh
memar preview typescript-bun-api orders-api
memar new typescript-bun-api ./orders-api --run-after --editor=vscode
```

Every created project includes:

- `AGENTS.md` — concise architecture brief for coding agents
- `.memar/manifest.json` — structured record of blueprint, variables, files, and commands

After building the same blueprint 3 times, Memar offers to pin it as your default (`memar config set defaultBlueprint <id>`).
