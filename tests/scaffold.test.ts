import { existsSync, symlinkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  applyPlan,
  createProject,
  isFilesystemRoot,
  inspectPlan,
  normalizeRelativePath,
  planScaffold,
  type ScaffoldPlan,
  type PlanFile,
} from "../src/core/scaffold.ts";
import { parseBlueprintText, type LoadedBlueprint } from "../src/core/template.ts";
import { VERSION } from "../src/version.ts";
import { expectMemarError, removeDir } from "./helpers.ts";

const NOW = new Date(2026, 11, 27, 10, 30, 0);

const DEMO_YAML = `version: 1
id: scaffold-demo
name: Scaffold Demo
language: TypeScript
category: Starter
description: "{{title}} by {{author}} on {{date}}"
vars:
  - key: feature
    type: boolean
    default: true
  - key: api_url
    type: string
    default: "https://api.{{slug}}.dev"
  - key: owner
    type: string
    default: "{{author}}"
files:
  - path: src/{{snake}}.ts
    summary: Entry for {{title}}
    content: |
      export const name = "{{title}}";
      {{#if feature}}
      export const url = "{{api_url}}";
      {{else}}
      export const url = "off";
      {{/if}}
  - path: docs/optional.md
    when: feature == false
    content: "optional docs for {{slug}}"
  - path: README.md
    summary: Readme
    content: |
      # {{name}}
      {{#unless feature}}
      no feature
      {{/unless}}
      owner: {{owner}}
directories:
  - path: assets
    when: feature
  - path: packages/{{slug}}
    summary: "Packages for {{title}}"
after:
  - "echo {{slug}}"
guide: "Use {{title}} well."
`;

const APPLY_YAML = `version: 1
id: apply-demo
name: Apply Demo
language: Text
category: Test
description: Apply demo.
files:
  - path: README.md
    content: |
      # {{title}}
      blueprint readme
  - path: src/main.txt
    content: |
      main for {{slug}}
  - path: .gitignore
    content: |
      node_modules/
`;

const demo: LoadedBlueprint = parseBlueprintText(DEMO_YAML, { source: "builtin" });
const applyDemo: LoadedBlueprint = parseBlueprintText(APPLY_YAML, { source: "builtin" });

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "memar-scaffold-"));
});
afterEach(() => {
  removeDir(tmp);
});

function planDemo(options: { name?: string; overrides?: Record<string, string | boolean> } = {}): ScaffoldPlan {
  const name = options.name ?? "My App";
  return planScaffold({
    blueprint: demo,
    targetDir: join(tmp, name),
    name,
    author: "Ada",
    overrides: options.overrides,
    now: NOW,
  });
}

function planApply(targetName = "Apply Demo"): ScaffoldPlan {
  return planScaffold({
    blueprint: applyDemo,
    targetDir: join(tmp, targetName),
    name: targetName,
    author: "Ada",
    now: NOW,
  });
}

describe("normalizeRelativePath", () => {
  test("normalizes separators, dot segments and surrounding spaces", () => {
    expect(normalizeRelativePath("src/index.ts", "test")).toBe("src/index.ts");
    expect(normalizeRelativePath("src\\nested\\file.ts", "test")).toBe("src/nested/file.ts");
    expect(normalizeRelativePath("./a/./b", "test")).toBe("a/b");
    expect(normalizeRelativePath("a//b///c", "test")).toBe("a/b/c");
    expect(normalizeRelativePath("  src/app.ts  ", "test")).toBe("src/app.ts");
  });

  test("rejects paths that could escape the project or break Windows", () => {
    const invalid = [
      "",
      "   ",
      "/absolute.ts",
      "\\absolute.ts",
      "C:\\temp\\x.ts",
      "c:/temp/x.ts",
      "../outside.ts",
      "a/../../b",
      "a/..",
      "a/./../b",
      "src/a:b.ts",
      'bad"name.ts',
      "bad<name.ts",
      "bad>name.ts",
      "bad|name.ts",
      "bad?name.ts",
      "bad*name.ts",
      "endsdot.",
      "spaced /file.ts",
      "CON",
      "con.txt",
      "nested/NUL",
      "nested/COM1.log",
    ];
    for (const path of invalid) {
      const error = expectMemarError(() => normalizeRelativePath(path, "files[0]"), "RENDER_ERROR");
      expect(error.message).toContain("files[0]");
    }
    expect(normalizeRelativePath("console.ts", "test")).toBe("console.ts");
    expect(normalizeRelativePath("src/COM10/x.ts", "test")).toBe("src/COM10/x.ts");
    expect(normalizeRelativePath("folder with spaces/file..name.md", "test")).toBe("folder with spaces/file..name.md");
  });
});

describe("planScaffold", () => {
  test("renders paths, contents, summaries, folders, after commands and guide", () => {
    const plan = planDemo();
    expect(plan.blueprintId).toBe("scaffold-demo");
    expect(plan.blueprintName).toBe("Scaffold Demo");
    expect(plan.language).toBe("TypeScript");
    expect(plan.category).toBe("Starter");
    expect(plan.description).toBe("My App by Ada on 2026-12-27");
    expect(plan.targetDir).toBe(resolve(join(tmp, "My App")));
    expect(plan.name).toBe("My App");
    expect(plan.createdAt).toBe(NOW.toISOString());
    expect(plan.guide).toBe("Use My App well.");
    expect(plan.after).toEqual(["echo my-app"]);
    expect(plan.vars).toEqual({
      feature: true,
      api_url: "https://api.my-app.dev",
      owner: "Ada",
    });
    expect(plan.files.map((file) => file.path)).toEqual([
      "src/my_app.ts",
      "README.md",
      "AGENTS.md",
      ".memar/manifest.json",
    ]);
    expect(plan.directories).toEqual([
      { path: "assets" },
      { path: "packages/my-app", summary: "Packages for My App" },
      { path: "src" },
    ]);

    const entry = plan.files[0]!;
    expect(entry.kind).toBe("source");
    expect(entry.summary).toBe("Entry for My App");
    expect(entry.content).toBe(
      'export const name = "My App";\nexport const url = "https://api.my-app.dev";\n',
    );
    const readme = plan.files[1]!;
    expect(readme.summary).toBe("Readme");
    expect(readme.content).toBe("# My App\nowner: Ada\n");
    expect(plan.files.filter((file) => file.path === "docs/optional.md")).toHaveLength(0);

    for (const file of plan.files) {
      expect(file.bytes).toBe(Buffer.byteLength(file.content, "utf8"));
    }
    expect(plan.totalBytes).toBe(plan.files.reduce((sum, file) => sum + file.bytes, 0));
    expect(existsSync(plan.targetDir)).toBe(false);
  });

  test("honors overrides for when conditions, defaults and folder generation", () => {
    const plan = planDemo({ overrides: { feature: false, owner: "Grace" } });
    expect(plan.vars).toEqual({ feature: false, api_url: "https://api.my-app.dev", owner: "Grace" });
    expect(plan.files.map((file) => file.path)).toEqual([
      "src/my_app.ts",
      "docs/optional.md",
      "README.md",
      "AGENTS.md",
      ".memar/manifest.json",
    ]);
    expect(plan.files[0]!.content).toBe('export const name = "My App";\nexport const url = "off";\n');
    expect(plan.files[1]!.content).toBe("optional docs for my-app");
    expect(plan.files[1]!.summary).toBeUndefined();
    expect(plan.files[2]!.content).toBe("# My App\nno feature\nowner: Grace\n");
    expect(plan.directories).toEqual([
      { path: "docs" },
      { path: "packages/my-app", summary: "Packages for My App" },
      { path: "src" },
    ]);
  });

  test("skips when-false files without rendering their content or summary", () => {
    const skipped = parseBlueprintText(
      `version: 1
id: skip-demo
name: Skip Demo
language: Text
category: Test
description: Skip demo.
vars:
  - key: flag
    type: boolean
    default: false
files:
  - path: a.txt
    content: ok
  - path: skipped.txt
    when: flag
    summary: "{{missing}}"
    content: "{{alsoMissing}}"
`,
      { source: "builtin" },
    );
    const plan = planScaffold({ blueprint: skipped, targetDir: join(tmp, "Skipped"), now: NOW });
    expect(plan.files.map((file) => file.path)).toEqual(["a.txt", "AGENTS.md", ".memar/manifest.json"]);
  });

  test("generates AGENTS.md with the architecture brief", () => {
    const plan = planDemo();
    const agents = plan.files.find((file) => file.path === "AGENTS.md")!;
    expect(agents.kind).toBe("agents");
    expect(agents.summary).toContain("architecture guide");
    const text = agents.content;

    expect(text.startsWith("# My App — Agent Guide")).toBe(true);
    expect(text).toContain("My App by Ada on 2026-12-27");
    expect(text).toContain("`scaffold-demo` blueprint (TypeScript)");
    expect(text).toContain("## Architecture");
    expect(text).toContain("```text");
    expect(text).toContain("├─ src/");
    expect(text).toContain("│  └─ my_app.ts");
    expect(text).toContain("└─ README.md");
    expect(text).toContain("## Conventions\n\nUse My App well.");
    expect(text).toContain("## Key files");
    expect(text).toContain("- `src/my_app.ts` — Entry for My App");
    expect(text).toContain("- `README.md` — Readme");
    expect(text).not.toContain("AGENTS.md` —");
    expect(text).toContain("## Commands\n\n- `echo my-app`");
    expect(text).toContain("## Project variables");
    expect(text).toContain("| `feature` | true |");
    expect(text).toContain("| `api_url` | https://api.my-app.dev |");
    expect(text).toContain("| `owner` | Ada |");
    expect(text).toContain("## Working agreements");
    expect(text).not.toContain("{{");
  });

  test("records resolved variables and the file map in .memar/manifest.json", () => {
    const plan = planDemo();
    const manifestFile = plan.files.find((file) => file.path === ".memar/manifest.json")!;
    expect(manifestFile.kind).toBe("manifest");
    const manifest = JSON.parse(manifestFile.content);

    expect(manifest.schema).toBe(1);
    expect(manifest.generator).toBe(`memar ${VERSION}`);
    expect(manifest.blueprint).toEqual({
      id: "scaffold-demo",
      name: "Scaffold Demo",
      language: "TypeScript",
      category: "Starter",
    });
    expect(manifest.project).toEqual({ name: "My App", createdAt: NOW.toISOString() });
    expect(manifest.vars).toEqual({ feature: true, api_url: "https://api.my-app.dev", owner: "Ada" });
    expect(manifest.directories).toEqual(["assets", "packages/my-app", "src"]);
    expect(manifest.files).toEqual(["src/my_app.ts", "README.md", "AGENTS.md"]);
    expect(manifest.after).toEqual(["echo my-app"]);
    expect(manifest.files).not.toContain(".memar/manifest.json");
    expect(manifestFile.content.endsWith("\n")).toBe(true);
  });

  test("keeps a blueprint-provided AGENTS.md and skips meta files when asked", () => {
    const custom: LoadedBlueprint = parseBlueprintText(
      `version: 1
id: own-agents
name: Own Agents
language: Text
category: Test
description: Own agents file.
files:
  - path: AGENTS.md
    content: "# Custom agents for {{name}}\\n"
  - path: hello.txt
    content: "hi\\n"
`,
      { source: "builtin" },
    );
    const plan = planScaffold({ blueprint: custom, targetDir: join(tmp, "Own"), name: "Own", author: "Ada", now: NOW });
    const agentsFiles = plan.files.filter((file) => file.path.toLowerCase() === "agents.md");
    expect(agentsFiles).toHaveLength(1);
    expect(agentsFiles[0]!.kind).toBe("source");
    expect(agentsFiles[0]!.content).toBe("# Custom agents for Own\n");
    expect(plan.files.map((file) => file.path)).toEqual(["AGENTS.md", "hello.txt", ".memar/manifest.json"]);

    const bare = planScaffold({
      blueprint: custom,
      targetDir: join(tmp, "Bare"),
      name: "Bare",
      includeMeta: false,
      now: NOW,
    });
    expect(bare.files.map((file) => file.path)).toEqual(["AGENTS.md", "hello.txt"]);
  });

  test("defaults the name to the target folder and the date to now", () => {
    const plan = planScaffold({ blueprint: applyDemo, targetDir: join(tmp, "Folder Name") });
    expect(plan.name).toBe("Folder Name");
    expect(plan.vars).toEqual({});
    expect(plan.files[0]!.content).toBe("# Folder Name\nblueprint readme\n");
  });

  test("reports template and path problems with context", () => {
    const broken = (filesYaml: string) =>
      parseBlueprintText(
        `version: 1\nid: broken\nname: Broken\nlanguage: Text\ncategory: Test\ndescription: d\nfiles:\n${filesYaml}`,
        { source: "custom" },
      );

    const contentError = expectMemarError(
      () =>
        planScaffold({
          blueprint: broken(`  - path: README.md\n    content: "hello {{missing}}"\n`),
          targetDir: join(tmp, "x"),
        }),
      "RENDER_ERROR",
    );
    expect(contentError.message).toContain('files[0] ("README.md")');
    expect(contentError.message).toContain("Unknown variable");
    expect(contentError.message).toContain("on line 1");

    const pathError = expectMemarError(
      () =>
        planScaffold({
          blueprint: broken(`  - path: "../{{slug}}.md"\n    content: "x"\n`),
          targetDir: join(tmp, "x"),
        }),
      "RENDER_ERROR",
    );
    expect(pathError.message).toContain("path:");
    expect(pathError.message).toContain('".." is not allowed');

    const absError = expectMemarError(
      () =>
        planScaffold({
          blueprint: broken(`  - path: "/etc/passwd"\n    content: "x"\n`),
          targetDir: join(tmp, "x"),
        }),
      "RENDER_ERROR",
    );
    expect(absError.message).toContain("absolute paths are not allowed");

    const whenError = expectMemarError(
      () =>
        planScaffold({
          blueprint: broken(`  - path: "a.txt"\n    when: "missing == true"\n    content: "x"\n`),
          targetDir: join(tmp, "x"),
        }),
      "RENDER_ERROR",
    );
    expect(whenError.message).toContain('files[0] ("a.txt")');
  });

  test("reports duplicate rendered paths case-insensitively", () => {
    const conflicting = (filesYaml: string) =>
      parseBlueprintText(
        `version: 1\nid: clash\nname: Clash\nlanguage: Text\ncategory: Test\ndescription: d\nfiles:\n${filesYaml}`,
        { source: "custom" },
      );

    const same = expectMemarError(
      () =>
        planScaffold({
          blueprint: conflicting(`  - path: "{{slug}}.md"\n    content: "a"\n  - path: "{{snake}}.md"\n    content: "b"\n`),
          targetDir: join(tmp, "abc"),
          name: "abc",
        }),
      "CONFLICT",
    );
    expect(same.message).toContain("resolve to the same path");

    expectMemarError(
      () =>
        planScaffold({
          blueprint: conflicting(`  - path: "README.md"\n    content: "a"\n  - path: "readme.md"\n    content: "b"\n`),
          targetDir: join(tmp, "x"),
        }),
      "CONFLICT",
    );
  });

  test("validates description, guide, after and directory placeholders", () => {
    const base = {
      version: 1,
      id: "meta-errors",
      name: "Meta",
      language: "Text",
      category: "Test",
      description: "ok",
      files: [{ path: "a.txt", content: "x" }],
    };
    const descError = expectMemarError(
      () =>
        planScaffold({
          blueprint: parseBlueprintText(JSON.stringify({ ...base, description: "{{nope}}" }), { source: "custom" }),
          targetDir: join(tmp, "m1"),
        }),
      "RENDER_ERROR",
    );
    expect(descError.message).toContain("blueprint.description");
    const guideError = expectMemarError(
      () =>
        planScaffold({
          blueprint: parseBlueprintText(JSON.stringify({ ...base, guide: "Guide {{nope}}" }), { source: "custom" }),
          targetDir: join(tmp, "m2"),
        }),
      "RENDER_ERROR",
    );
    expect(guideError.message).toContain("blueprint.guide");
    const afterError = expectMemarError(
      () =>
        planScaffold({
          blueprint: parseBlueprintText(JSON.stringify({ ...base, after: ["echo {{nope}}"] }), { source: "custom" }),
          targetDir: join(tmp, "m3"),
        }),
      "RENDER_ERROR",
    );
    expect(afterError.message).toContain("after[0]");
    const dirError = expectMemarError(
      () =>
        planScaffold({
          blueprint: parseBlueprintText(
            JSON.stringify({ ...base, directories: [{ path: "{{nope}}" }] }),
            { source: "custom" },
          ),
          targetDir: join(tmp, "m4"),
        }),
      "RENDER_ERROR",
    );
    expect(dirError.message).toContain("directories[0].path");
    const dirSummaryError = expectMemarError(
      () =>
        planScaffold({
          blueprint: parseBlueprintText(
            JSON.stringify({ ...base, directories: [{ path: "assets", summary: "{{nope}}" }] }),
            { source: "custom" },
          ),
          targetDir: join(tmp, "m5"),
        }),
      "RENDER_ERROR",
    );
    expect(dirSummaryError.message).toContain("directories[0].summary");
  });
});

describe("applyPlan", () => {
  test("CLI dry run supports source-only JSON without creating the target or state", () => {
    const target = join(tmp, "demo");
    const home = join(tmp, "home");
    const result = Bun.spawnSync([process.execPath, "src/cli.ts", "new", "rust-cli", target,
      "--no-meta", "--dry-run", "--json"], { env: { ...process.env, MEMAR_HOME: home } });
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout.toString());
    expect(output.dryRun).toBe(true);
    expect(output.files.map((file: PlanFile) => file.path)).toContain("Cargo.toml");
    expect(output.files.map((file: PlanFile) => file.path)).not.toContain(".memar/manifest.json");
    expect(output.files.map((file: PlanFile) => file.path)).not.toContain("AGENTS.md");
    expect(existsSync(target)).toBe(false);
    expect(existsSync(home)).toBe(false);
  });

  test("dry run distinguishes skips and overwrites without creating files", () => {
    const plan = planApply();
    mkdirSync(plan.targetDir);
    writeFileSync(join(plan.targetDir, "README.md"), "keep");
    expect(inspectPlan(plan, { into: true })[0]?.action).toBe("skip");
    expect(inspectPlan(plan, { force: true })[0]?.action).toBe("overwrite");
    expect(inspectPlan(plan, { force: true })[1]?.action).toBe("create");
    expect(existsSync(join(plan.targetDir, "src"))).toBe(false);
    expect(readFileSync(join(plan.targetDir, "README.md"), "utf8")).toBe("keep");
  });

  test("rejects file and directory collisions including generated metadata", () => {
    for (const path of ["SRC", ".memar", "AGENTS.md/nested"]) {
      const blueprint = parseBlueprintText(APPLY_YAML.replace("README.md", path), { source: "custom" });
      expectMemarError(() => planScaffold({ blueprint, targetDir: join(tmp, "demo") }), "CONFLICT");
    }
  });

  test.skipIf(process.platform === "win32")("checks nested links before overwriting earlier files", () => {
    const plan = planApply();
    const outside = join(tmp, "outside");
    mkdirSync(outside);
    mkdirSync(plan.targetDir);
    writeFileSync(join(outside, "main.txt"), "outside");
    symlinkSync(outside, join(plan.targetDir, "src"), "dir");
    expectMemarError(() => applyPlan(plan, { force: true }), "CONFLICT");
    expect(existsSync(join(plan.targetDir, "README.md"))).toBe(false);
    expect(readFileSync(join(outside, "main.txt"), "utf8")).toBe("outside");
  });

  test("writes every planned file and never deletes anything", () => {
    const plan = planApply();
    expect(existsSync(plan.targetDir)).toBe(false);
    const result = applyPlan(plan);

    expect(result.targetDir).toBe(resolve(plan.targetDir));
    expect(result.created).toEqual([
      "README.md",
      "src/main.txt",
      ".gitignore",
      "AGENTS.md",
      ".memar/manifest.json",
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.directories).toEqual(["src"]);
    expect(result.bytes).toBe(plan.totalBytes);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    for (const file of plan.files) {
      const onDisk = readFileSync(join(plan.targetDir, ...file.path.split("/")), "utf8");
      expect(onDisk).toBe(file.content);
    }
    expect(existsSync(join(plan.targetDir, "src"))).toBe(true);
    expect(JSON.parse(readFileSync(join(plan.targetDir, ".memar", "manifest.json"), "utf8")).project.name).toBe(
      "Apply Demo",
    );
  });

  test("allows creating inside an existing empty folder", () => {
    const plan = planApply("Empty Folder");
    mkdirSync(plan.targetDir, { recursive: true });
    const result = applyPlan(plan);
    expect(result.created).toHaveLength(5);
    expect(result.skipped).toEqual([]);
  });

  test("refuses a non-empty folder unless into or force is requested", () => {
    const plan = planApply();
    mkdirSync(plan.targetDir, { recursive: true });
    writeFileSync(join(plan.targetDir, "keep.txt"), "keep me", "utf8");

    const error = expectMemarError(() => applyPlan(plan), "TARGET_NOT_EMPTY");
    expect(error.hint).toContain("--into");
    expect(existsSync(join(plan.targetDir, "README.md"))).toBe(false);
    expect(existsSync(join(plan.targetDir, ".gitignore"))).toBe(false);
    expect(readFileSync(join(plan.targetDir, "keep.txt"), "utf8")).toBe("keep me");

    expectMemarError(() => applyPlan(plan, { into: false, force: false }), "TARGET_NOT_EMPTY");
  });

  test("into skips existing files and leaves them untouched", () => {
    const plan = planApply();
    mkdirSync(join(plan.targetDir, "src"), { recursive: true });
    writeFileSync(join(plan.targetDir, "README.md"), "my own readme", "utf8");
    writeFileSync(join(plan.targetDir, "src", "main.txt"), "custom main", "utf8");
    writeFileSync(join(plan.targetDir, "keep.txt"), "keep", "utf8");

    const result = applyPlan(plan, { into: true });
    expect(result.skipped).toEqual(["README.md", "src/main.txt"]);
    expect(result.created).toEqual([".gitignore", "AGENTS.md", ".memar/manifest.json"]);
    expect(readFileSync(join(plan.targetDir, "README.md"), "utf8")).toBe("my own readme");
    expect(readFileSync(join(plan.targetDir, "src", "main.txt"), "utf8")).toBe("custom main");
    expect(readFileSync(join(plan.targetDir, ".gitignore"), "utf8")).toBe("node_modules/\n");
    expect(readFileSync(join(plan.targetDir, "keep.txt"), "utf8")).toBe("keep");
    expect(result.bytes).toBe(
      plan.files
        .filter((file) => result.created.includes(file.path))
        .reduce((sum, file) => sum + file.bytes, 0),
    );
  });

  test("force overwrites conflicting files but keeps unrelated ones", () => {
    const plan = planApply();
    mkdirSync(plan.targetDir, { recursive: true });
    writeFileSync(join(plan.targetDir, "README.md"), "stale readme", "utf8");
    writeFileSync(join(plan.targetDir, "keep.txt"), "keep", "utf8");

    const result = applyPlan(plan, { force: true });
    expect(result.skipped).toEqual([]);
    expect(result.created).toHaveLength(5);
    expect(readFileSync(join(plan.targetDir, "README.md"), "utf8")).toBe(plan.files[0]!.content);
    expect(readFileSync(join(plan.targetDir, "keep.txt"), "utf8")).toBe("keep");
  });

  test("fails clearly when the target path is a file", () => {
    const plan = planApply("blocked");
    mkdirSync(join(tmp, "blocked-parent"), { recursive: true });
    const fileTarget = join(tmp, "blocked-parent", "file");
    writeFileSync(fileTarget, "not a folder", "utf8");
    const error = expectMemarError(() => applyPlan({ ...plan, targetDir: fileTarget }), "TARGET_NOT_DIRECTORY");
    expect(error.message).toContain(fileTarget);
    expect(readFileSync(fileTarget, "utf8")).toBe("not a folder");
  });

  test("fails when a planned file path is occupied by a folder", () => {
    const plan = planApply();
    mkdirSync(join(plan.targetDir, "src", "main.txt"), { recursive: true });
    const error = expectMemarError(() => applyPlan(plan, { into: true }), "CONFLICT");
    expect(error.message).toContain("a folder with that name exists");
    expect(existsSync(join(plan.targetDir, "README.md"))).toBe(false);
    expect(existsSync(join(plan.targetDir, "src", "main.txt"))).toBe(true);
  });

  test("createProject plans and applies in one call", () => {
    const { plan, result } = createProject({
      blueprint: applyDemo,
      targetDir: join(tmp, "One Shot"),
      name: "One Shot",
      author: "Ada",
      now: NOW,
    });
    expect(plan.files).toHaveLength(5);
    expect(result.created).toHaveLength(5);
    expect(readFileSync(join(result.targetDir, "src", "main.txt"), "utf8")).toContain("main for one-shot");
    expectMemarError(
      () =>
        createProject({
          blueprint: applyDemo,
          targetDir: join(tmp, "One Shot"),
          name: "One Shot",
          author: "Ada",
          now: NOW,
        }),
      "TARGET_NOT_EMPTY",
    );
  });
});

describe("isFilesystemRoot", () => {
  test("recognizes drive or filesystem roots only", () => {
    const root = process.platform === "win32" ? "C:\\" : "/";
    expect(isFilesystemRoot(root)).toBe(true);
    const folder = mkdtempSync(join(tmpdir(), "memar-root-check-"));
    try {
      expect(isFilesystemRoot(folder)).toBe(false);
    } finally {
      removeDir(folder);
    }
  });
});
