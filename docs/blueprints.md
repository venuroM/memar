# Blueprints & Plugins

Blueprints define the folders, files, variables, required compilers, and post-scaffold commands for a project type. Memar ships **17 built-in presets** and loads custom blueprints from `~/.memar/templates` (override with `MEMAR_HOME`).

## Create a blueprint without YAML

- **Web Studio:** open **Blueprints** → **New** (or **From folder** to snapshot an existing project).
- **TUI:** press `n` to create, `e` to edit or remix any blueprint, `d` to delete a custom blueprint.

## Capture an existing project folder

Turn any real folder into a reusable YAML blueprint (skips `.git`, `node_modules`, `dist`, `build`, and binaries; templatizes the folder name automatically):

```sh
memar templates snapshot ./my-service
memar new my-service ./next-service
```

## Install plugins

Drop a single `.yaml`/`.yml`/`.json` file or a folder containing `blueprint.yaml`, `memar.yaml`, or `template.yaml` into `~/.memar/templates` — or install via CLI / Web Studio:

```sh
memar templates add ./team-api.yaml
memar templates install ./my-plugin-folder
memar templates install https://example.com/blueprint.yaml
```

## Built-in variables & filters

Always available in every blueprint:

| Variable | Example (`"My App"`) |
| --- | --- |
| `{{name}}` | `My App` |
| `{{slug}}` | `my-app` |
| `{{snake}}` | `my_app` |
| `{{pascal}}` | `MyApp` |
| `{{camel}}` | `myApp` |
| `{{title}}` | `My App` |
| `{{author}}` | configured author |
| `{{year}}` / `{{date}}` | `2026` / `2026-12-27` |
| `{{packagePath}}` | slash path from `package` var or `slug` |

Use `{{description | json}}` for a complete quoted JSON string, without surrounding quotes. Use `toml`, `ruby` or `elixir` for their respective string literals, `markup` for HTML/XML text or quoted attributes, and `line` to collapse newlines. Plain placeholders render verbatim. These filters do not quote shell arguments.

Python setup can use `{{pythonCommand}} -m venv .venv` followed by `{{venvPython}} -m pip install .`. The second command explicitly uses the generated environment on Windows and Unix.

Filters (chainable with `|`): `kebab`, `slug`, `snake`, `pascal`, `camel`, `title`, `upper`, `lower`, `trim`.

Escaping:

- `\{{` renders a literal `{{`.
- `${{ ... }}` (e.g. GitHub Actions) passes through untouched.

## Conditional files, folders & commands

Use `when:` expressions with `||`, `&&`, `==`, `!=`, `!`, parentheses, strings, numbers, booleans, and `null`:

```yaml
- path: Dockerfile
  when: withDocker && license != "Proprietary"
  content: |
    FROM node:22-alpine
    WORKDIR /app
```

`after:` entries can be plain strings or objects (`run`, `label`, `when`, `auto`). Long-running servers (e.g. `npm run dev`) are classified automatically so Memar never hangs waiting for them to exit.
