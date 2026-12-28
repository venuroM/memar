# Getting Started

**Memar** (`معمار`) is a local project scaffolding tool with a **CLI**, an **OpenTUI terminal studio**, a **zero-framework web studio**, and a **local MCP server** for AI coding agents.

## Install

### Prebuilt binaries (recommended)

Download from [GitHub Releases](https://github.com/venuroM/memar/releases/latest). Memar itself requires no separately installed Bun or Node.js runtime.

| Platform | Native installer | Portable archive |
| --- | --- | --- |
| Windows x64 | `memar-windows-x64.msi` | `memar-windows-x64.zip` |
| Debian/Ubuntu x64 | `memar-linux-x64.deb` | `memar-linux-x64.tar.gz` |
| Debian/Ubuntu ARM64 | `memar-linux-arm64.deb` | `memar-linux-arm64.tar.gz` |
| macOS Intel | `memar-darwin-x64.pkg` | `memar-darwin-x64.tar.gz` |
| macOS Apple Silicon | `memar-darwin-arm64.pkg` | `memar-darwin-arm64.tar.gz` |

- **Windows:** open the x64 MSI, choose an installation folder (default `C:\Program Files\Memar`), and approve installation. Open a new terminal and run `where.exe memar` to see which copy runs first. Uninstall using Installed Apps.
- **Debian/Ubuntu:** run `sudo apt install ./memar-linux-x64.deb` (use arm64 on ARM64). Uninstall with `sudo apt remove memar`.
- **macOS:** open the matching PKG or run `sudo installer -pkg ./memar-darwin-arm64.pkg -target /`. Uninstall with `sudo /usr/local/share/memar/uninstall.sh`.
- **Portable:** extract the archive and run the executable, or run `./memar install` (Windows: `.\memar.exe install`) for a user-local installation. Remove that installation with `memar uninstall`.

Install the newer package of the same type to upgrade; don't mix native and per-user installations. Native packages preserve user settings on uninstall. The native assets are unsigned/not notarized until signing credentials are configured: Windows SmartScreen or macOS Gatekeeper may require approval. Verify the published SHA-256 digest before installation. Linux builds target glibc (not musl/Alpine). The DEB packages conservatively require glibc 2.35 for x64 and 2.39 for ARM64, matching the tested runner generations. Windows ARM64 does not have a native package; x64 emulation is not tested. Compatibility on older OS versions is not guaranteed.

**Verify:** open a fresh terminal and run `memar --version`, `memar --help`, and `memar tui --check`.

### User-local installation scripts

Installers download the portable archive, verify its SHA-256, install into `~/.memar/bin`, and update PATH without admin access.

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

Unless you pass `--no-meta`, each project includes:

- `AGENTS.md` — concise architecture brief for coding agents
- `.memar/manifest.json` — structured record of blueprint, variables, files, and commands

After building the same blueprint 3 times, Memar offers to pin it as your default (`memar config set defaultBlueprint <id>`).
