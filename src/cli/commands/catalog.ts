import { join } from "node:path";
import {
  flagBool,
  flagList,
  flagString,
  parseCommandArgs,
  parseKeyValueOptions,
} from "../args.ts";
import { commandHelp } from "../help.ts";
import { validateOverrideKeys } from "../overrides.ts";
import {
  bold,
  dim,
  formatBytes,
  gold,
  keyValueBlock,
  muted,
  padEnd,
  padStart,
  teal,
  truncate,
} from "../ui.ts";
import { collapseHome, defaultProjectsDirectory, loadConfig } from "../../core/config.ts";
import { MemarError, errorMessage } from "../../core/errors.ts";
import { findBlueprint, loadRegistry, type BlueprintIssue } from "../../core/registry.ts";
import { planScaffold, type PlanFile, type ScaffoldPlan } from "../../core/scaffold.ts";
import { summarizeBlueprint, type LoadedBlueprint, type TemplateSummary } from "../../core/template.ts";
import { asciiTreeLines, buildTree, type TreeNode } from "../../core/tree.ts";

function stackLabel(summary: Pick<TemplateSummary, "language" | "runtime">): string {
  return summary.runtime ? `${summary.language} / ${summary.runtime}` : summary.language;
}

function printFileRows(files: Array<{ path: string; bytes: number; summary?: string }>): void {
  if (files.length === 0) {
    console.log(dim("  (no files)"));
    return;
  }
  const columns = process.stdout.columns && process.stdout.columns > 50 ? process.stdout.columns : 100;
  const widest = files.reduce((max, file) => Math.max(max, file.path.length), 0);
  const pathWidth = Math.min(40, Math.max(12, widest));
  const summaryWidth = Math.max(16, columns - pathWidth - 16);
  for (const file of files) {
    const path = padEnd(truncate(file.path, pathWidth), pathWidth);
    const size = padStart(formatBytes(file.bytes), 9);
    const summary = file.summary ? `  ${dim(truncate(file.summary, summaryWidth))}` : "";
    console.log(`  ${teal(path)}  ${muted(size)}${summary}`);
  }
}

function printTree(tree: TreeNode[]): void {
  for (const line of asciiTreeLines(tree)) {
    const match = /^([│ ]*[├└]─ )(.+)$/.exec(line);
    if (!match) {
      console.log(`  ${line}`);
      continue;
    }
    const [, prefix, rest] = match;
    const name = rest!.endsWith("/") ? bold(teal(rest!)) : rest!;
    console.log(`  ${dim(prefix!)}${name}`);
  }
}

function printVariables(blueprint: LoadedBlueprint): void {
  console.log(`\n${bold("Variables")}`);
  if (blueprint.vars.length === 0) {
    console.log(dim("  No custom variables — only the built-ins (name, slug, snake, pascal, camel, title, author, year, date)."));
    return;
  }
  const width = Math.max(8, ...blueprint.vars.map((def) => def.key.length));
  for (const def of blueprint.vars) {
    const meta: string[] = [dim(def.type)];
    if (def.type === "select") {
      meta.push(`default ${bold(String(def.default ?? ""))}`);
      const options = (def.options ?? []).map((option) => option.value).join(", ");
      meta.push(`options: ${options}`);
    } else if (def.type === "boolean") {
      meta.push(`default ${def.default === true ? "true" : "false"}`);
    } else if (def.default !== undefined) {
      meta.push(`default ${teal(JSON.stringify(def.default))}`);
    } else {
      meta.push(dim(def.required ? "required" : "no default"));
    }
    if (def.required && def.type !== "boolean" && def.type !== "select" && def.default !== undefined) {
      meta.push(gold("required"));
    }
    console.log(`  ${teal(padEnd(def.key, width))}  ${meta.join("  ")}`);
    if (def.description) console.log(`  ${" ".repeat(width)}  ${muted(def.description)}`);
    if (def.placeholder) console.log(`  ${" ".repeat(width)}  ${dim(`example: ${def.placeholder}`)}`);
    if (def.type === "select" && def.options?.some((option) => option.label !== option.value)) {
      const labels = def.options
        .filter((option) => option.label !== option.value)
        .map((option) => `${option.value} = ${option.label}`);
      console.log(`  ${" ".repeat(width)}  ${dim(labels.join(" · "))}`);
    }
  }
}

function printIssueList(issues: BlueprintIssue[]): void {
  if (issues.length === 0) return;
  console.log(`\n${gold("!")} ${bold(`${issues.length} blueprint ${issues.length === 1 ? "file" : "files"} could not be loaded`)}`);
  for (const issue of issues.slice(0, 6)) {
    console.log(`  ${gold("•")} ${collapseHome(issue.file)}`);
    console.log(`    ${issue.message}`);
    if (issue.hint) console.log(`    ${dim(issue.hint)}`);
  }
  if (issues.length > 6) console.log(dim(`  … and ${issues.length - 6} more`));
  console.log(dim("  Fix or remove them, then run `memar list` again. `memar templates validate <file>` checks one file."));
}

/* ---------------------------------- list --------------------------------- */

function renderSummaryRow(summary: TemplateSummary): string {
  const id = padEnd(truncate(summary.id, 26), 26);
  const name = padEnd(truncate(summary.name, 30), 30);
  const stack = padEnd(truncate(stackLabel(summary), 22), 22);
  return `  ${teal(id)}  ${bold(name)}  ${dim(stack)}  ${padStart(String(summary.fileCount), 2)} ${dim("files")}`;
}

export function runListCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "builtin", type: "boolean" },
    { name: "custom", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("list"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar list [--builtin | --custom] [--json]",
    });
  }
  const builtinOnly = flagBool(flags, "builtin");
  const customOnly = flagBool(flags, "custom");
  if (builtinOnly && customOnly) {
    throw new MemarError("USAGE", "Choose either --builtin or --custom, not both.");
  }

  const registry = loadRegistry();
  const summaries = registry.blueprints
    .map(summarizeBlueprint)
    .filter((summary) => (builtinOnly ? summary.source === "builtin" : customOnly ? summary.source === "custom" : true));

  if (flagBool(flags, "json")) {
    console.log(JSON.stringify(summaries, null, 2));
    return 0;
  }

  const builtins = summaries.filter((summary) => summary.source === "builtin");
  const custom = summaries
    .filter((summary) => summary.source === "custom")
    .sort((a, b) => a.id.localeCompare(b.id));

  console.log(`\n${teal("◆")} ${bold("Blueprints")} ${dim(`· ${summaries.length} available${custom.length > 0 ? ` · ${custom.length} custom` : ""}`)}`);

  if (builtins.length > 0) {
    console.log(`\n${bold("Built-in presets")} ${dim(`(${builtins.length})`)}`);
    for (const summary of builtins) console.log(renderSummaryRow(summary));
  }

  if (!builtinOnly) {
    console.log(`\n${bold("Custom blueprints")} ${dim(`(${custom.length}) · ${collapseHome(registry.templatesDirectory)}`)}`);
    if (custom.length === 0) {
      console.log(dim("  No custom blueprints yet. Add one with: memar templates add <file.yaml>"));
    } else {
      for (const summary of custom) console.log(renderSummaryRow(summary));
    }
  }

  if (!builtinOnly) printIssueList(registry.issues);

  console.log(dim("\n  memar show <id> for details · memar preview <id> to dry-run · memar new <id> <folder> to create"));
  return 0;
}

/* ---------------------------------- show --------------------------------- */

export function runShowCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "raw", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("show"));
    return 0;
  }
  if (positionals.length === 0) {
    throw new MemarError("USAGE", "Blueprint is required.", {
      hint: "Usage: memar show <blueprint> · Run `memar list` to see ids.",
    });
  }
  if (positionals.length > 1) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[1]}".`, {
      hint: "Usage: memar show <blueprint>",
    });
  }
  const blueprint = findBlueprint(positionals[0]!, loadRegistry());

  if (flagBool(flags, "json")) {
    const summary = summarizeBlueprint(blueprint);
    console.log(JSON.stringify({ ...summary, version: blueprint.version, raw: blueprint.raw, filePath: blueprint.filePath ?? null, guide: blueprint.guide ?? null, variables: blueprint.vars, fileDefs: blueprint.files, directoryDefs: blueprint.directories }, null, 2));
    return 0;
  }
  if (flagBool(flags, "raw")) {
    console.log(blueprint.raw.replace(/\r\n/g, "\n").replace(/\n$/, ""));
    return 0;
  }

  const summary = summarizeBlueprint(blueprint);
  console.log(`\n${teal("◆")} ${bold(summary.name)}`);
  console.log(dim(`  ${summary.description}`));
  console.log("");
  console.log(
    keyValueBlock(
      [
        { label: "id", value: summary.id },
        {
          label: "source",
          value:
            blueprint.source === "builtin"
              ? "built-in preset"
              : `custom${blueprint.filePath ? ` ${dim(`(${collapseHome(blueprint.filePath)})`)}` : ""}`,
        },
        { label: "stack", value: `${stackLabel(summary)} · ${summary.category}` },
        { label: "files", value: `${summary.fileCount} files · ${summary.dirCount} folders` },
        { label: "tags", value: summary.tags.length > 0 ? summary.tags.join(", ") : dim("—") },
      ],
      "  ",
    ).join("\n"),
  );
  if (blueprint.author) console.log(`  ${muted("author".padEnd(6))}  ${blueprint.author}`);

  printVariables(blueprint);

  if (blueprint.directories.length > 0) {
    console.log(`\n${bold("Declared folders")}`);
    const width = Math.max(...blueprint.directories.map((dir) => dir.path.length));
    for (const dir of blueprint.directories) {
      const when = dir.when ? `  ${dim(`when ${dir.when}`)}` : "";
      const note = dir.summary ? `  ${dim(dir.summary)}` : "";
      console.log(`  ${teal(padEnd(dir.path, width))}${when}${note}`);
    }
  }

  console.log(`\n${bold("Files")} ${dim(`(${blueprint.files.length})`)}`);
  printFileRows(
    blueprint.files.map((file) => {
      const row: { path: string; bytes: number; summary?: string } = {
        path: file.path,
        bytes: Buffer.byteLength(file.content, "utf8"),
      };
      const extra = [
        file.mode ? `mode ${file.mode}` : undefined,
        file.when ? `only when ${file.when}` : undefined,
        file.summary,
      ]
        .filter(Boolean)
        .join(" · ");
      if (extra) row.summary = extra;
      return row;
    }),
  );

  if (blueprint.after.length > 0) {
    console.log(`\n${bold("Commands after scaffolding")}`);
    for (const command of blueprint.after) console.log(`  ${teal("›")} ${command}`);
  }

  if (blueprint.guide && blueprint.guide.trim() !== "") {
    console.log(`\n${bold("Agent conventions")} ${dim("(written into AGENTS.md)")}`);
    for (const line of blueprint.guide.trim().split(/\r?\n/)) console.log(`  ${line}`);
  }

  console.log(
    dim(
      `\n  memar new ${summary.id} <folder> to create · memar preview ${summary.id} to dry-run · memar show ${summary.id} --raw for source`,
    ),
  );
  return 0;
}

/* --------------------------------- preview ------------------------------- */

function renderPlan(plan: ScaffoldPlan, blueprint: LoadedBlueprint, showFiles: boolean): string[] {
  const lines: string[] = [];
  const runtime = blueprint.runtime ? ` / ${blueprint.runtime}` : "";
  lines.push("");
  lines.push(`  ${bold(plan.name)}  ${dim("→")}  ${teal(collapseHome(plan.targetDir))} ${gold("(preview — not created)")}`);
  lines.push("");
  const rows = [
    { label: "Blueprint", value: `${plan.blueprintName} ${dim(`(${plan.blueprintId})`)}` },
    { label: "Stack", value: `${plan.language}${runtime} · ${plan.category}` },
    { label: "Size", value: `${plan.files.length} files · ${plan.directories.length} folders · ${formatBytes(plan.totalBytes)}` },
  ];
  const varKeys = Object.keys(plan.vars);
  if (varKeys.length > 0) {
    rows.push({
      label: "Variables",
      value: varKeys.map((key) => `${teal(key)}=${String(plan.vars[key] ?? "") || dim("(empty)")}`).join("  "),
    });
  }
  rows.push({ label: "Project name", value: plan.name });
  lines.push(...keyValueBlock(rows, "  "));

  const tree = buildTree(plan.files, plan.directories.map((dir) => dir.path));
  lines.push("");
  lines.push(`  ${bold("Architecture")}`);
  for (const treeLine of asciiTreeLines(tree)) {
    const match = /^([│ ]*[├└]─ )(.+)$/.exec(treeLine);
    if (!match) {
      lines.push(`    ${treeLine}`);
      continue;
    }
    const [, prefix, rest] = match;
    const name = rest!.endsWith("/") ? bold(teal(rest!)) : rest!;
    lines.push(`    ${dim(prefix!)}${name}`);
  }

  lines.push("");
  lines.push(`  ${bold("Files")} ${dim(`(${plan.files.length})`)}`);
  const widest = plan.files.reduce((max, file) => Math.max(max, file.path.length), 0);
  const pathWidth = Math.min(40, Math.max(12, widest));
  for (const file of plan.files) {
    const path = padEnd(truncate(file.path, pathWidth), pathWidth);
    const kind = file.kind === "agents" ? gold("agent guide") : file.kind === "manifest" ? muted("manifest") : "";
    const summary = file.summary ? `  ${dim(truncate(file.summary, 60))}` : "";
    lines.push(`    ${teal(path)}  ${muted(padStart(formatBytes(file.bytes), 9))}  ${kind ? dim(kind) : ""}${summary}`);
  }

  if (plan.after.length > 0) {
    lines.push("");
    lines.push(`  ${bold("Next steps after creating")}`);
    for (const command of plan.after) lines.push(`    ${teal("›")} ${command}`);
  }

  if (showFiles) {
    for (const file of plan.files) {
      lines.push("");
      lines.push(`  ${teal("────")} ${bold(file.path)} ${teal("────")}`);
      lines.push(file.content.replace(/\n$/, ""));
    }
  }
  return lines;
}

export function runPreviewCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "set", type: "multi", valueName: "key=value" },
    { name: "author", type: "value", valueName: "name" },
    { name: "json", type: "boolean" },
    { name: "files", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("preview"));
    return 0;
  }
  if (positionals.length === 0) {
    throw new MemarError("USAGE", "Blueprint is required.", {
      hint: "Usage: memar preview <blueprint> [name] · Run `memar list` to see blueprints.",
    });
  }
  if (positionals.length > 2) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[2]}".`, {
      hint: "Usage: memar preview <blueprint> [name] [--set key=value ...]",
    });
  }
  const blueprint = findBlueprint(positionals[0]!, loadRegistry());
  const name = positionals[1] ?? blueprint.id;
  const config = loadConfig();
  const authorFlag = flagString(flags, "author");
  if (authorFlag !== undefined && authorFlag.trim() === "") {
    throw new MemarError("USAGE", "--author cannot be empty.");
  }
  const overrides = parseKeyValueOptions(flagList(flags, "set"));
  validateOverrideKeys(blueprint, overrides);

  const plan = planScaffold({
    blueprint,
    targetDir: join(defaultProjectsDirectory(config), name),
    name,
    author: authorFlag?.trim() || config.author,
    overrides,
  });

  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ dryRun: true, plan }, null, 2));
    return 0;
  }

  console.log(`\n${teal("◆")} ${bold("Preview")} ${dim(`· ${blueprint.name}`)}`);
  for (const line of renderPlan(plan, blueprint, flagBool(flags, "files"))) console.log(line);
  console.log("");
  return 0;
}

// Re-exported for the TUI and tests that need the same tree/plan presentation helpers.
export type { PlanFile };
export { printFileRows, printTree, stackLabel };
