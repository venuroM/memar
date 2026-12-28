# MCP Server Guide

Run Memar as a local MCP server over standard input and output.

```sh
memar mcp
```

The command waits for a client to send newline-delimited JSON-RPC messages. Configure your client to start the process. If you have several copies installed, use the full path to the executable.

## Protocol versions

- `2026-07-28` clients can call `server/discover` and send the protocol version and client capabilities in each request's `_meta`.
- Clients using `2025-11-25`, `2025-06-18`, `2025-03-26` or `2024-11-05` start with `initialize` and `notifications/initialized`.

To check the connection, list the tools and call `list_blueprints` with `{}`. Try `preview_project` with `{"blueprint":"web-static","name":"demo"}` to inspect a project without creating files.

## Client configuration

Replace `memar` with `bun` + `["run", "/path/to/memar/src/cli.ts", "mcp"]` if running from source instead of the installed binary.

### Claude Code / Cursor / Claude Desktop (`mcpServers`)

Add to `.mcp.json` (project), `~/.claude.json`, `~/.cursor/mcp.json`, or Claude Desktop config:

```json
{
  "mcpServers": {
    "memar": {
      "command": "memar",
      "args": ["mcp"]
    }
  }
}
```

Or via Claude Code CLI:

```sh
claude mcp add memar -- memar mcp
```

### VS Code (GitHub Copilot Agent Mode)

Add to `.vscode/mcp.json` or user settings:

```json
{
  "servers": {
    "memar": {
      "type": "stdio",
      "command": "memar",
      "args": ["mcp"]
    }
  }
}
```

### Zed Editor

Add to `~/.config/zed/settings.json`:

```json
{
  "context_servers": {
    "memar": {
      "command": {
        "path": "memar",
        "args": ["mcp"]
      }
    }
  }
}
```

### OpenAI Codex CLI

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.memar]
command = "memar"
args = ["mcp"]
```

### OpenCode / Gemini CLI / Antigravity

- **OpenCode (`opencode.json`):** add `"memar": { "type": "local", "command": ["memar", "mcp"] }` under `"mcp"`.
- **Gemini CLI / Antigravity:** add `"memar": { "command": "memar", "args": ["mcp"] }` under `"mcpServers"`.

## Exposed tools

| Tool | Read-only | Purpose |
| --- | --- | --- |
| `list_blueprints` | Yes | List built-in & custom blueprints with optional filters |
| `get_blueprint` | Yes | Return full schema, variables, files, and commands |
| `preview_project` | Yes | Dry-run render a project plan without touching disk |
| `create_project` | No | Scaffold a project safely (non-destructive by default) |
| `validate_blueprint` | Yes | Validate YAML/JSON blueprint source via dry-run render |
| `snapshot_folder_to_blueprint` | Conditional | Capture a local folder into a reusable YAML blueprint |
| `check_toolchains` | Yes | Check compilers/runtimes (or blueprint requirements) |
| `detect_environment` | Yes | Report detected CLI coding agents and code editors |
| `get_cache_status` | Yes | Inspect SHA-256 generator cache v2 health, TTL, and disk stats |
| `list_docs` | Yes | List built-in documentation topics |
| `read_doc` | Yes | Read any Markdown guide inside `docs/` |

Set `includeMeta` to `false` in both `preview_project` and `create_project` to omit the generated `AGENTS.md` and `.memar/manifest.json`. Files explicitly included in the blueprint are preserved.

## Resources, templates, completions & prompts

- **Resources:** `memar://cache/stats` (JSON cache health), `memar://blueprints/<id>` (YAML source), and `memar://docs/<slug>` (Markdown docs).
- **Resource templates (`resources/templates/list`):** `memar://blueprints/{id}` and `memar://docs/{slug}`.
- **Completions (`completion/complete`):** live autocomplete for blueprint IDs, doc slugs, and prompt arguments.
- **Prompts:** `scaffold-project` and `create-blueprint`.

## Security boundaries

- No arbitrary shell execution tool is exposed over MCP.
- No compiler/runtime auto-installation runs over MCP.
- `create_project` refuses non-empty folders unless `into: true` or `force: true` is passed explicitly, and never deletes unrelated files.
