import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  flagBool,
  flagList,
  flagString,
  parseCommandArgs,
  parseKeyValueOptions,
} from "../args.ts";
import { commandHelp } from "../help.ts";
import { closeActivePrompter, createPrompter, type Prompter } from "../prompts.ts";
import { validateOverrideKeys } from "../overrides.ts";
import {
  bold,
  dim,
  formatBytes,
  gold,
  green,
  keyValueBlock,
  red,
  teal,
} from "../ui.ts";
import {
  detectAgents,
  launchAgentAttached,
  requireAgent,
  selectAgent,
  type DetectedAgent,
} from "../../core/agents.ts";
import {
  collapseHome,
  defaultProjectsDirectory,
  expandHome,
  loadConfig,
  type MemarConfig,
} from "../../core/config.ts";
import {
  detectEditors,
  openInEditor,
  openInTerminalEditor,
  requireEditor,
  type DetectedEditor,
} from "../../core/editors.ts";
import { MemarError, isMemarError } from "../../core/errors.ts";
import { validateProjectName } from "../../core/naming.ts";
import { findBlueprint, loadRegistry, type Registry } from "../../core/registry.ts";
import { shouldRunSetup, runCommands } from "../../core/runner.ts";
import {
  applyPlan,
  inspectPlan,
  isFilesystemRoot,
  planScaffold,
  type PlanAfterStep,
  type ScaffoldPlan,
} from "../../core/scaffold.ts";
import {
  dismissDefaultSuggestion,
  getDefaultBlueprintInfo,
  recordProjectCreated,
  setDefaultBlueprint,
} from "../../core/state.ts";
import {
  summarizeBlueprint,
  type LoadedBlueprint,
} from "../../core/template.ts";
import {
  checkBlueprintToolchains,
  installToolchain,
  type DetectedToolchain,
} from "../../core/toolchain.ts";
import { resolveVariables, type VarInput } from "../../core/variables.ts";

type TargetState = "missing" | "empty" | "non-empty" | "file";

function inspectTarget(dir: string): TargetState {
  if (!existsSync(dir)) return "missing";
  try {
    const stats = statSync(dir);
    if (!stats.isDirectory()) return "file";
    return readdirSync(dir).length > 0 ? "non-empty" : "empty";
  } catch {
    return "missing";
  }
}

async function pickBlueprintInteractive(
  registry: Registry,
  prompter: Prompter,
  config: MemarConfig,
): Promise<LoadedBlueprint> {
  const defaultInfo = getDefaultBlueprintInfo(undefined, config);
  if (defaultInfo) {
    const preferred = registry.blueprints.find((bp) => bp.id === defaultInfo.blueprintId);
    if (preferred) {
      const label = defaultInfo.source === "pinned"
        ? `your default`
        : `your usual (${defaultInfo.count} projects built)`;
      const useDefault = await prompter.confirm(
        `Use ${preferred.name} (${preferred.id}) — ${label}?`,
        true,
        "Say no to pick a different blueprint.",
      );
      if (useDefault) return preferred;
    }
  }

  console.log(`\n${bold("Choose a blueprint")} ${dim(`· ${registry.blueprints.length} available`)}`);
  registry.blueprints.forEach((blueprint, index) => {
    const summary = summarizeBlueprint(blueprint);
    const runtime = summary.runtime ? ` / ${summary.runtime}` : "";
    const badges: string[] = [];
    if (defaultInfo?.blueprintId === summary.id) badges.push(teal("★ default"));
    if (summary.source === "custom") badges.push(gold("custom"));
    const badgeText = badges.length > 0 ? `  ${badges.join(" · ")}` : "";
    console.log(
      `  ${gold(String(index + 1).padStart(2))}  ${bold(summary.id.padEnd(26))} ${summary.name} ${dim(`· ${summary.language}${runtime} · ${summary.fileCount} files`)}${badgeText}`,
    );
  });
  console.log(dim("  Type a number, or any blueprint id, name or language."));
  for (;;) {
    const answer = await prompter.ask("Blueprint");
    if (/^\d+$/.test(answer)) {
      const index = Number(answer);
      if (index >= 1 && index <= registry.blueprints.length) return registry.blueprints[index - 1]!;
      console.log(red(`  Enter a number between 1 and ${registry.blueprints.length}.`));
      continue;
    }
    try {
      return findBlueprint(answer, registry);
    } catch (error) {
      if (!isMemarError(error)) throw error;
      console.log(red(`  ${error.message}`));
      if (error.hint) console.log(dim(`  ${error.hint}`));
    }
  }
}

async function askProjectName(prompter: Prompter, defaultName: string): Promise<string> {
  for (;;) {
    const answer = await prompter.ask("Project name", { defaultValue: defaultName });
    const problem = validateProjectName(answer);
    if (!problem) return answer;
    console.log(red(`  ${problem}`));
  }
}

interface PromptVariablesInput {
  blueprint: LoadedBlueprint;
  name: string;
  author: string;
  now: Date;
  overrides: Record<string, VarInput>;
  prompter: Prompter;
}

async function promptVariables(input: PromptVariablesInput): Promise<Record<string, VarInput>> {
  const { blueprint, name, author, now, prompter } = input;
  const collected: Record<string, VarInput> = { ...input.overrides };

  for (const def of blueprint.vars) {
    if (Object.prototype.hasOwnProperty.call(input.overrides, def.key)) continue;
    const resolved = resolveVariables(blueprint, { name, author, now, overrides: collected });
    const current = resolved.vars[def.key];
    const help = def.description;

    if (def.type === "boolean") {
      const defaultBool = typeof current === "boolean" ? current : Boolean(def.default);
      collected[def.key] = await prompter.confirm(def.label, defaultBool, help);
      continue;
    }

    if (def.type === "select") {
      const options = def.options ?? [];
      const defaultIndex = Math.max(0, options.findIndex((option) => option.value === def.default));
      const chosen = await prompter.select(
        def.label,
        options.map((option) => ({ value: option.value, label: option.label, hint: option.value === option.label ? undefined : option.value })),
        defaultIndex,
        help,
      );
      collected[def.key] = chosen;
      continue;
    }

    const hasDefault = def.default !== undefined;
    const defaultDisplay = hasDefault ? String(current ?? "") : undefined;
    const promptHelp = def.placeholder
      ? `${help ? `${help} ` : ""}Example: ${def.placeholder}`
      : help;
    for (;;) {
      const answer = await prompter.ask(def.label, { defaultValue: defaultDisplay, help: promptHelp });
      if (def.required && answer.trim() === "") {
        console.log(red(`  ${def.label} is required.`));
        continue;
      }
      collected[def.key] = answer;
      break;
    }
  }

  return collected;
}

function printPlanSummary(blueprint: LoadedBlueprint, plan: ScaffoldPlan, agent: DetectedAgent | undefined): void {
  const runtime = blueprint.runtime ? ` / ${blueprint.runtime}` : "";
  console.log("");
  console.log(`  ${bold(plan.name)}  ${dim("→")}  ${teal(collapseHome(plan.targetDir))}`);
  const rows = [
    { label: "Blueprint", value: `${plan.blueprintName} ${dim(`(${plan.blueprintId})`)}` },
    { label: "Stack", value: `${plan.language}${runtime} · ${plan.category}` },
    { label: "Files", value: `${plan.files.length} files · ${formatBytes(plan.totalBytes)}` },
    { label: "Folders", value: String(plan.directories.length) },
  ];
  if (blueprint.vars.length > 0) {
    rows.push({
      label: "Variables",
      value: blueprint.vars
        .map((def) => `${teal(def.key)}=${String(plan.vars[def.key] ?? "") || dim("(empty)")}`)
        .join("  "),
    });
  }
  rows.push({ label: "Agent", value: agent ? `${agent.name} ${dim("(launches after creating)")}` : dim("not now") });
  console.log(keyValueBlock(rows, "    ").join("\n"));
}

function printCreated(plan: ScaffoldPlan, created: string[], skipped: string[], bytes: number, durationMs: number): void {
  console.log("");
  console.log(`  ${green("✓")} ${bold(`Created ${plan.name}`)} ${dim("in")} ${collapseHome(plan.targetDir)}`);
  console.log(
    keyValueBlock(
      [
        { label: "Blueprint", value: `${plan.blueprintName} ${dim(`(${plan.blueprintId})`)}` },
        {
          label: "Files",
          value: `${bold(String(created.length))} created${skipped.length > 0 ? ` · ${gold(String(skipped.length))} kept` : ""} · ${formatBytes(bytes)}`,
        },
        { label: "Folders", value: String(plan.directories.length) },
        { label: "Elapsed", value: `${durationMs} ms` },
      ],
      "    ",
    ).join("\n"),
  );

  if (skipped.length > 0) {
    console.log(`\n    ${gold("Kept existing files (not overwritten)")}`);
    const shown = skipped.slice(0, 8);
    for (const path of shown) console.log(`      ${gold("–")} ${path}`);
    if (skipped.length > shown.length) console.log(dim(`      … and ${skipped.length - shown.length} more`));
  }

  if (plan.after.length > 0) {
    console.log(`\n  ${bold("Next steps")}`);
    for (const command of plan.after) console.log(`    ${teal("›")} ${command}`);
  }
}

function cancelled(json: boolean): number {
  if (json) console.log(JSON.stringify({ ok: true, cancelled: true }, null, 2));
  else console.log(dim("Cancelled — nothing was written."));
  return 0;
}

function printToolchainStatus(tools: DetectedToolchain[]): void {
  if (tools.length === 0) return;
  const line = tools
    .map((tool) =>
      tool.installed
        ? `${green("✓")} ${tool.name}${tool.version ? dim(` ${tool.version}`) : ""}`
        : `${gold("!")} ${tool.name} ${dim("(missing)")}`,
    )
    .join("   ");
  console.log(`    ${dim("Tools")}      ${line}`);
}

async function handleMissingToolchains(
  missing: DetectedToolchain[],
  interactive: boolean,
  prompterFn: () => Prompter,
  closePromptsFn: () => void,
): Promise<void> {
  if (missing.length === 0) return;
  console.log(`\n  ${gold("!")} ${bold("Missing compiler/runtime tools")}`);
  for (const tool of missing) {
    if (tool.canAutoInstall && tool.installMethod) {
      console.log(`    ${gold("•")} ${bold(tool.name)} — ${dim(tool.installMethod.source)}`);
      console.log(`      ${dim(tool.installMethod.command)}`);
      if (interactive) {
        const shouldInstall = await prompterFn().confirm(`Install ${tool.name} from its official source now?`, false);
        if (shouldInstall) {
          closePromptsFn();
          console.log(dim(`\n    Running ${tool.installMethod.command}…\n`));
          try {
            const res = await installToolchain(tool.id, { confirmed: true, inheritStdio: true });
            console.log(
              res.ok
                ? `\n    ${green("✓")} ${tool.name} installed${res.toolchain.version ? ` (${res.toolchain.version})` : ""}.`
                : `\n    ${red("✗")} Installer exited with code ${res.exitCode}.`,
            );
          } catch (error) {
            console.log(`    ${red("✗")} ${isMemarError(error) ? error.message : String(error)}`);
          }
        }
      }
    } else {
      console.log(`    ${gold("•")} ${bold(tool.name)} — ${dim(tool.manualNote ?? `Official download: ${tool.officialUrl}`)}`);
    }
  }
}

export async function runNewCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "yes", alias: "y", type: "boolean" },
    { name: "set", type: "multi", valueName: "key=value" },
    { name: "author", type: "value", valueName: "name" },
    { name: "into", type: "boolean" },
    { name: "no-meta", type: "boolean" },
    { name: "dry-run", type: "boolean" },
    { name: "force", type: "boolean" },
    { name: "agent", type: "optional", valueName: "id" },
    { name: "no-agent", type: "boolean" },
    { name: "editor", type: "optional", valueName: "id" },
    { name: "run-after", type: "boolean" },
    { name: "no-run-after", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);

  if (flagBool(flags, "help")) {
    console.log(commandHelp("new"));
    return 0;
  }

  const json = flagBool(flags, "json");
  const dryRun = flagBool(flags, "dry-run");
  const yes = dryRun || flagBool(flags, "yes");
  const noAgent = flagBool(flags, "no-agent");
  const editorFlag = flags.editor;
  const runAfterFlag = flagBool(flags, "run-after");
  const noRunAfterFlag = flagBool(flags, "no-run-after");
  const authorFlag = flagString(flags, "author");
  const agentFlag = flags.agent;
  const force = flagBool(flags, "force");
  let into = flagBool(flags, "into") || force;

  if (dryRun && (runAfterFlag || agentFlag !== undefined || editorFlag !== undefined)) {
    throw new MemarError("USAGE", "--dry-run cannot launch commands, agents or editors.");
  }
  if (json && (runAfterFlag || editorFlag !== undefined)) {
    throw new MemarError("USAGE", "--json cannot be combined with --run-after or --editor.");
  }
  if (runAfterFlag && noRunAfterFlag) {
    throw new MemarError("USAGE", "--run-after and --no-run-after cannot be used together.");
  }
  if (noAgent && agentFlag !== undefined) {
    throw new MemarError("USAGE", "--agent and --no-agent cannot be used together.");
  }
  if (authorFlag !== undefined && authorFlag.trim() === "") {
    throw new MemarError("USAGE", "--author cannot be empty.");
  }
  if (positionals.length > 2) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[2]}".`, {
      hint: "Usage: memar new [blueprint] [folder] [options]",
    });
  }
  if (typeof agentFlag === "string" && agentFlag.trim() === "") {
    throw new MemarError("USAGE", "--agent= needs an agent id or command.", {
      hint: "Use --agent (no value) for the configured agent, or --agent=opencode for a specific one.",
    });
  }
  if (agentFlag !== undefined && json) {
    throw new MemarError("USAGE", "--agent cannot be combined with --json because the agent runs attached to this terminal.", {
      hint: "Create with --json, then start your agent inside the project folder.",
    });
  }

  const config: MemarConfig = loadConfig();
  const author = authorFlag?.trim() || config.author;
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !yes && !json;
  const registry = loadRegistry();
  let prompter: Prompter | undefined;
  const prompts = (): Prompter => {
    if (!prompter) prompter = createPrompter();
    return prompter;
  };
  const closePrompts = (): void => {
    if (prompter) {
      prompter.close();
      prompter = undefined;
    } else {
      closeActivePrompter();
    }
  };

  try {
    const [blueprintArg, dirArg] = positionals;
    const detected = interactive ? detectAgents() : [];

    // ---- 1. Blueprint ------------------------------------------------------
    let blueprint: LoadedBlueprint;
    if (blueprintArg) {
      blueprint = findBlueprint(blueprintArg, registry);
    } else if (interactive) {
      blueprint = await pickBlueprintInteractive(registry, prompts(), config);
    } else {
      throw new MemarError("USAGE", "Blueprint is required in non-interactive mode.", {
        hint: "Pass a blueprint id, for example: memar new typescript-bun-cli ./my-app -y. Run `memar list` to see blueprints.",
      });
    }

    // ---- 2. Overrides from --set ------------------------------------------
    const overridesRaw = parseKeyValueOptions(flagList(flags, "set"));
    validateOverrideKeys(blueprint, overridesRaw);

    // ---- 3. Explicit agent (fail before writing anything) ------------------
    let agent: DetectedAgent | undefined;
    let askAgentPrompt = false;
    if (noAgent) {
      agent = undefined;
    } else if (typeof agentFlag === "string") {
      const wanted = agentFlag.trim();
      agent = requireAgent(wanted, { explicit: wanted !== "auto" });
    } else if (agentFlag === true) {
      agent = requireAgent(config.agent, { explicit: config.agent !== "auto" });
    } else if (interactive && detected.length > 0) {
      askAgentPrompt = true;
    }

    // ---- 4. Target folder and project name --------------------------------
    let targetDir: string;
    let projectName: string;

    if (dirArg) {
      targetDir = resolve(expandHome(dirArg));
      if (isFilesystemRoot(targetDir)) {
        throw new MemarError("USAGE", "Refusing to scaffold directly into a drive or filesystem root.", {
          hint: "Pass a project folder inside it, for example D:/projects/my-app.",
        });
      }
      projectName = basename(targetDir);
      const problem = validateProjectName(projectName);
      if (problem) {
        throw new MemarError("USAGE", `Folder name "${projectName}" cannot be used as a project name: ${problem}`, {
          hint: "Choose a folder whose name starts with a letter and uses letters, digits, spaces, dots, dashes or underscores.",
        });
      }
      const state = inspectTarget(targetDir);
      if (state === "file") {
        throw new MemarError("TARGET_NOT_DIRECTORY", `Target exists and is not a folder: ${targetDir}`, {
          hint: "Choose another project name or location.",
        });
      }
      if (state === "non-empty" && !into && !force && interactive) {
        const useExisting = await prompts().confirm(
          `"${collapseHome(targetDir)}" already exists and is not empty. Add project files into it?`,
          false,
          "Existing files are never deleted; files with the same name are skipped.",
        );
        if (!useExisting) {
          closePrompts();
          return cancelled(json);
        }
        into = true;
      }
    } else if (interactive) {
      const p = prompts();
      const defaultParent = defaultProjectsDirectory(config);
      let parent = defaultParent;
      for (;;) {
        const answer = await p.ask("Parent folder", {
          defaultValue: collapseHome(defaultParent),
          help: "The project folder will be created inside this folder.",
        });
        parent = resolve(expandHome(answer || defaultParent));
        if (isFilesystemRoot(parent)) {
          console.log(red("  Choose a folder inside the drive, not a drive or filesystem root."));
          continue;
        }
        if (existsSync(parent) && !statSync(parent).isDirectory()) {
          console.log(red("  That path is a file, not a folder."));
          continue;
        }
        break;
      }

      for (;;) {
        const name = await askProjectName(p, "my-app");
        const candidate = resolve(parent, name);
        const state = inspectTarget(candidate);
        if (state === "file") {
          console.log(red(`  A file named "${name}" already exists in that folder.`));
          continue;
        }
        if (state === "non-empty" && !into && !force) {
          const useExisting = await p.confirm(
            `"${name}" already exists and is not empty. Add project files into it?`,
            false,
            "Existing files are never deleted; files with the same name are skipped.",
          );
          if (!useExisting) continue;
          into = true;
        }
        targetDir = candidate;
        projectName = name;
        break;
      }
    } else {
      throw new MemarError("USAGE", "Target folder is required in non-interactive mode.", {
        hint: "Example: memar new typescript-bun-cli ./my-app -y",
      });
    }

    // ---- 5. Variables -------------------------------------------------------
    const now = new Date();
    let collected: Record<string, VarInput> = { ...overridesRaw };
    if (interactive) {
      collected = await promptVariables({
        blueprint,
        name: projectName,
        author,
        now,
        overrides: collected,
        prompter: prompts(),
      });

      if (askAgentPrompt) {
        const preferred = selectAgent(config.agent, detected) ?? detected[0]!;
        const notFoundNote =
          config.agent !== "auto" && config.agent !== preferred.id
            ? ` (configured agent "${config.agent}" was not found)`
            : "";
        const wantsAgent = await prompts().confirm(
          `Launch ${preferred.name} in the project when done?${notFoundNote}`,
          config.launchAgent,
        );
        agent = wantsAgent ? preferred : undefined;
      }
    }

    // ---- 6. Plan (pure): render + validate everything before writing -------
    const plan = planScaffold({
      blueprint,
      targetDir,
      name: projectName,
      author,
      overrides: collected,
      includeMeta: !flagBool(flags, "no-meta"),
      now,
    });

    if (dryRun) {
      const files = inspectPlan(plan, { into, force });
      const bytes = files.reduce((sum, f) => sum + (f.action === "skip" ? 0 : f.bytes), 0);
      if (json) {
        console.log(JSON.stringify({ ok: true, dryRun, targetDir, files, bytes, after: plan.after }, null, 2));
      } else {
        console.log(`Dry run for ${targetDir} (${formatBytes(bytes)} to write)`);
        for (const f of files) console.log(`  ${f.action.padEnd(10)} ${f.path}`);
      }
      return 0;
    }

    if (interactive) {
      printPlanSummary(blueprint, plan, agent);
      if (!(await prompts().confirm("Create this project?", true))) {
        closePrompts();
        return cancelled(json);
      }
    }
    closePrompts();

    // ---- 7. Write ------------------------------------------------------------
    const result = applyPlan(plan, { into, force });
    const usageResult = recordProjectCreated(
      { blueprintId: blueprint.id, name: plan.name, targetDir: plan.targetDir, now },
      config,
    );
    const toolchains = checkBlueprintToolchains({
      language: blueprint.language,
      runtime: blueprint.runtime,
      requires: blueprint.requires,
      after: plan.after,
    });
    const missingTools = toolchains.filter((tool) => !tool.installed);

    if (json) {
      const payload = {
        ok: true,
        project: {
          name: plan.name,
          targetDir: plan.targetDir,
          blueprint: {
            id: plan.blueprintId,
            name: plan.blueprintName,
            language: plan.language,
            category: plan.category,
          },
          author,
          vars: plan.vars,
          directories: plan.directories.map((dir) => dir.path),
          files: plan.files.map((file) => ({ path: file.path, bytes: file.bytes, kind: file.kind })),
          after: plan.after,
          ...(plan.afterSteps ? { afterSteps: plan.afterSteps } : {}),
          createdAt: plan.createdAt,
        },
        toolchains,
        usage: { count: usageResult.count, shouldSuggestDefault: usageResult.shouldSuggestDefault },
        result,
      };
      console.log(JSON.stringify(payload, null, 2));
      return 0;
    }

    printCreated(plan, result.created, result.skipped, result.bytes, result.durationMs);
    printToolchainStatus(toolchains);
    const metadata = plan.files.filter(file => file.kind !== "source" && result.created.includes(file.path));
    if (metadata.length) {
      console.log(dim(`    Added ${metadata.map(file => file.path).join(" and ")} for your coding agent.`));
    }

    // ---- 8. Check missing compilers/runtimes -------------------------------
    if (missingTools.length > 0) {
      await handleMissingToolchains(missingTools, interactive, prompts, closePrompts);
    }

    // ---- 9. Optional post-scaffold commands --------------------------------
    const afterSteps: PlanAfterStep[] = plan.afterSteps ?? plan.after.map((command) => ({ command }));
    const setupCommands = afterSteps
      .filter(shouldRunSetup)
      .map((step) => step.command);

    let shouldRunAfter = false;
    if (setupCommands.length > 0 && !noRunAfterFlag) {
      if (runAfterFlag) {
        shouldRunAfter = true;
      } else if (interactive) {
        console.log(`\n  ${bold("Setup commands ready to run")}`);
        for (const cmd of setupCommands) console.log(`    ${teal("›")} ${cmd}`);
        shouldRunAfter = await prompts().confirm(
          `Run ${setupCommands.length} setup command${setupCommands.length === 1 ? "" : "s"} now?`,
          false,
        );
      }
    }

    let setupFailed = false;
    if (shouldRunAfter && setupCommands.length > 0) {
      closePrompts();
      console.log("");
      const cmdResults = await runCommands(setupCommands, {
        cwd: plan.targetDir,
        inheritStdio: true,
        stopOnError: true,
        onStepStart: (cmd, index, total) => {
          console.log(`  ${teal("›")} ${dim(`[${index + 1}/${total}]`)} ${bold(cmd)}`);
        },
        onStepDone: (res) => {
          if (res.missingTool) {
            console.log(`  ${gold("!")} Skipped — "${res.missingTool}" is not installed on PATH.`);
          } else if (!res.ok) {
            console.log(`  ${red("✗")} Exited with code ${res.exitCode}.`);
          } else {
            console.log(`  ${green("✓")} Done ${dim(`(${res.durationMs} ms)`)}`);
          }
        },
      });
      const failedCmd = cmdResults.find((item) => !item.ok);
      if (failedCmd) {
        setupFailed = true;
        console.log(dim("    You can re-run failed commands inside the project folder."));
      }
    }

    // ---- 10. Smart default blueprint suggestion ----------------------------
    if (interactive && usageResult.shouldSuggestDefault) {
      console.log("");
      const pin = await prompts().confirm(
        `You've built ${usageResult.count} projects with ${blueprint.name}. Make it your default?`,
        true,
        "You can change or clear it anytime with `memar config set defaultBlueprint -`.",
      );
      if (pin) {
        setDefaultBlueprint(blueprint.id);
        console.log(`  ${green("✓")} ${bold(blueprint.name)} is now your default blueprint.`);
      } else {
        dismissDefaultSuggestion(blueprint.id);
      }
    }

    closePrompts();

    // ---- 11. Optional editor open ------------------------------------------
    let chosenEditor: DetectedEditor | undefined;
    if (typeof editorFlag === "string" && editorFlag.trim()) {
      chosenEditor = requireEditor(editorFlag.trim(), { explicit: editorFlag.trim() !== "auto" });
    } else if (editorFlag === true) {
      chosenEditor = requireEditor(config.editor, { explicit: config.editor !== "auto" });
    } else if (interactive) {
      const detectedEditors = detectEditors();
      if (detectedEditors.length > 0) {
        const wantsEditor = await prompts().confirm("Open this project in a code editor?", false);
        if (wantsEditor) {
          if (detectedEditors.length === 1) {
            chosenEditor = detectedEditors[0];
          } else {
            const pickedId = await prompts().select(
              "Choose an editor",
              detectedEditors.map((ed) => ({ value: ed.id, label: ed.name, hint: ed.command })),
              Math.max(0, detectedEditors.findIndex((ed) => ed.id === config.editor)),
            );
            chosenEditor = detectedEditors.find((ed) => ed.id === pickedId);
          }
        }
        closePrompts();
      }
    }

    if (chosenEditor) {
      console.log(`\n  ${teal("◆")} Opening ${bold(chosenEditor.name)}…`);
      if (chosenEditor.terminal) {
        await openInTerminalEditor(plan.targetDir, chosenEditor);
      } else {
        openInEditor(plan.targetDir, chosenEditor);
      }
    }

    if (!noAgent && agentFlag === undefined && config.launchAgent && detected.length === 0 && interactive) {
      console.log(dim("\n  No coding agent detected. Run `memar agents` for install hints."));
    }

    if (agent) {
      console.log(`\n  ${teal("◆")} Launching ${bold(agent.name)} in ${collapseHome(plan.targetDir)} ${dim("(reads AGENTS.md)")}`);
      console.log(dim("    Exit the agent session to return to the terminal."));
      const exitCode = await launchAgentAttached(plan.targetDir, agent);
      console.log(
        exitCode === 0
          ? `  ${green("✓")} ${agent.name} exited.`
          : `  ${gold("•")} ${agent.name} exited with code ${exitCode}.`,
      );
    }

    return setupFailed ? 1 : 0;
  } finally {
    closePrompts();
  }
}
