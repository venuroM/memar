import { describe, expect, test } from "bun:test";
import {
  BUILTIN_VAR_KEYS,
  normalizeBlueprint,
  parseBlueprintText,
  summarizeBlueprint,
  type LoadedBlueprint,
} from "../src/core/template.ts";
import { expectMemarError } from "./helpers.ts";

const MINIMAL_YAML = `version: 1
id: demo-template
name: Demo Template
language: TypeScript
category: Starter
description: A demo blueprint.
files:
  - path: README.md
    content: |
      # Demo
`;

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    id: "demo-template",
    name: "Demo Template",
    language: "TypeScript",
    category: "Starter",
    description: "A demo blueprint.",
    files: [{ path: "README.md", content: "# Demo\n" }],
    ...overrides,
  };
}

describe("parseBlueprintText", () => {
  test("parses YAML and fills optional collections", () => {
    const loaded = parseBlueprintText(MINIMAL_YAML, { source: "builtin" });
    expect(loaded.source).toBe("builtin");
    expect(loaded.raw).toBe(MINIMAL_YAML);
    expect(loaded.version).toBe(1);
    expect(loaded.id).toBe("demo-template");
    expect(loaded.name).toBe("Demo Template");
    expect(loaded.language).toBe("TypeScript");
    expect(loaded.category).toBe("Starter");
    expect(loaded.description).toBe("A demo blueprint.");
    expect(loaded.tags).toEqual([]);
    expect(loaded.vars).toEqual([]);
    expect(loaded.directories).toEqual([]);
    expect(loaded.after).toEqual([]);
    expect(loaded.files).toHaveLength(1);
    expect(loaded.files[0]!.path).toBe("README.md");
    expect(loaded.files[0]!.content).toBe("# Demo\n");
    expect(loaded.filePath).toBeUndefined();
    expect(loaded.runtime).toBeUndefined();
    expect(loaded.author).toBeUndefined();
    expect(loaded.guide).toBeUndefined();
  });

  test("records source metadata and accepts JSON", () => {
    const json = JSON.stringify(raw({ runtime: "Bun", author: "Ada", tags: ["cli"] }));
    const loaded = parseBlueprintText(json, { source: "custom", filePath: "D:/templates/demo.json" });
    expect(loaded.source).toBe("custom");
    expect(loaded.filePath).toBe("D:/templates/demo.json");
    expect(loaded.runtime).toBe("Bun");
    expect(loaded.author).toBe("Ada");
    expect(loaded.tags).toEqual(["cli"]);
  });

  test("reports empty, malformed and non-object sources", () => {
    expect(expectMemarError(() => parseBlueprintText("   ", { source: "custom" }), "TEMPLATE_PARSE").message).toContain(
      "empty",
    );
    expect(
      expectMemarError(() => parseBlueprintText("version: [1, 2\n", { source: "custom" }), "TEMPLATE_PARSE").message,
    ).toContain("Could not parse blueprint");
    expect(expectMemarError(() => parseBlueprintText("- a\n- b\n", { source: "custom" }), "TEMPLATE_INVALID").message).toContain(
      "top level",
    );
    expectMemarError(
      () => parseBlueprintText("version: 1\nversion: 1\n", { source: "custom" }),
      "TEMPLATE_PARSE",
    );
  });
});

describe("normalizeBlueprint", () => {
  test("normalizes vars, directories, files and metadata", () => {
    const blueprint = normalizeBlueprint(
      raw({
        runtime: " Bun ",
        author: "Ada",
        tags: [" cli ", "bun"],
        after: [" bun install "],
        guide: "Keep it tidy.",
        vars: [
          { key: "api_url", help: "Base URL for the API." },
          { key: "description", label: "Summary", type: "text", default: "{{title}} app", required: true },
          { key: "color", type: "text", description: "Accent color", placeholder: "teal" },
          { key: "enabled", type: "boolean" },
          { key: "plan", type: "boolean", default: true },
          {
            key: "target",
            type: "select",
            options: ["esm", { value: "cjs", label: "CommonJS" }],
          },
          {
            key: "flavor",
            type: "select",
            options: [
              { value: "vanilla", label: "Vanilla" },
              { value: "chocolate", label: "Chocolate" },
            ],
            default: "chocolate",
          },
        ],
        directories: [
          "docs",
          { path: "packages/{{slug}}", when: "enabled", summary: "Package folder" },
        ],
        files: [
          { path: "README.md", content: "# {{title}}\n", summary: "Readme", mode: "644" },
          { path: "bin/run.sh", content: "echo hi\n", mode: 755, when: "enabled" },
        ],
      }),
    );

    expect(blueprint.runtime).toBe(" Bun ");
    expect(blueprint.author).toBe("Ada");
    expect(blueprint.guide).toBe("Keep it tidy.");
    expect(blueprint.tags).toEqual(["cli", "bun"]);
    expect(blueprint.after).toEqual(["bun install"]);

    expect(blueprint.vars.map((def) => def.key)).toEqual([
      "api_url",
      "description",
      "color",
      "enabled",
      "plan",
      "target",
      "flavor",
    ]);
    const byKey = Object.fromEntries(blueprint.vars.map((def) => [def.key, def]));
    expect(byKey.api_url).toEqual({ key: "api_url", label: "Api Url", type: "string", description: "Base URL for the API." });
    expect(byKey.description).toMatchObject({
      label: "Summary",
      type: "text",
      default: "{{title}} app",
      required: true,
    });
    expect(byKey.color).toMatchObject({ description: "Accent color", placeholder: "teal" });
    expect(byKey.enabled).toMatchObject({ type: "boolean", default: false });
    expect(byKey.plan).toMatchObject({ type: "boolean", default: true });
    expect(byKey.target).toMatchObject({
      default: "esm",
      options: [
        { value: "esm", label: "esm" },
        { value: "cjs", label: "CommonJS" },
      ],
    });
    expect(byKey.flavor).toMatchObject({ default: "chocolate" });

    expect(blueprint.directories).toEqual([
      { path: "docs" },
      { path: "packages/{{slug}}", when: "enabled", summary: "Package folder" },
    ]);
    expect(blueprint.files[0]).toEqual({ path: "README.md", content: "# {{title}}\n", summary: "Readme", mode: "644" });
    expect(blueprint.files[1]).toEqual({ path: "bin/run.sh", content: "echo hi\n", mode: "755", when: "enabled" });
  });

  test("prefers description over the help alias and defaults type to string", () => {
    const blueprint = normalizeBlueprint(
      raw({
        vars: [
          { key: "first", help: "From help" },
          { key: "second", description: "From description", help: "Ignored" },
        ],
      }),
    );
    expect(blueprint.vars[0]).toMatchObject({ type: "string", description: "From help", label: "First" });
    expect(blueprint.vars[1]).toMatchObject({ description: "From description" });
    expect(BUILTIN_VAR_KEYS).toContain("packagePath");
  });

  test("rejects bad top-level metadata", () => {
    expectMemarError(() => normalizeBlueprint(null), "TEMPLATE_INVALID");
    expectMemarError(() => normalizeBlueprint([]), "TEMPLATE_INVALID");
    expectMemarError(() => normalizeBlueprint(raw({ version: 2 })), "TEMPLATE_INVALID", "version");
    expectMemarError(() => normalizeBlueprint(raw({ version: "1" })), "TEMPLATE_INVALID", "version");
    expectMemarError(() => normalizeBlueprint(raw({ id: "My_Template" })), "TEMPLATE_INVALID", "id");
    expectMemarError(() => normalizeBlueprint(raw({ id: "-leading" })), "TEMPLATE_INVALID", "id");
    expectMemarError(() => normalizeBlueprint(raw({ name: "" })), "TEMPLATE_INVALID", "blueprint.name");
    expectMemarError(() => normalizeBlueprint(raw({ language: 5 })), "TEMPLATE_INVALID", "blueprint.language");
    expectMemarError(() => normalizeBlueprint(raw({ category: "  " })), "TEMPLATE_INVALID", "blueprint.category");
    expectMemarError(() => normalizeBlueprint(raw({ description: undefined })), "TEMPLATE_INVALID", "blueprint.description");
    expectMemarError(() => normalizeBlueprint(raw({ runtime: 3 })), "TEMPLATE_INVALID", "blueprint.runtime");
    expectMemarError(() => normalizeBlueprint(raw({ author: false })), "TEMPLATE_INVALID", "blueprint.author");
    expectMemarError(() => normalizeBlueprint(raw({ guide: [] })), "TEMPLATE_INVALID", "blueprint.guide");
    expectMemarError(() => normalizeBlueprint(raw({ surprise: true })), "TEMPLATE_INVALID", "blueprint");
  });

  test("validates tags and after lists", () => {
    expectMemarError(() => normalizeBlueprint(raw({ tags: "cli" })), "TEMPLATE_INVALID", "tags");
    expectMemarError(() => normalizeBlueprint(raw({ tags: ["ok", " "] })), "TEMPLATE_INVALID", "tags[1]");
    expectMemarError(() => normalizeBlueprint(raw({ after: "bun install" })), "TEMPLATE_INVALID", "after");
    expectMemarError(() => normalizeBlueprint(raw({ after: ["ok", 3] })), "TEMPLATE_INVALID", "after[1]");
  });

  test("validates files", () => {
    expectMemarError(() => normalizeBlueprint(raw({ files: undefined })), "TEMPLATE_INVALID", "files");
    expectMemarError(() => normalizeBlueprint(raw({ files: [] })), "TEMPLATE_INVALID", "files");
    expectMemarError(() => normalizeBlueprint(raw({ files: "README.md" })), "TEMPLATE_INVALID", "files");
    expectMemarError(() => normalizeBlueprint(raw({ files: ["README.md"] })), "TEMPLATE_INVALID", "files[0]");
    expectMemarError(() => normalizeBlueprint(raw({ files: [{ content: "x" }] })), "TEMPLATE_INVALID", "files[0].path");
    expectMemarError(() => normalizeBlueprint(raw({ files: [{ path: "a.txt" }] })), "TEMPLATE_INVALID", "files[0].content");
    expectMemarError(
      () => normalizeBlueprint(raw({ files: [{ path: "a.txt", content: 1 }] })),
      "TEMPLATE_INVALID",
      "files[0].content",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ files: [{ path: "a.txt", content: "x", unknown: 1 }] })),
      "TEMPLATE_INVALID",
      "files[0]",
    );
    expectMemarError(
      () =>
        normalizeBlueprint(
          raw({
            files: [
              { path: "a.txt", content: "1" },
              { path: "a.txt", content: "2" },
            ],
          }),
        ),
      "TEMPLATE_INVALID",
      "files[1].path",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ files: [{ path: "a.txt", content: "x", mode: "99" }] })),
      "TEMPLATE_INVALID",
      "files[0].mode",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ files: [{ path: "a.txt", content: "x", mode: "888" }] })),
      "TEMPLATE_INVALID",
      "files[0].mode",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ files: [{ path: "a.txt", content: "x", when: " " }] })),
      "TEMPLATE_INVALID",
      "files[0].when",
    );
  });

  test("validates directories", () => {
    expectMemarError(() => normalizeBlueprint(raw({ directories: "docs" })), "TEMPLATE_INVALID", "directories");
    expectMemarError(() => normalizeBlueprint(raw({ directories: [3] })), "TEMPLATE_INVALID", "directories[0]");
    expectMemarError(() => normalizeBlueprint(raw({ directories: [{}] })), "TEMPLATE_INVALID", "directories[0].path");
    expectMemarError(
      () => normalizeBlueprint(raw({ directories: ["docs", "docs"] })),
      "TEMPLATE_INVALID",
      "directories[1].path",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ directories: [{ path: "docs", color: "red" }] })),
      "TEMPLATE_INVALID",
      "directories[0]",
    );
  });

  test("validates vars", () => {
    expectMemarError(() => normalizeBlueprint(raw({ vars: "x" })), "TEMPLATE_INVALID", "vars");
    expectMemarError(() => normalizeBlueprint(raw({ vars: ["key"] })), "TEMPLATE_INVALID", "vars[0]");
    expectMemarError(() => normalizeBlueprint(raw({ vars: [{ key: "api-url" }] })), "TEMPLATE_INVALID", "vars[0].key");
    for (const reserved of ["name", "slug", "author", "date", "packagePath"]) {
      const error = expectMemarError(
        () => normalizeBlueprint(raw({ vars: [{ key: reserved }] })),
        "TEMPLATE_INVALID",
        "vars[0].key",
      );
      expect(error.message).toContain("reserved");
    }
    expect(
      expectMemarError(
        () => normalizeBlueprint(raw({ vars: [{ key: "dup" }, { key: "dup" }] })),
        "TEMPLATE_INVALID",
        "vars[1].key",
      ).message,
    ).toContain("Duplicate variable");
    expect(
      expectMemarError(
        () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "number" }] })),
        "TEMPLATE_INVALID",
        "vars[0].type",
      ).message,
    ).toContain("unknown type");
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", description: 3 }] })),
      "TEMPLATE_INVALID",
      "vars[0].description",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", required: "yes" }] })),
      "TEMPLATE_INVALID",
      "vars[0].required",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", default: 3 }] })),
      "TEMPLATE_INVALID",
      "vars[0].default",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "select" }] })),
      "TEMPLATE_INVALID",
      "vars[0].options",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "select", options: [] }] })),
      "TEMPLATE_INVALID",
      "vars[0].options",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "select", options: [3] }] })),
      "TEMPLATE_INVALID",
      "vars[0].options",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "select", options: [{ label: "No value" }] }] })),
      "TEMPLATE_INVALID",
      "vars[0].options[0].value",
    );
    expectMemarError(
      () =>
        normalizeBlueprint(
          raw({ vars: [{ key: "x", type: "select", options: ["a", "b"], default: "c" }] }),
        ),
      "TEMPLATE_INVALID",
      "vars[0].default",
    );
    expectMemarError(
      () => normalizeBlueprint(raw({ vars: [{ key: "x", type: "boolean", default: "yes" }] })),
      "TEMPLATE_INVALID",
      "vars[0].default",
    );
  });
});

describe("summarizeBlueprint", () => {
  test("counts files and unique folders", () => {
    const loaded: LoadedBlueprint = {
      ...normalizeBlueprint(
        raw({
          tags: ["cli"],
          directories: ["assets/"],
          files: [
            { path: "src/a.ts", content: "a", summary: "A" },
            { path: "src/b/c.ts", content: "b" },
          ],
        }),
      ),
      source: "custom",
      raw: "raw",
    };
    const summary = summarizeBlueprint(loaded);
    expect(summary).toMatchObject({
      id: "demo-template",
      name: "Demo Template",
      language: "TypeScript",
      category: "Starter",
      description: "A demo blueprint.",
      tags: ["cli"],
      fileCount: 2,
      dirCount: 3,
      source: "custom",
    });
    expect(summary.vars).toHaveLength(0);
  });

  test("normalizes requires and structured after steps", () => {
    const bp = normalizeBlueprint(
      raw({
        requires: ["node", "python"],
        after: [
          { run: "npm install", label: "Install deps", when: "useNpm", auto: true },
          "npm test",
        ],
      }),
    );
    expect(bp.requires).toEqual(["node", "python"]);
    expect(bp.after).toEqual(["npm install", "npm test"]);
    expect(bp.afterSteps).toEqual([
      { run: "npm install", label: "Install deps", when: "useNpm", auto: true },
      { run: "npm test" },
    ]);
  });
});
