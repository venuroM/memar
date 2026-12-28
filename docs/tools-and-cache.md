# Toolchains, Cache & Agent Detection

## Compilers & runtimes

Memar checks 14 toolchains: `bun`, `node`, `python`, `go`, `rust`, `java`, `maven`, `dotnet`, `gcc`, `gpp`, `cmake`, `ruby`, `elixir`, and `flutter`.

```sh
memar tools
memar tools check rust-cli
memar tools install go
```

Automatic installation never runs without explicit confirmation and uses only official vendor installers or platform package managers.

## Official generator sync & cache (v2)

Memar can run upstream generators once, convert their output into reusable YAML blueprints, and verify them locally with SHA-256 checksums:

```sh
memar templates sync                 # list generators and cache health
memar templates sync flutter-official
memar templates sync --all           # sync every installed uncached/outdated generator
memar templates sync --stats         # show schema version, TTL, and disk usage
memar templates sync --prune         # remove corrupted or missing cache entries
memar templates sync --clear <id>    # delete one cached entry
```

Cache metadata lives in `~/.memar/cache-index.json` (schema v2, atomic temp+rename writes, 14-day TTL configurable via `MEMAR_CACHE_TTL_DAYS`, automatic version-drift detection, concurrent sync coalescing, backward compatible with v1).

## Agent & editor detection

- **CLI coding agents (23 supported):** Memar probes candidate executables on `PATH` and standard user install folders to confirm each agent is installed and runnable.
- **Code editors (15 supported):** Memar searches `PATH` plus standard Windows, macOS, and Linux install locations (including Antigravity, Cursor, Windsurf, VS Code, Zed, and Sublime Text).

Run `memar agents` or `memar editors` (or open **Settings** in Web Studio) to inspect detected paths.
