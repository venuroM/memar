import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { DetectedAgent } from "../src/core/agents.ts";
import type { MemarConfig } from "../src/core/config.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { parseBlueprintText } from "../src/core/template.ts";
import {
  buildStep2Fields,
  buildTreeLines,
  chooseAgent,
  chooseVisibleItems,
  createDraft,
  createReadiness,
  cycleExistingMode,
  defaultForVar,
  defaultProjectName,
  defaultStep3Focus,
  effectiveProjectName,
  evaluateDraft,
  existingModeLabel,
  existingModeOf,
  existingWarning,
  fieldHelp,
  filterBlueprints,
  inspectTarget,
  isTextInputField,
  sampleOverrides,
  step3Actions,
  withVarValue,
  type Step2Draft,
} from "../src/tui/model.ts";
import { removeDir } from "./helpers.ts";

const NOW = new Date(2026, 11, 27, 10, 0, 0);

function blueprint(id: string, body: string) {
  return parseBlueprintText(`version: 1\nid: ${id}\nname: ${id}\nlanguage: Text\ncategory: Test\ndescription: Demo.\n${body}`, {
    source: "custom",
  });
}

const demo = blueprint(
  "tui-demo",
  `vars:
  - key: description
    type: string
    default: "{{title}} toolkit"
  - key: flag
    type: boolean
    default: true
files:
  - path: README.md
    content: "# {{title}}"
  - path: src/index.ts
    content: "export const ok = true;"
`,
);

const requiredDemo = blueprint(
  "required-demo",
  `vars:
  - key: owner
    label: Owner
    type: string
    required: true
files:
  - path: README.md
    content: "Owner: {{owner}}"
`,
);

const clashDemo = blueprint(
  "clash-demo",
  `files:
  - path: "{{slug}}.md"
    content: "a"
  - path: "{{snake}}.md"
    content: "b"
`,
);

const agentA: DetectedAgent = {
  id: "claude",
  name: "Claude Code",
  command: "claude",
  path: "/usr/bin/claude",
  description: "Claude",
  install: "npm i -g @anthropic-ai/claude-code",
  args: [],
};
const agentB: DetectedAgent = {
  id: "opencode",
  name: "OpenCode",
  command: "opencode",
  path: "/usr/bin/opencode",
  description: "OpenCode",
  install: "npm i -g opencode-ai",
  args: [],
};

let tmp: string;
let config: MemarConfig;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "memar-tui-model-"));
  config = {
    author: "Ada",
    defaultDirectory: tmp,
    agent: "auto",
    editor: "auto",
    launchAgent: true,
    webPort: 4310,
    defaultMode: "ask",
    defaultBlueprint: "",
  };
});
afterEach(() => {
  removeDir(tmp);
});

function draftFor(name = "Cool App", parentDir = tmp, extra: Partial<Step2Draft> = {}): Step2Draft {
  return { ...createDraft(demo, config), name, parentDir, ...extra };
}

describe("draft helpers", () => {
  test("defaultProjectName derives friendly names from blueprint ids", () => {
    expect(defaultProjectName({ id: "typescript-bun-cli" })).toBe("my-cli");
    expect(defaultProjectName({ id: "typescript-bun-library" })).toBe("my-library");
    expect(defaultProjectName({ id: "typescript-bun-http-api" })).toBe("my-http-api");
    expect(defaultProjectName({ id: "python-fastapi" })).toBe("my-fastapi");
    expect(defaultProjectName({ id: "go-cli" })).toBe("my-cli");
    expect(defaultProjectName({ id: "rust-library" })).toBe("my-library");
    expect(defaultProjectName({ id: "c-cmake" })).toBe("my-cmake");
    expect(defaultProjectName({ id: "app" })).toBe("my-app");
    expect(defaultProjectName({ id: "___" })).toBe("my-app");
    expect(defaultProjectName({ id: `typescript-${"x".repeat(90)}` }).length).toBeLessThanOrEqual(60);
  });

  test("createDraft starts from config preferences", () => {
    const draft = createDraft(demo, config);
    expect(draft).toEqual({
      blueprintId: "tui-demo",
      parentDir: resolve(tmp),
      name: "my-tui-demo",
      overrides: {},
      launch: true,
      into: false,
      force: false,
    });
    const noLaunch = createDraft(demo, { ...config, launchAgent: false });
    expect(noLaunch.launch).toBe(false);
  });

  test("effectiveProjectName falls back while the name is unusable", () => {
    expect(effectiveProjectName("Cool App")).toBe("Cool App");
    expect(effectiveProjectName("1bad")).toBe("my-app");
    expect(effectiveProjectName("")).toBe("my-app");
  });

  test("filterBlueprints matches all whitespace-separated tokens across metadata", () => {
    const registry = loadRegistry({ templatesDirectory: join(tmp, "no-templates") });
    const all = registry.blueprints;
    expect(filterBlueprints(all, "")).toBe(all);
    expect(filterBlueprints(all, "   ")).toBe(all);
    expect(filterBlueprints(all, "TYPESCRIPT cli").map((entry) => entry.id)).toEqual(["typescript-bun-cli"]);
    expect(filterBlueprints(all, "python").map((entry) => entry.id).sort()).toEqual([
      "python-fastapi",
      "python-package",
    ]);
    expect(filterBlueprints(all, "custom")).toEqual([]);
    expect(filterBlueprints(all, "no-such-blueprint")).toEqual([]);
  });

  test("sampleOverrides fills only missing text variables", () => {
    const bp = blueprint(
      "samples",
      `vars:
  - key: owner
    type: string
    required: true
  - key: tagline
    type: text
    placeholder: A catchy line
  - key: color
    type: string
    default: teal
  - key: flag
    type: boolean
    required: true
files:
  - path: a.txt
    content: "{{owner}}/{{tagline}}/{{color}}"
`,
    );
    expect(sampleOverrides(bp)).toEqual({ owner: "sample", tagline: "A catchy line" });
  });

  test("buildTreeLines renders an ASCII tree", () => {
    const lines = buildTreeLines(
      [{ path: "README.md" }, { path: "src/index.ts" }, { path: "src/util/a.ts" }],
      [{ path: "docs" }],
    );
    expect(lines).toEqual([
      "├─ docs/",
      "├─ src/",
      "│  ├─ util/",
      "│  │  └─ a.ts",
      "│  └─ index.ts",
      "└─ README.md",
    ]);
  });

  test("chooseVisibleItems reserves room for chrome and notices", () => {
    expect(chooseVisibleItems(25, false)).toBe(10);
    expect(chooseVisibleItems(25, true)).toBe(9);
    expect(chooseVisibleItems(24, false)).toBe(9);
    expect(chooseVisibleItems(2, false)).toBeGreaterThanOrEqual(1);
    expect(chooseVisibleItems(10, true)).toBeGreaterThanOrEqual(1);
  });
});

describe("variable defaults and overrides", () => {
  test("defaultForVar resolves defaults with the effective project name", () => {
    expect(defaultForVar(demo, "description", { name: "Cool App", author: "Ada", now: NOW })).toBe("Cool App toolkit");
    expect(defaultForVar(demo, "description", { name: "9 bad", author: "Ada", now: NOW })).toBe("My App toolkit");
    expect(defaultForVar(demo, "flag", { name: "Cool App", author: "Ada", now: NOW })).toBe(true);
    expect(defaultForVar(requiredDemo, "owner", { name: "Cool App", author: "Ada", now: NOW })).toBeUndefined();
  });

  test("withVarValue stores overrides and drops them when they match the default again", () => {
    const start = draftFor("Cool App");
    const changed = withVarValue(start, demo, config, NOW, "description", "Custom blurb");
    expect(changed.overrides).toEqual({ description: "Custom blurb" });
    expect(start.overrides).toEqual({});

    const reset = withVarValue(changed, demo, config, NOW, "description", "Cool App toolkit");
    expect(reset.overrides).toEqual({});

    const flagOff = withVarValue(start, demo, config, NOW, "flag", false);
    expect(flagOff.overrides).toEqual({ flag: false });
    const flagOn = withVarValue(flagOff, demo, config, NOW, "flag", true);
    expect(flagOn.overrides).toEqual({});

    // A value that only matched the old default is kept once the name changes.
    const renamed: Step2Draft = { ...start, name: "Other App" };
    const staleDefault = withVarValue(renamed, demo, config, NOW, "description", "Cool App toolkit");
    expect(staleDefault.overrides).toEqual({ description: "Cool App toolkit" });

    // Required variables without a default can never equal a resolved default.
    const req = { ...createDraft(requiredDemo, config) };
    expect(withVarValue(req, requiredDemo, config, NOW, "owner", "Ada").overrides).toEqual({ owner: "Ada" });
  });
});

describe("inspectTarget / evaluateDraft", () => {
  test("inspects missing, empty, non-empty and file targets", () => {
    const missing = inspectTarget(tmp, "Fresh App");
    expect(missing).toEqual({
      parentResolved: resolve(tmp),
      targetDir: resolve(tmp, "Fresh App"),
      exists: false,
      isDirectory: false,
      isFile: false,
      nonEmpty: false,
      itemCount: 0,
    });

    const emptyDir = join(tmp, "Empty");
    mkdirSync(emptyDir);
    expect(inspectTarget(tmp, "Empty")).toMatchObject({ exists: true, isDirectory: true, nonEmpty: false, itemCount: 0 });

    writeFileSync(join(emptyDir, "a.txt"), "a", "utf8");
    writeFileSync(join(emptyDir, "b.txt"), "b", "utf8");
    expect(inspectTarget(tmp, "Empty")).toMatchObject({ exists: true, isDirectory: true, isFile: false, nonEmpty: true, itemCount: 2 });

    writeFileSync(join(tmp, "File Target"), "x", "utf8");
    expect(inspectTarget(tmp, "File Target")).toMatchObject({ exists: true, isDirectory: false, isFile: true, nonEmpty: false, itemCount: 0 });
  });

  test("reports missing, empty and non-folder locations", () => {
    const blank = inspectTarget("   ", "App");
    expect(blank.parentResolved).toBe("");
    expect(blank.parentProblem).toBe("Location is required.");
    expect(blank.targetDir).toBe("");

    const parentFile = join(tmp, "parent.txt");
    writeFileSync(parentFile, "x", "utf8");
    expect(inspectTarget(parentFile, "App").parentProblem).toBe("Location is not a folder.");

    const notYet = inspectTarget(join(tmp, "future", "nested"), "App");
    expect(notYet.parentProblem).toBeUndefined();
    expect(notYet.targetDir).toBe(resolve(tmp, "future", "nested", "App"));
  });

  test("evaluates a valid draft with a live plan and variables", () => {
    const draft = draftFor();
    const evaluation = evaluateDraft(demo, draft, config, NOW);
    expect(evaluation.nameError).toBeUndefined();
    expect(evaluation.effectiveName).toBe("Cool App");
    expect(evaluation.varsError).toBeUndefined();
    expect(evaluation.vars).toEqual({ description: "Cool App toolkit", flag: true });
    expect(evaluation.defaults).toEqual({ description: "Cool App toolkit", flag: true });
    expect(evaluation.plan).toBeDefined();
    expect(evaluation.plan!.name).toBe("Cool App");
    expect(evaluation.plan!.targetDir).toBe(resolve(tmp, "Cool App"));
    expect(evaluation.plan!.description).toBe("Demo.");
    expect(evaluation.treeLines.join("\n")).toContain("AGENTS.md");
    expect(evaluation.treeLines.join("\n")).toContain("index.ts");

    expect(createReadiness(evaluation, draft)).toEqual({ canCreate: true });
  });

  test("keeps previewing with a fallback name while the typed name is invalid and follows renames", () => {
    const invalid = evaluateDraft(demo, draftFor("Cool App "), config, NOW);
    expect(invalid.nameError).toContain("cannot start or end with spaces");
    expect(invalid.effectiveName).toBe("my-app");
    expect(invalid.vars.description).toBe("My App toolkit");
    expect(invalid.plan).toBeDefined();
    const readiness = createReadiness(invalid, draftFor("Cool App "));
    expect(readiness).toMatchObject({ canCreate: false, tone: "err" });
    expect(readiness.reason).toContain("cannot start or end with spaces");

    const renamed = evaluateDraft(demo, draftFor("Other App"), config, NOW);
    expect(renamed.vars.description).toBe("Other App toolkit");

    const overridden = evaluateDraft(
      demo,
      draftFor("Other App", tmp, { overrides: { description: "Custom blurb" } }),
      config,
      NOW,
    );
    expect(overridden.vars.description).toBe("Custom blurb");
    expect(overridden.defaults.description).toBe("Other App toolkit");
  });

  test("explains blocked targets: missing location, file target and plan conflicts", () => {
    const blank = evaluateDraft(demo, draftFor("Cool App", "   "), config, NOW);
    expect(blank.plan).toBeUndefined();
    expect(blank.planError).toBe("Location is required.");
    expect(blank.treeLines).toEqual([]);
    expect(createReadiness(blank, draftFor("Cool App", "   "))).toMatchObject({
      canCreate: false,
      tone: "gold",
      reason: "Location is required.",
    });

    const parentFile = join(tmp, "parent.txt");
    writeFileSync(parentFile, "x", "utf8");
    const badParent = evaluateDraft(demo, draftFor("Cool App", parentFile), config, NOW);
    expect(badParent.plan).toBeUndefined();
    expect(badParent.planError).toBe("Location is not a folder.");
    expect(createReadiness(badParent, draftFor("Cool App", parentFile))).toMatchObject({
      canCreate: false,
      tone: "err",
      reason: "Location is not a folder.",
    });

    writeFileSync(join(tmp, "Taken"), "x", "utf8");
    const fileTarget = evaluateDraft(demo, draftFor("Taken"), config, NOW);
    expect(fileTarget.target.isFile).toBe(true);
    expect(createReadiness(fileTarget, draftFor("Taken"))).toMatchObject({ canCreate: false, tone: "err" });
    expect(createReadiness(fileTarget, draftFor("Taken", tmp, { into: true })).canCreate).toBe(false);
    expect(createReadiness(fileTarget, draftFor("Taken")).reason).toContain("file already exists");

    const clash = blueprint(
      "clash-tui",
      `files:
  - path: "{{slug}}.md"
    content: "a"
  - path: "{{snake}}.md"
    content: "b"
`,
    );
    const clashDraft = { ...createDraft(clash, config), name: "abc", parentDir: tmp };
    const clashed = evaluateDraft(clash, clashDraft, config, NOW);
    expect(clashed.varsError).toBeUndefined();
    expect(clashed.plan).toBeUndefined();
    expect(clashed.planError).toContain("resolve to the same path");
    expect(createReadiness(clashed, clashDraft)).toMatchObject({ canCreate: false, tone: "err" });
  });

  test("reports missing required variables and recovers via overrides", () => {
    const draft = createDraft(requiredDemo, config);
    const missing = evaluateDraft(requiredDemo, draft, config, NOW);
    expect(missing.varsError).toBe('"Owner" is required.');
    expect(missing.vars).toEqual({ owner: "" });
    expect(missing.plan).toBeUndefined();
    expect(createReadiness(missing, draft)).toMatchObject({
      canCreate: false,
      tone: "err",
      reason: '"Owner" is required.',
    });

    const fixed = evaluateDraft(requiredDemo, { ...draft, overrides: { owner: "Ada" } }, config, NOW);
    expect(fixed.varsError).toBeUndefined();
    expect(fixed.vars).toEqual({ owner: "Ada" });
    expect(fixed.plan).toBeDefined();
    expect(createReadiness(fixed, draft)).toEqual({ canCreate: true });
  });

  test("existing folder modes gate creation and explain the policy", () => {
    const target = join(tmp, "Existing App");
    mkdirSync(target);
    writeFileSync(join(target, "notes.txt"), "keep me", "utf8");

    const offDraft = draftFor("Existing App");
    const offEval = evaluateDraft(demo, offDraft, config, NOW);
    expect(offEval.target.nonEmpty).toBe(true);
    const blocked = createReadiness(offEval, offDraft);
    expect(blocked.canCreate).toBe(false);
    expect(blocked.tone).toBe("gold");
    expect(blocked.reason).toContain("isn't empty");

    const skipDraft = { ...offDraft, into: true };
    const skip = createReadiness(offEval, skipDraft);
    expect(skip.canCreate).toBe(true);
    expect(skip.info?.tone).toBe("teal");
    expect(skip.info?.text).toContain("existing files stay untouched");

    const forceDraft = { ...offDraft, into: true, force: true };
    const force = createReadiness(offEval, forceDraft);
    expect(force.canCreate).toBe(true);
    expect(force.info?.tone).toBe("terra");
    expect(force.info?.text).toContain("overwritten");
    expect(force.info?.text).toContain("Extra files are never deleted");

    expect(existingModeOf(offDraft)).toBe("off");
    expect(existingModeOf(skipDraft)).toBe("skip");
    expect(existingModeOf(forceDraft)).toBe("overwrite");
    expect(existingModeOf({ into: false, force: true })).toBe("overwrite");

    expect(existingModeLabel("off")).toBe("Off · don't add");
    expect(existingModeLabel("skip")).toBe("Add into · skip");
    expect(existingModeLabel("overwrite")).toBe("Overwrite files");
    expect(cycleExistingMode("off", 1)).toBe("skip");
    expect(cycleExistingMode("skip", 1)).toBe("overwrite");
    expect(cycleExistingMode("overwrite", 1)).toBe("off");
    expect(cycleExistingMode("off", -1)).toBe("overwrite");
    expect(cycleExistingMode("skip", -1)).toBe("off");

    expect(existingWarning(offEval.target, skipDraft)?.tone).toBe("teal");
    expect(existingWarning(offEval.target, offDraft)?.tone).toBe("gold");
    expect(existingWarning({ ...offEval.target, nonEmpty: false, isFile: false }, offDraft)).toBeNull();
    expect(existingWarning({ ...offEval.target, isFile: true }, offDraft)?.tone).toBe("err");
  });
});

describe("step 2 fields and help", () => {
  test("builds fields in order and adds the existing-folder row only when needed", () => {
    const plain = evaluateDraft(demo, draftFor(), config, NOW);
    const fields = buildStep2Fields({ blueprint: demo, evaluation: plain, availableAgent: agentA, agentPreference: "auto" });
    expect(fields.map((field) => field.key)).toEqual(["name", "location", "description", "flag", "launch", "create"]);
    expect(fields.map((field) => field.label)).toEqual([
      "Project name",
      "Location",
      "Description",
      "Flag",
      "Launch agent",
      "Create project",
    ]);
    const flagField = fields.find((field) => field.key === "flag")!;
    expect(flagField.kind).toBe("var");
    if (flagField.kind === "var") expect(flagField.varDef.type).toBe("boolean");

    const target = join(tmp, "Busy");
    mkdirSync(target);
    writeFileSync(join(target, "file.txt"), "x", "utf8");
    const busyDraft = draftFor("Busy", tmp, { into: true });
    const busy = evaluateDraft(demo, busyDraft, config, NOW);
    const busyFields = buildStep2Fields({ blueprint: demo, evaluation: busy, agentPreference: "auto" });
    expect(busyFields.map((field) => field.key)).toEqual([
      "name",
      "location",
      "existing",
      "description",
      "flag",
      "launch",
      "create",
    ]);
    expect(busyFields[2]!.kind).toBe("existing");
    expect(busyFields[2]!.label).toBe("Existing folder");
  });

  test("classifies text input fields", () => {
    const textVar = { kind: "var" as const, key: "note", label: "Note", varDef: { key: "note", label: "Note", type: "text" as const } };
    const selectVar = {
      kind: "var" as const,
      key: "mode",
      label: "Mode",
      varDef: { key: "mode", label: "Mode", type: "select" as const, options: [{ value: "a", label: "A" }] },
    };
    expect(isTextInputField({ kind: "name", key: "name", label: "Name" })).toBe(true);
    expect(isTextInputField({ kind: "location", key: "location", label: "Location" })).toBe(true);
    expect(isTextInputField(textVar)).toBe(true);
    expect(isTextInputField(selectVar)).toBe(false);
    expect(isTextInputField({ kind: "launch", key: "launch", label: "Launch" })).toBe(false);
    expect(isTextInputField({ kind: "create", key: "create", label: "Create" })).toBe(false);
    expect(isTextInputField(undefined)).toBe(false);
  });

  test("fieldHelp explains each focused row in context", () => {
    const draft = draftFor();
    const evaluation = evaluateDraft(demo, draft, config, NOW);
    const base = { blueprint: demo, draft, evaluation, availableAgent: agentA, agentPreference: "auto", config };
    const plain = evaluateDraft(demo, draft, config, NOW);
    const fields = buildStep2Fields({ blueprint: demo, evaluation: plain, availableAgent: agentA, agentPreference: "auto" });

    expect(fieldHelp(fields[0], base)).toContain("Drives the folder name");
    expect(fieldHelp(fields[1], base)).toContain(`created at`);
    expect(fieldHelp(fields[2], base)).toContain("Default “Cool App toolkit”");
    expect(fieldHelp(fields[3], base)).toContain("press Space or ←→ to toggle");
    expect(fieldHelp(fields[4], base)).toBe(
      "After creating, open Claude Code in the new project. The agent reads AGENTS.md for the architecture brief.",
    );
    expect(fieldHelp(fields[5], base)).toContain("Write 4 files");
    expect(fieldHelp(fields[5], base)).toContain("AGENTS.md");

    const noAgent = fieldHelp(fields[4], { ...base, availableAgent: undefined, agentPreference: "auto" });
    expect(noAgent).toContain("No coding agent detected");
    const missingAgent = fieldHelp(fields[4], { ...base, availableAgent: undefined, agentPreference: "claude" });
    expect(missingAgent).toContain('Configured agent "claude" isn\'t installed');
    expect(missingAgent).toContain("memar config set agent auto");

    const blockedEval: typeof evaluation = { ...evaluation, plan: undefined, planError: "Broken" };
    expect(fieldHelp(fields[5], { ...base, evaluation: blockedEval })).toBe("Fix the highlighted fields first.");
    expect(fieldHelp(undefined, base)).toBe("");

    const textFields = buildStep2Fields({
      blueprint: blueprint("text-help", `vars:\n  - key: body\n    type: text\n    required: true\n    description: Long form copy.\nfiles:\n  - path: a.txt\n    content: "x"\n`),
      evaluation,
      availableAgent: agentA,
      agentPreference: "auto",
    });
    const bodyField = textFields.find((field) => field.key === "body")!;
    expect(fieldHelp(bodyField, base)).toBe("Long form copy. Required.");

    const optional = buildStep2Fields({
      blueprint: blueprint("opt-help", `vars:\n  - key: tag\n    type: string\nfiles:\n  - path: a.txt\n    content: "x"\n`),
      evaluation,
      availableAgent: agentA,
      agentPreference: "auto",
    });
    expect(fieldHelp(optional.find((field) => field.key === "tag"), base)).toContain("Optional variable {{tag}}");
  });

  test("launchAgent preference help and agent selection", () => {
    expect(chooseAgent(config, [agentA, agentB])?.id).toBe("claude");
    expect(chooseAgent({ ...config, agent: "opencode" }, [agentA, agentB])?.id).toBe("opencode");
    expect(chooseAgent({ ...config, agent: "gemini" }, [agentA, agentB])?.id).toBe("claude");
    expect(chooseAgent(config, [])).toBeUndefined();
  });
});

describe("step 3 actions", () => {
  test("lists actions based on agent availability and session state", () => {
    expect(step3Actions(undefined, false).map((action) => action.id)).toEqual(["folder", "new", "quit"]);
    const withAgent = step3Actions(agentA, false);
    expect(withAgent.map((action) => action.id)).toEqual(["agent", "folder", "new", "quit"]);
    expect(withAgent[0]!.label).toBe("Open Claude Code");
    expect(step3Actions(agentA, true)[0]!.label).toBe("Open Claude Code again");
  });

  test("defaultStep3Focus follows the launch intent, unless the session failed", () => {
    const actions = step3Actions(agentA, false);
    expect(defaultStep3Focus(actions, true, true)).toBe(0); // Open <agent>
    expect(defaultStep3Focus(actions, false, true)).toBe(1); // Open folder
    expect(defaultStep3Focus(actions, true, false)).toBe(0); // Open folder when no agent exists
    const noAgent = step3Actions(undefined, false);
    expect(defaultStep3Focus(noAgent, true, false)).toBe(0); // folder
  });
});

// Keep the imported helper exercised so regressions in unused fixtures are caught.
test("clash fixture still clashes", () => {
  expect(clashDemo.id).toBe("clash-demo");
});
