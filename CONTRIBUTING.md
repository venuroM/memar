# Contributing to Memar

Thank you for helping make **Memar** better! Contributions of all sizes are welcome — bug fixes, new blueprints, coding agent definitions, editor integrations, docs, and UX improvements.

## Local setup

Building Memar from source requires [Bun](https://bun.sh) 1.3.14 or newer.

```sh
bun install
bun run src/cli.ts
```

Before opening a pull request, run the full verification suite:

```sh
bun run typecheck
bun test
bun run scripts/check-presets.ts
bun run scripts/smoke-web.ts
```

## Project principles

- **Zero unnecessary dependencies** — Keep runtime dependencies minimal. The Web Studio uses plain HTML/CSS/JS with no frontend build step.
- **Strict TypeScript** — Avoid `any`, keep core modules pure and side-effect aware, and handle errors with `MemarError` so CLI, TUI, and Web Studio return helpful messages.
- **Backward compatibility** — Existing YAML blueprints (including string-only `after:` lists and v1 cache indexes) should continue to work.
- **Safe automation** — Never auto-install compilers/runtimes without explicit user confirmation, and always install strictly from official sources.

## Adding a blueprint plugin

Custom blueprints can be shared as either a single `.yaml`/`.yml`/`.json` file or a plugin folder containing `blueprint.yaml`, `memar.yaml`, or `template.yaml`. Drop it into `~/.memar/templates` or install it via:

- **CLI:** `memar templates install <path-or-url>` (or `memar templates add <file.yaml>` for a single local file)
- **Web Studio:** **Blueprints → Import**

To propose a new built-in preset, add it under `src/presets/`, register its static import in `src/core/builtins.ts`, and verify with `bun run scripts/check-presets.ts`.

## Adding a coding agent or editor

- **Coding agents:** Add an entry to `KNOWN_AGENTS` in `src/core/agents.ts` and update `tests/agents.test.ts`.
- **Editors:** Add an entry to `KNOWN_EDITORS` in `src/core/editors.ts`.

## Code style

- Keep diffs focused and readable.
- Write tests alongside behavior changes.
- Preserve existing docstrings and comments unrelated to your change.
