import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBuiltinBlueprints } from "../src/core/builtins.ts";
import { planScaffold } from "../src/core/scaffold.ts";
import { asciiTreeLines, buildTree } from "../src/core/tree.ts";

const NOW = new Date(2026, 11, 27, 12, 0, 0);

const EXPECTED_IDS = [
  "c-cmake",
  "cpp-cmake",
  "csharp-dotnet",
  "elixir-mix",
  "go-cli",
  "go-http-service",
  "java-maven",
  "python-fastapi",
  "python-package",
  "ruby-gem",
  "rust-cli",
  "rust-library",
  "typescript-bun-api",
  "typescript-bun-cli",
  "typescript-bun-library",
  "typescript-react-vite",
  "web-static",
];

describe("built-in presets", () => {
  const blueprints = loadBuiltinBlueprints();

  test("ships 17 unique built-in blueprints", () => {
    expect(blueprints).toHaveLength(17);
    expect(blueprints.map((blueprint) => blueprint.id).sort()).toEqual(EXPECTED_IDS);
    expect(new Set(blueprints.map((blueprint) => blueprint.id)).size).toBe(17);
    for (const blueprint of blueprints) {
      expect(blueprint.source).toBe("builtin");
      expect(blueprint.version).toBe(1);
      expect(blueprint.name.trim().length).toBeGreaterThan(0);
      expect(blueprint.language.trim().length).toBeGreaterThan(0);
      expect(blueprint.category.trim().length).toBeGreaterThan(0);
      expect(blueprint.description.trim().length).toBeGreaterThan(0);
      expect(blueprint.files.length).toBeGreaterThan(0);
      expect(blueprint.after.length).toBeGreaterThan(0);
    }
  });

  for (const blueprint of blueprints) {
    test(`${blueprint.id} plans cleanly for different project names`, () => {
      for (const name of ["sample-project", "My Cool App"]) {
        const plan = planScaffold({
          blueprint,
          targetDir: join(tmpdir(), blueprint.id, name),
          name,
          author: "Ada Lovelace",
          now: NOW,
        });

        for (const file of plan.files) {
          expect(file.path.includes("{{")).toBe(false);
          expect(file.content.includes("{{")).toBe(false);
          expect(file.path.startsWith("/")).toBe(false);
          expect(file.path.includes("\\")).toBe(false);
        }

        const paths = plan.files.map((file) => file.path);
        expect(paths).toContain("AGENTS.md");
        expect(paths).toContain(".memar/manifest.json");
        expect(new Set(paths.map((path) => path.toLowerCase())).size).toBe(paths.length);

        const manifest = JSON.parse(plan.files.find((file) => file.path === ".memar/manifest.json")!.content);
        expect(manifest.schema).toBe(1);
        expect(manifest.blueprint.id).toBe(blueprint.id);
        expect(manifest.project.name).toBe(name);
        expect(manifest.files).toEqual(paths.filter((path) => path !== ".memar/manifest.json"));
        expect(manifest.bytes).toBeUndefined();

        const agents = plan.files.find((file) => file.path === "AGENTS.md")!;
        expect(agents.content.startsWith(`# ${plan.name} — Agent Guide`)).toBe(true);
        expect(agents.content).toContain("## Architecture");

        const tree = buildTree(plan.files, plan.directories.map((dir) => dir.path));
        const lines = asciiTreeLines(tree);
        expect(lines.length).toBeGreaterThan(0);
        expect(lines[0]!.startsWith("├─ ") || lines[0]!.startsWith("└─ ")).toBe(true);
        expect(plan.totalBytes).toBeGreaterThan(0);
      }
    });
  }
});
