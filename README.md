<div align="center">
  <img src="docs/logo.svg" alt="Memar logo" width="88" height="88" />
  <h1>Memar</h1>
  <p><strong>Preview a project before you create it.</strong></p>
  <p>
    <a href="https://github.com/venuroM/memar/actions/workflows/ci.yml"><img src="https://github.com/venuroM/memar/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/venuroM/memar/releases"><img src="https://img.shields.io/github/v/release/venuroM/memar?color=19a79b" alt="Release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-e6a83c" alt="MIT License" /></a>
  </p>
  <p><a href="https://github.com/venuroM/memar/releases/latest">Download</a> · <a href="docs/getting-started.md">Getting started</a> · <a href="docs/blueprints.md">Build a blueprint</a> · <a href="docs/mcp.md">Connect an agent</a></p>
</div>

Memar turns reusable blueprints into project folders. Pick a starter, review the generated files and setup commands, then create the project from your terminal, browser or MCP client.

![Web Studio showing the file tree and source preview for an orders API](docs/screenshots/03-create-preview.png)

## Install

[Download the latest release](https://github.com/venuroM/memar/releases/latest) for Windows, macOS or Linux. The binaries include the runtime. Individual projects may need their own [toolchains](docs/tools-and-cache.md).

| Platform | Installer | Portable |
| --- | --- | --- |
| Windows x64 | [MSI](https://github.com/venuroM/memar/releases/latest/download/memar-windows-x64.msi) | ZIP |
| macOS | [Apple silicon](https://github.com/venuroM/memar/releases/latest/download/memar-darwin-arm64.pkg) · [Intel](https://github.com/venuroM/memar/releases/latest/download/memar-darwin-x64.pkg) | tar.gz |
| Debian / Ubuntu | [x64](https://github.com/venuroM/memar/releases/latest/download/memar-linux-x64.deb) · [ARM64](https://github.com/venuroM/memar/releases/latest/download/memar-linux-arm64.deb) | tar.gz |

Native installers are unsigned and macOS packages are not notarized. Check [SHA256SUMS.txt](https://github.com/venuroM/memar/releases/latest/download/SHA256SUMS.txt) before installing. See [installation options](docs/getting-started.md#install) for per-user scripts and uninstall instructions.

## Create your first project

Open a new terminal. The first command previews the files without writing them. The second creates a static site in a new folder.

~~~sh
memar new web-static ./hello-memar --dry-run
memar new web-static ./hello-memar -y
~~~

Run `memar web` to explore visually or `memar tui` to stay in the terminal.

<details>
<summary>Explore Web Studio in six more screenshots</summary>

![Memar Web Studio — Step 1: Choose a blueprint](docs/screenshots/01-create-blueprints.png)

![Memar Web Studio — Step 2: Configure project](docs/screenshots/02-create-configure.png)

![Memar Web Studio — Step 4: Project created modal](docs/screenshots/04-create-done.png)

![Memar Web Studio — Visual Blueprint Builder](docs/screenshots/05-blueprint-builder.png)

![Memar Web Studio — Tools and generator cache](docs/screenshots/06-tools-cache.png)

![Memar Web Studio — Settings](docs/screenshots/07-settings.png)

</details>

## Reuse your own project structure

Turn an existing folder into a blueprint with `memar templates snapshot ./my-app`. Edit the template in Web Studio or [write YAML](docs/blueprints.md) to parameterize names, optional files and setup commands. Review imported templates before running their commands.

Memar includes 17 [built-in blueprints](src/presets). Try a Go service or list the available starters.

~~~sh
memar preview go-http-service orders-api
memar list
~~~

By default, each project includes an `AGENTS.md` architecture guide and a `.memar/manifest.json` record of the generated files. Use `--no-meta` to omit both.

## Documentation

- [CLI commands and configuration](docs/cli.md)
- [Blueprints, plugins and variables](docs/blueprints.md)
- [Toolchains and generator cache](docs/tools-and-cache.md)
- [MCP setup for coding agents](docs/mcp.md)

## Development

With [Bun](https://bun.sh) 1.3.14 or newer, run these commands from the repository root.

~~~sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
~~~

[Contributing](CONTRIBUTING.md) · [Packaging and releases](packaging/README.md) · [MIT license](LICENSE)
