import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { flagBool, flagString, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { bold, dim, formatBytes, gold, green, keyValueBlock } from "../ui.ts";
import { isBuiltinBlueprintId } from "../../core/builtins.ts";
import { collapseHome, expandHome, templatesDir } from "../../core/config.ts";
import { MemarError, errorMessage } from "../../core/errors.ts";
import {
  clearGeneratorCache,
  getGeneratorCacheStats,
  listOfficialGenerators,
  pruneGeneratorCache,
  snapshotDirectoryToBlueprint,
  syncAllReadyGenerators,
  syncOfficialGenerator,
} from "../../core/live-scaffold.ts";
import {
  findBlueprint,
  installBlueprintPlugin,
  loadRegistry,
  removeCustomBlueprint,
  saveCustomBlueprint,
  validateBlueprintSource,
} from "../../core/registry.ts";
import { summarizeBlueprint, type LoadedBlueprint } from "../../core/template.ts";

interface InputFile {
  text: string;
  filePath?: string;
}

async function readBlueprintInput(input: string): Promise<InputFile> {
  if (input === "-") {
    let text: string;
    try {
      text = await Bun.stdin.text();
    } catch (error) {
      throw new MemarError("IO_ERROR", `Could not read stdin: ${errorMessage(error)}`, { cause: error });
    }
    if (!text.trim()) {
      throw new MemarError("BAD_REQUEST", "No blueprint data was piped on stdin.", {
        hint: "Pipe a YAML or JSON blueprint into `memar templates add -`.",
      });
    }
    return { text };
  }
  const resolved = resolve(expandHome(input));
  let stats;
  try {
    stats = statSync(resolved);
  } catch {
    throw new MemarError("NOT_FOUND", `Blueprint file not found: ${resolved}`);
  }
  if (!stats.isFile()) {
    throw new MemarError("BAD_REQUEST", `Not a file: ${resolved}`, {
      hint: "Pass a .yaml, .yml or .json blueprint file.",
    });
  }
  try {
    return { text: await Bun.file(resolved).text(), filePath: resolved };
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not read ${resolved}: ${errorMessage(error)}`, { cause: error });
  }
}

function stackOf(blueprint: LoadedBlueprint): string {
  return `${blueprint.language}${blueprint.runtime ? ` / ${blueprint.runtime}` : ""} · ${blueprint.category}`;
}

function printAdded(blueprint: LoadedBlueprint, filePath: string, created: boolean): void {
  const summary = summarizeBlueprint(blueprint);
  console.log("");
  console.log(`  ${green("✓")} ${bold(`${created ? "Added" : "Updated"} "${blueprint.id}"`)} — ${blueprint.name}`);
  console.log(
    keyValueBlock(
      [
        { label: "saved to", value: collapseHome(filePath) },
        { label: "stack", value: stackOf(blueprint) },
        { label: "files", value: `${summary.fileCount} files · ${summary.dirCount} folders` },
        {
          label: "variables",
          value:
            blueprint.vars.length > 0
              ? blueprint.vars.map((def) => `${def.key} (${def.type})`).join(", ")
              : dim("none — built-ins only"),
        },
      ],
      "    ",
    ).join("\n"),
  );
  console.log(dim(`\n  Create a project with: memar new ${blueprint.id} <folder>`));
}

async function addCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "force", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass exactly one blueprint file.", {
      hint: "Usage: memar templates add <file.yaml|file.json|-> [--force]",
    });
  }
  const input = await readBlueprintInput(positionals[0]!);
  const saved = saveCustomBlueprint(input.text, { overwrite: flagBool(flags, "force") });
  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          created: saved.created,
          updated: !saved.created,
          filePath: saved.filePath,
          summary: summarizeBlueprint(saved.blueprint),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  printAdded(saved.blueprint, saved.filePath, saved.created);
  return 0;
}

function removeCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass the id of one custom blueprint to remove.", {
      hint: "Usage: memar templates remove <id>",
    });
  }
  const id = positionals[0]!;
  const filePath = removeCustomBlueprint(id);
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, removed: id, filePath }, null, 2));
    return 0;
  }
  console.log(`\n  ${green("✓")} ${bold(`Removed "${id}"`)}`);
  console.log(`    ${dim("deleted")} ${collapseHome(filePath)}`);
  return 0;
}

async function validateCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "name", type: "value", valueName: "project" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass exactly one blueprint file to validate.", {
      hint: "Usage: memar templates validate <file.yaml|file.json|-> [--name <project>]",
    });
  }
  const file = await readBlueprintInput(positionals[0]!);
  const name = flagString(flags, "name") ?? "sample-project";
  const result = validateBlueprintSource(file.text, {
    name,
    filePath: file.filePath ?? null,
    now: new Date(),
  });
  const { blueprint, summary, plan } = result;
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, valid: true, id: blueprint.id, summary, plan }, null, 2));
    return 0;
  }
  console.log("");
  console.log(`  ${green("✓")} ${bold(`Valid blueprint "${blueprint.id}"`)} — ${blueprint.name}`);
  console.log(
    keyValueBlock(
      [
        { label: "source", value: file.filePath ? collapseHome(file.filePath) : "stdin" },
        { label: "stack", value: stackOf(blueprint) },
        { label: "declared", value: `${summary.fileCount} files · ${summary.dirCount} folders` },
        {
          label: "rendered",
          value: `${plan.files.length} files · ${plan.directories.length} folders · ${formatBytes(plan.totalBytes)}`,
        },
        {
          label: "variables",
          value:
            blueprint.vars.length > 0
              ? blueprint.vars.map((def) => `${def.key} (${def.type})`).join(", ")
              : dim("none — built-ins only"),
        },
        { label: "tested as", value: `${plan.name} ${dim("(defaults applied)")}` },
      ],
      "    ",
    ).join("\n"),
  );
  if (isBuiltinBlueprintId(blueprint.id)) {
    console.log(
      `\n  ${gold("!")} id "${blueprint.id}" belongs to a built-in preset. To add this as a custom blueprint, change its id first.`,
    );
  }
  return 0;
}

function exportCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "force", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length === 0 || positionals.length > 2) {
    throw new MemarError("USAGE", "Pass a blueprint id and an optional output file.", {
      hint: "Usage: memar templates export <id> [output] [--force]",
    });
  }
  const blueprint = findBlueprint(positionals[0]!, loadRegistry());
  const raw = blueprint.raw.endsWith("\n") ? blueprint.raw : `${blueprint.raw}\n`;
  const output = positionals[1];
  if (!output || output === "-") {
    if (flagBool(flags, "json")) {
      console.log(JSON.stringify({ ok: true, id: blueprint.id, bytes: Buffer.byteLength(raw, "utf8"), raw }, null, 2));
      return 0;
    }
    process.stdout.write(raw);
    return 0;
  }
  const target = resolve(expandHome(output));
  if (existsSync(target) && !flagBool(flags, "force")) {
    throw new MemarError("CONFLICT", `File already exists: ${target}`, {
      hint: "Pass --force to overwrite it, or choose another output path.",
    });
  }
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, raw, "utf8");
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not write ${target}: ${errorMessage(error)}`, { cause: error });
  }
  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify({ ok: true, id: blueprint.id, filePath: target, bytes: Buffer.byteLength(raw, "utf8") }, null, 2),
    );
    return 0;
  }
  console.log(`\n  ${green("✓")} ${bold(`Exported "${blueprint.id}"`)}`);
  console.log(`    ${dim("wrote")} ${collapseHome(target)} ${dim(`(${formatBytes(Buffer.byteLength(raw, "utf8"))})`)}`);
  return 0;
}

function pathCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, { hint: "Usage: memar templates path" });
  }
  const dir = templatesDir();
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ templatesDirectory: dir, exists: existsSync(dir) }, null, 2));
  } else {
    console.log(dir);
  }
  return 0;
}

async function syncCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "all", type: "boolean" },
    { name: "force", type: "boolean" },
    { name: "stats", type: "boolean" },
    { name: "prune", type: "boolean" },
    { name: "clear", type: "value", valueName: "id" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  const json = flagBool(flags, "json");

  if (flagBool(flags, "stats")) {
    const stats = getGeneratorCacheStats();
    if (json) {
      console.log(JSON.stringify({ ok: true, stats }, null, 2));
      return 0;
    }
    console.log(`\n${bold("Generator cache stats")} ${dim(`(schema v${stats.schemaVersion} · TTL ${stats.ttlDays}d)`)}`);
    console.log(`  cached     ${stats.totalCached} (${stats.fresh} fresh · ${stats.outdated} outdated · ${stats.corrupted} corrupted)`);
    console.log(`  size       ${stats.totalFiles} files · ${formatBytes(stats.totalBytes)}`);
    console.log(`  index      ${collapseHome(stats.indexPath)}\n`);
    return 0;
  }

  if (flagBool(flags, "prune")) {
    const result = pruneGeneratorCache();
    if (json) {
      console.log(JSON.stringify({ ok: true, ...result }, null, 2));
      return 0;
    }
    console.log(
      result.pruned.length > 0
        ? `\n  ${green("✓")} Pruned ${result.pruned.length} corrupted/missing cache entries (${formatBytes(result.freedBytes)} freed).`
        : `\n  ${green("✓")} Cache is healthy — nothing to prune.`,
    );
    return 0;
  }

  const clearId = flagString(flags, "clear");
  if (clearId) {
    const result = clearGeneratorCache(clearId, { removeFile: true });
    if (json) {
      console.log(JSON.stringify({ ok: result.removed, id: clearId, ...result }, null, 2));
      return result.removed ? 0 : 1;
    }
    console.log(
      result.removed
        ? `\n  ${green("✓")} Cleared cache for "${clearId}" (${formatBytes(result.freedBytes)} freed).`
        : `\n  ${gold("!")} No cache entry found for "${clearId}".`,
    );
    return result.removed ? 0 : 1;
  }

  if (flagBool(flags, "all")) {
    const result = await syncAllReadyGenerators({ force: flagBool(flags, "force") });
    if (json) {
      console.log(JSON.stringify({ ok: result.failed.length === 0, ...result }, null, 2));
      return result.failed.length === 0 ? 0 : 1;
    }
    console.log(`\n  ${green("✓")} Synced ${result.synced.length} generator(s) · ${result.skipped.length} skipped · ${result.failed.length} failed.`);
    for (const f of result.failed) console.log(`    ${gold("!")} ${f.id}: ${f.error}`);
    return result.failed.length === 0 ? 0 : 1;
  }

  const id = positionals[0];
  if (!id) {
    const generators = listOfficialGenerators();
    const stats = getGeneratorCacheStats();
    if (json) {
      console.log(JSON.stringify({ ok: true, stats, generators }, null, 2));
      return 0;
    }
    console.log(`\n${bold("Official CLI generators")} ${dim(`(sync once, reuse offline · ${stats.fresh} fresh, ${stats.outdated} outdated)`)}\n`);
    for (const gen of generators) {
      const state =
        gen.health === "fresh"
          ? `${green("fresh")} ${dim(`(${gen.cached?.fileCount ?? 0} files · ${gen.ageDays ?? 0}d)`)}`
          : gen.health === "outdated"
            ? `${gold("outdated")} ${dim(`(${gen.staleReason})`)}`
            : gen.health === "corrupted"
              ? `${gold("corrupted")} ${dim(`(${gen.staleReason})`)}`
              : gen.toolInstalled
                ? dim("ready to sync")
                : gold(`missing ${gen.toolchainId}`);
      console.log(`  ${bold(gen.id.padEnd(26))} ${gen.commandPreview.padEnd(50)} ${state}`);
    }
    console.log(dim("\n  memar templates sync <id> | --all | --stats | --prune | --clear <id>"));
    return 0;
  }
  if (positionals.length > 1) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[1]}".`, {
      hint: "Usage: memar templates sync [id|--all|--stats|--prune|--clear <id>] [--json]",
    });
  }
  if (!json) {
    console.log(dim(`\n  Running official generator "${id}" and caching locally…`));
  }
  const res = await syncOfficialGenerator(id);
  if (json) {
    console.log(JSON.stringify({ ok: true, ...res.entry }, null, 2));
    return 0;
  }
  console.log(`\n  ${green("✓")} ${bold(`Cached "${id}"`)} — ${res.fileCount} files (${formatBytes(res.entry.bytes)})`);
  console.log(`    ${dim("sha256")}   ${res.entry.sha256.slice(0, 16)}…`);
  console.log(`    ${dim("saved to")} ${collapseHome(res.entry.blueprintPath)}`);
  console.log(dim(`    Future projects use this integrity-verified snapshot instantly.`));
  return 0;
}

async function installPluginCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "force", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass a blueprint file, plugin folder, or URL to install.", {
      hint: "Usage: memar templates install <file|folder|url> [--force]",
    });
  }
  const saved = await installBlueprintPlugin(positionals[0]!, { overwrite: flagBool(flags, "force") });
  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          created: saved.created,
          updated: !saved.created,
          filePath: saved.filePath,
          summary: summarizeBlueprint(saved.blueprint),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  printAdded(saved.blueprint, saved.filePath, saved.created);
  return 0;
}

function snapshotCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "id", type: "value", valueName: "id" },
    { name: "name", type: "value", valueName: "name" },
    { name: "lang", type: "value", valueName: "language" },
    { name: "force", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass the project folder to snapshot into a blueprint.", {
      hint: "Usage: memar templates snapshot <folder> [--id <id>] [--name <name>] [--lang <lang>] [--force]",
    });
  }
  const dir = resolve(expandHome(positionals[0]!));
  const result = snapshotDirectoryToBlueprint(dir, {
    id: flagString(flags, "id"),
    name: flagString(flags, "name"),
    language: flagString(flags, "lang"),
    save: true,
    overwrite: flagBool(flags, "force"),
  });
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return 0;
  }
  console.log(`\n  ${green("✓")} ${bold(`Captured blueprint "${result.id}"`)} — ${result.name}`);
  console.log(
    keyValueBlock(
      [
        { label: "saved to", value: result.savedPath ? collapseHome(result.savedPath) : "—" },
        { label: "language", value: result.language },
        { label: "files", value: String(result.fileCount) },
      ],
      "    ",
    ).join("\n"),
  );
  console.log(dim(`\n  Reuse it anytime: memar new ${result.id} <new-folder>`));
  return 0;
}

export async function runTemplatesCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    console.log(commandHelp("templates"));
    return 0;
  }
  if (sub.startsWith("-")) {
    throw new MemarError("USAGE", `Unknown option "${sub}" for templates.`, {
      hint: "Usage: memar templates <path|add|install|snapshot|remove|validate|export|sync> [options]",
    });
  }
  switch (sub) {
    case "path":
      return pathCommand(rest);
    case "add":
      return await addCommand(rest);
    case "install":
    case "i":
      return await installPluginCommand(rest);
    case "snapshot":
    case "capture":
      return snapshotCommand(rest);
    case "remove":
    case "rm":
      return removeCommand(rest);
    case "validate":
      return await validateCommand(rest);
    case "export":
      return exportCommand(rest);
    case "sync":
      return await syncCommand(rest);
    default:
      throw new MemarError("USAGE", `Unknown templates subcommand "${sub}".`, {
        hint: "Valid subcommands: path, add, install, snapshot, remove, validate, export, sync. Run `memar help templates`.",
      });
  }
}
