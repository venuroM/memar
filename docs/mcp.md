# MCP Server Guide

Memar ships a zero-dependency **Model Context Protocol (MCP)** server over `stdio`. Run it with:

```sh
memar mcp
```

## Compatibility (2024 → 2027)

Memar implements **dual-era MCP** so it works across both current handshake-based clients and next-generation stateless agents:

- **Stateless modern era (`2026-07-28`)** — supports `server/discover`, per-request `params._meta["io.modelcontextprotocol/protocolVersion"]` validation (returns `-32022` for unsupported versions), `resultType: "complete"`, and direct RPC calls without requiring a session handshake.
- **Handshake era (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`)** — supports `initialize`, `notifications/initialized`, `notifications/cancelled`, and `ping`.

All JSON-RPC frames travel cleanly on `stdout`; nothing extraneous is ever printed there.

## Connect your AI agent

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

## Resources, templates, completions & prompts

- **Resources:** `memar://cache/stats` (JSON cache health), `memar://blueprints/<id>` (YAML source), and `memar://docs/<slug>` (Markdown docs).
- **Resource templates (`resources/templates/list`):** `memar://blueprints/{id}` and `memar://docs/{slug}`.
- **Completions (`completion/complete`):** live autocomplete for blueprint IDs, doc slugs, and prompt arguments.
- **Prompts:** `scaffold-project` and `create-blueprint`.

## Security boundaries

- No arbitrary shell execution tool is exposed over MCP.
- No compiler/runtime auto-installation runs over MCP.
- `create_project` refuses non-empty folders unless `into: true` or `force: true` is passed explicitly, and never deletes unrelated files.
