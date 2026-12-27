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
- `--force` — overwrite conflicting paths without deleting unrelated files
- `--run-after` / `--no-run-after` — run or skip safe post-scaffold commands
- `--editor[=<id>]` — open the generated project in a detected editor
- `--agent[=<id>]` — launch a verified coding agent attached in the folder
- `--json` — emit structured JSON output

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
