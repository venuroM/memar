import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installBlueprintPlugin, loadRegistry, removeCustomBlueprint } from "../src/core/registry.ts";
import { removeDir } from "./helpers.ts";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "memar-plugins-"));
});

afterEach(() => {
  removeDir(tmp);
});

describe("blueprint plugins", () => {
  test("installs from a local plugin folder and loads dropped plugin subfolders", async () => {
    const templatesDir = join(tmp, "templates");
    const pluginDir = join(tmp, "external-plugin");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, "blueprint.yaml"),
      `version: 1\nid: plugin-starter\nname: Plugin Starter\nlanguage: TypeScript\ncategory: Starter\ndescription: Installed from plugin folder.\nfiles:\n  - path: README.md\n    content: |\n      # {{title}}\n`,
      "utf8",
    );

    const installed = await installBlueprintPlugin(pluginDir, { templatesDirectory: templatesDir });
    expect(installed.created).toBe(true);
    expect(installed.blueprint.id).toBe("plugin-starter");

    const droppedDir = join(templatesDir, "dropped-plugin");
    mkdirSync(droppedDir, { recursive: true });
    writeFileSync(
      join(droppedDir, "memar.yaml"),
      `version: 1\nid: dropped-starter\nname: Dropped Starter\nlanguage: Go\ncategory: CLI\ndescription: Dropped plugin.\nfiles:\n  - path: README.md\n    content: |\n      # {{title}}\n`,
      "utf8",
    );

    const registry = loadRegistry({ templatesDirectory: templatesDir });
    expect(registry.blueprints.some((bp) => bp.id === "plugin-starter")).toBe(true);
    expect(registry.blueprints.some((bp) => bp.id === "dropped-starter")).toBe(true);

    removeCustomBlueprint("dropped-starter", { templatesDirectory: templatesDir });
    const afterRemove = loadRegistry({ templatesDirectory: templatesDir });
    expect(afterRemove.blueprints.some((bp) => bp.id === "dropped-starter")).toBe(false);
  });
});
