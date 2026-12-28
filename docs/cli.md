# CLI Reference

```text
memar                              Interactive mode selector (TUI / Web / CLI)
memar new [blueprint] [folder]     Scaffold a project
memar tui [blueprint]              Open the OpenTUI terminal studio
memar web [--port N] [--host H]    Open the browser studio
memar mcp                          Start the stdio MCP server
memar docs [topic]                 Render documentation in the terminal
memar list                         List built-in and custom blueprints
memar show <blueprint>             Inspect metadata, variables, files, commands
memar preview <blueprint> [name]   Dry-run render without writing files
memar tools [list|check|install]   Inspect or install compilers/runtimes
memar editors [--json]             List detected code editors
memar agents [--json]              List verified CLI agents & AI editors
memar templates <subcommand>       path | add | install | snapshot | validate | export | remove | sync
memar config [get|set|path]        View or change preferences
memar doctor                       Check runtimes, agents, PATH, and config
memar install [--from <path>]      Install binary to ~/.memar/bin
memar uninstall                    Remove installed binary and PATH entry
```

## Key flags for `memar new`

- `-y, --yes` — non-interactive defaults (requires `folder`)
- `--set key=value` — override a blueprint variable (repeatable)
- `--author <name>` — override author for this project
- `--into` — write into a non-empty folder, keeping existing files
- `--no-meta` - omit generated AGENTS.md and .memar/manifest.json. Files explicitly defined in the blueprint are kept.
- `--dry-run` - check the real destination without writing files or recording usage. Supply the blueprint and folder. Combine with `--into` or `--force` to inspect conflicts.
- `--force` — overwrite conflicting paths without deleting unrelated files
- `--run-after` / `--no-run-after` — run or skip setup commands from trusted blueprints. Explicit `auto: false` excludes a step. A failed setup returns a nonzero exit status.
- `--editor[=<id>]` — open the generated project in a detected editor
- `--agent[=<id>]` — launch a verified coding agent attached in the folder
- `--json` — emit structured JSON output

### Review a destination

```sh
memar new rust-cli ./invoice-tool --into --dry-run
memar new rust-cli ./invoice-tool --force --dry-run --json
```

Each file reports `create`, `skip` or `overwrite`. The byte total excludes skipped files. Memar checks for blocking folders, files and symbolic links before writing. A later disk error can still interrupt creation. Dry runs cannot launch editors, agents or setup commands. JSON mode also rejects these launch flags.

## Configuration keys (`~/.memar/config.json`)

| Key | Purpose |
| --- | --- |
| `author` | Default `{{author}}` value |
| `defaultDirectory` | Suggested parent folder (`""` = home folder) |
| `agent` | Preferred agent id, custom command, or `"auto"` |
| `editor` | Preferred editor id, custom command, or `"auto"` |
| `launchAgent` | Offer to launch an agent after creation |
| `webPort` | Default port for `memar web` (`1–65535`) |
| `defaultMode` | `ask`, `tui`, or `web` |
| `defaultBlueprint` | Pinned default id (`"-"` resets to auto-suggest) |

Environment variables: `MEMAR_HOME`, `MEMAR_AUTHOR`, `NO_COLOR`.
