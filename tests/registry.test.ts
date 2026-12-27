import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  findBlueprint,
  loadRegistry,
  removeCustomBlueprint,
  saveCustomBlueprint,
  summarizeAll,
  validateBlueprintSource,
  type Registry,
} from "../src/core/registry.ts";
import { expectMemarError, removeDir } from "./helpers.ts";

function customSource(id: string, extra = ""): string {
  return `version: 1
id: ${id}
name: Custom ${id}
language: Text
category: Custom
description: Custom blueprint ${id}.
files:
  - path: README.md
    content: "# {{title}}"
${extra}`;
}

let home: string;
let templates: string;
let previousHome: string | undefined;

beforeEach(() => {
  previousHome = process.env.MEMAR_HOME;
  home = mkdtempSync(join(tmpdir(), "memar-registry-"));
  process.env.MEMAR_HOME = home;
  templates = join(home, "templates");
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = previousHome;
  removeDir(home);
});

test("saving a blueprint cannot overwrite another ID at the default filename", () => {
  mkdirSync(templates);
  const path = join(templates, "example.yaml");
  writeFileSync(path, customSource("different"));
  expectMemarError(() => saveCustomBlueprint(customSource("example"), { overwrite: true }), "CONFLICT");
  expect(readFileSync(path, "utf8")).toBe(customSource("different"));
});

describe("loadRegistry", () => {
  test("lists the 17 built-in blueprints when no templates folder exists", () => {
    const registry = loadRegistry();
    expect(registry.templatesDirectory).toBe(resolve(templates));
    expect(registry.blueprints).toHaveLength(17);
    expect(registry.issues).toEqual([]);
    expect(registry.blueprints.every((blueprint) => blueprint.source === "builtin")).toBe(true);
    expect(summarizeAll(registry)).toHaveLength(17);
  });

  test("loads custom YAML and JSON blueprints alongside built-ins", () => {
    mkdirSync(templates, { recursive: true });
    writeFileSync(join(templates, "zeta.yaml"), customSource("zeta-custom"), "utf8");
    const json = {
      version: 1,
      id: "json-custom",
      name: "Json Custom",
      language: "JSON",
      category: "Custom",
      description: "A JSON blueprint.",
      files: [{ path: "data.json", content: "{\"ok\":true}\n" }],
    };
    writeFileSync(join(templates, "alpha.json"), JSON.stringify(json), "utf8");
    writeFileSync(join(templates, "notes.txt"), "not a blueprint", "utf8");
    writeFileSync(join(templates, ".hidden.yaml"), customSource("hidden-custom"), "utf8");

    const registry = loadRegistry();
    expect(registry.issues).toEqual([]);
    expect(registry.blueprints).toHaveLength(19);
    const custom = registry.blueprints.filter((blueprint) => blueprint.source === "custom");
    // Files are read in sorted order, so alpha.json comes before zeta.yaml.
    expect(custom.map((blueprint) => blueprint.id)).toEqual(["json-custom", "zeta-custom"]);
    expect(custom[0]!.filePath).toBe(join(templates, "alpha.json"));
    expect(custom[1]!.filePath).toBe(join(templates, "zeta.yaml"));
  });

  test("collects broken, duplicate and built-in-colliding files as issues", () => {
    mkdirSync(templates, { recursive: true });
    writeFileSync(join(templates, "a-broken.yaml"), "version: 1\nid: [oops\n", "utf8");
    writeFileSync(join(templates, "b-invalid.yaml"), "version: 2\nid: wrong\n", "utf8");
    writeFileSync(join(templates, "c-reserved.yaml"), customSource("go-cli"), "utf8");
    writeFileSync(join(templates, "d-twin.yaml"), customSource("twin-custom"), "utf8");
    writeFileSync(join(templates, "e-twin.yaml"), customSource("twin-custom"), "utf8");
    writeFileSync(join(templates, "f-good.yaml"), customSource("good-custom"), "utf8");

    const registry = loadRegistry();
    expect(registry.blueprints).toHaveLength(19);
    expect(registry.blueprints.filter((blueprint) => blueprint.source === "custom").map((b) => b.id)).toEqual([
      "twin-custom",
      "good-custom",
    ]);

    const byFile = Object.fromEntries(registry.issues.map((issue) => [issue.file.split(/[\\/]/).pop()!, issue]));
    expect(Object.keys(byFile).sort()).toEqual([
      "a-broken.yaml",
      "b-invalid.yaml",
      "c-reserved.yaml",
      "e-twin.yaml",
    ]);
    expect(byFile["a-broken.yaml"]!.code).toBe("TEMPLATE_PARSE");
    expect(byFile["b-invalid.yaml"]!.code).toBe("TEMPLATE_INVALID");
    expect(byFile["c-reserved.yaml"]!.code).toBe("CONFLICT");
    expect(byFile["c-reserved.yaml"]!.message).toContain('reserved by a built-in preset');
    expect(byFile["e-twin.yaml"]!.code).toBe("CONFLICT");
    expect(byFile["e-twin.yaml"]!.message).toContain("Duplicate blueprint id");
    expect(registry.blueprints.some((blueprint) => blueprint.id === "go-cli" && blueprint.source === "custom")).toBe(
      false,
    );
  });
});

describe("saveCustomBlueprint", () => {
  test("saves YAML and JSON blueprints and reports whether they were created", () => {
    const yaml = saveCustomBlueprint(customSource("my-yaml"), { templatesDirectory: templates });
    expect(yaml.created).toBe(true);
    expect(yaml.filePath).toBe(join(templates, "my-yaml.yaml"));
    expect(existsSync(yaml.filePath)).toBe(true);
    expect(readFileSync(yaml.filePath, "utf8").endsWith("\n")).toBe(true);
    expect(yaml.blueprint.source).toBe("custom");
    expect(yaml.blueprint.filePath).toBe(yaml.filePath);

    const json = JSON.stringify(
      {
        version: 1,
        id: "my-json",
        name: "My JSON",
        language: "JSON",
        category: "Custom",
        description: "JSON blueprint.",
        files: [{ path: "hello.txt", content: "hi\n" }],
      },
      null,
      2,
    );
    const savedJson = saveCustomBlueprint(json, { templatesDirectory: templates });
    expect(savedJson.filePath).toBe(join(templates, "my-json.json"));
    expect(savedJson.blueprint.id).toBe("my-json");

    const registry = loadRegistry();
    expect(registry.blueprints.filter((blueprint) => blueprint.source === "custom")).toHaveLength(2);
  });

  test("requires explicit overwrite to replace an existing custom id and reuses its file", () => {
    const first = saveCustomBlueprint(customSource("repeat-me"), { templatesDirectory: templates });
    const conflict = expectMemarError(
      () => saveCustomBlueprint(customSource("repeat-me"), { templatesDirectory: templates }),
      "CONFLICT",
    );
    expect(conflict.hint).toContain("--force");

    const updatedSource = customSource("repeat-me").replace("content: \"# {{title}}\"", "content: \"# Updated {{title}}\"");
    const updated = saveCustomBlueprint(updatedSource, { templatesDirectory: templates, overwrite: true });
    expect(updated.created).toBe(false);
    expect(updated.filePath).toBe(first.filePath);
    expect(updated.blueprint.files[0]!.content).toBe("# Updated {{title}}");
    expect(loadRegistry().blueprints.filter((blueprint) => blueprint.id === "repeat-me")).toHaveLength(1);
  });

  test("removes a stale duplicate file when overwriting an id stored elsewhere", () => {
    mkdirSync(templates, { recursive: true });
    const altPath = join(templates, "z-alt-name.yaml");
    writeFileSync(altPath, customSource("repeat-me"), "utf8");
    const saved = saveCustomBlueprint(customSource("repeat-me"), { templatesDirectory: templates, overwrite: true });
    expect(saved.filePath).toBe(altPath);
    expect(saved.created).toBe(false);
    expect(loadRegistry().issues).toEqual([]);
  });

  test("never replaces built-in ids and validates the source before writing", () => {
    const builtin = expectMemarError(
      () => saveCustomBlueprint(customSource("typescript-bun-cli"), { templatesDirectory: templates }),
      "CONFLICT",
    );
    expect(builtin.message).toContain("built-in");
    expect(existsSync(templates)).toBe(false);

    const broken = expectMemarError(
      () =>
        saveCustomBlueprint(customSource("bad-ref").replace("# {{title}}", "# {{nope}}"), {
          templatesDirectory: templates,
        }),
      "RENDER_ERROR",
    );
    expect(broken.message).toContain("Unknown variable");
    expect(existsSync(join(templates, "bad-ref.yaml"))).toBe(false);

    expectMemarError(
      () => saveCustomBlueprint("version: 1\nid: nope\n", { templatesDirectory: templates }),
      "TEMPLATE_INVALID",
    );
  });
});

describe("removeCustomBlueprint", () => {
  test("removes a custom blueprint file and refuses built-ins", () => {
    const saved = saveCustomBlueprint(customSource("removable"), { templatesDirectory: templates });
    const removed = removeCustomBlueprint("removable", { templatesDirectory: templates });
    expect(removed).toBe(saved.filePath);
    expect(existsSync(saved.filePath)).toBe(false);

    const missing = expectMemarError(
      () => removeCustomBlueprint("removable", { templatesDirectory: templates }),
      "NOT_FOUND",
    );
    expect(missing.message).toContain("No custom blueprint");
    expect(loadRegistry().blueprints.some((blueprint) => blueprint.id === "removable")).toBe(false);

    expectMemarError(
      () => removeCustomBlueprint("typescript-bun-cli", { templatesDirectory: templates }),
      "CONFLICT",
    );
  });
});

describe("validateBlueprintSource", () => {
  test("validates the schema and dry-runs a render with sample values", () => {
    const source = `version: 1
id: validate-me
name: Validate Me
language: Text
category: Test
description: A blueprint with a required variable.
vars:
  - key: owner
    type: string
    required: true
files:
  - path: README.md
    content: "Owner: {{owner}} of {{title}}"
`;
    const result = validateBlueprintSource(source, { name: "demo-app", author: "Ada" });
    expect(result.blueprint.id).toBe("validate-me");
    expect(result.summary.fileCount).toBe(1);
    expect(result.plan.name).toBe("demo-app");
    expect(result.plan.vars).toEqual({ owner: "sample" });
    expect(result.plan.files.find((file) => file.path === "README.md")!.content).toBe("Owner: sample of Demo App");
    expect(result.plan.files.map((file) => file.path)).toContain("AGENTS.md");
    expect(result.plan.files.map((file) => file.path)).toContain(".memar/manifest.json");

    expectMemarError(
      () => validateBlueprintSource(source.replace("{{owner}}", "{{missing}}"), { name: "demo-app" }),
      "RENDER_ERROR",
    );
    expectMemarError(() => validateBlueprintSource("version: 1\nid: only-id\n"), "TEMPLATE_INVALID");
  });
});

describe("findBlueprint", () => {
  test("finds by exact id, name, unique alias and suggests close matches", () => {
    const registry = loadRegistry();
    expect(findBlueprint("typescript-bun-cli", registry).id).toBe("typescript-bun-cli");
    expect(findBlueprint("  TYPESCRIPT-BUN-CLI ", registry).id).toBe("typescript-bun-cli");
    expect(findBlueprint("Bun TypeScript CLI", registry).id).toBe("typescript-bun-cli");

    const ambiguous = expectMemarError(() => findBlueprint("rust", registry), "NOT_FOUND");
    expect(ambiguous.message).toContain("matches several blueprints");
    expect(ambiguous.hint).toContain("rust-cli");
    expect(ambiguous.hint).toContain("rust-library");

    const typo = expectMemarError(() => findBlueprint("typescrpt-bun-cli", registry), "NOT_FOUND");
    expect(typo.message).toContain('No blueprint with id "typescrpt-bun-cli"');
    expect(typo.hint).toContain("Did you mean");
    expect(typo.hint).toContain("typescript-bun-cli");

    const empty = expectMemarError(() => findBlueprint("   ", registry), "NOT_FOUND");
    expect(empty.hint).toContain("memar list");

    // A unique language or category alias resolves directly.
    const mini: Registry = {
      blueprints: [
        { ...registry.blueprints[0]!, id: "solo-one", name: "Solo One", language: "Zig", category: "Systems" },
        { ...registry.blueprints[1]!, id: "solo-two", name: "Solo Two", language: "Nim", category: "Systems" },
      ],
      issues: [],
      templatesDirectory: registry.templatesDirectory,
    };
    expect(findBlueprint("zig", mini).id).toBe("solo-one");
    // Category matches both blueprints, so it is ambiguous.
    expectMemarError(() => findBlueprint("systems", mini), "NOT_FOUND");
  });
});
