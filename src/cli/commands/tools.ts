import { flagBool, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import { closeActivePrompter, createPrompter } from "../prompts.ts";
import { bold, dim, gold, green, padEnd, red, teal } from "../ui.ts";
import { MemarError } from "../../core/errors.ts";
import { findBlueprint, loadRegistry } from "../../core/registry.ts";
import {
  checkBlueprintToolchains,
  detectAllToolchains,
  detectToolchain,
  findToolchainSpec,
  installToolchain,
  type DetectedToolchain,
} from "../../core/toolchain.ts";

function printToolchainRows(tools: DetectedToolchain[], title: string): void {
  const installed = tools.filter((tool) => tool.installed);
  console.log(`\n${teal("◆")} ${bold(title)} ${dim(`· ${installed.length}/${tools.length} installed`)}`);
  console.log("");
  const nameWidth = Math.max(...tools.map((tool) => tool.name.length), 12);
  for (const tool of tools) {
    if (tool.installed) {
      const version = tool.version ? teal(tool.version.padEnd(10)) : dim("".padEnd(10));
      console.log(`  ${green("✓")} ${bold(padEnd(tool.name, nameWidth))}  ${dim(padEnd(tool.id, 8))}  ${version} ${dim(tool.path ?? "")}`);
    } else if (tool.canAutoInstall && tool.installMethod) {
      console.log(`  ${gold("!")} ${bold(padEnd(tool.name, nameWidth))}  ${dim(padEnd(tool.id, 8))}  ${gold("missing")} ${dim(`· ${tool.installMethod.source}`)}`);
      console.log(`    ${" ".repeat(nameWidth)}  ${dim(`install: memar tools install ${tool.id}`)}`);
    } else {
      console.log(`  ${dim("○")} ${bold(padEnd(tool.name, nameWidth))}  ${dim(padEnd(tool.id, 8))}  ${dim(`missing · ${tool.officialUrl}`)}`);
    }
  }
  console.log("");
}

function listTools(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("tools"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar tools [list|check <blueprint>|install <tool>] [--json]",
    });
  }
  const tools = detectAllToolchains();
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, toolchains: tools }, null, 2));
    return 0;
  }
  printToolchainRows(tools, "Language toolchains");
  console.log(dim("  Run `memar tools check <blueprint>` to verify a blueprint, or `memar tools install <id>` to install."));
  return 0;
}

function checkTools(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("tools"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass a blueprint id to check.", {
      hint: "Usage: memar tools check <blueprint> [--json]",
    });
  }
  const blueprint = findBlueprint(positionals[0]!, loadRegistry());
  const tools = checkBlueprintToolchains(blueprint);
  const missing = tools.filter((tool) => !tool.installed);
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: missing.length === 0, blueprint: blueprint.id, toolchains: tools, missing }, null, 2));
    return missing.length === 0 ? 0 : 1;
  }
  if (tools.length === 0) {
    console.log(`\n  ${green("✓")} ${bold(blueprint.name)} needs no external compiler or runtime.`);
    return 0;
  }
  printToolchainRows(tools, `Toolchains for ${blueprint.name}`);
  if (missing.length === 0) {
    console.log(`  ${green("✓")} Everything required for ${bold(blueprint.id)} is installed.`);
    return 0;
  }
  console.log(`  ${gold("!")} ${missing.length} missing tool${missing.length === 1 ? "" : "s"}.`);
  return 1;
}

async function installToolCommand(argv: string[]): Promise<number> {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "yes", alias: "y", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("tools"));
    return 0;
  }
  if (positionals.length !== 1) {
    throw new MemarError("USAGE", "Pass one toolchain id to install.", {
      hint: "Usage: memar tools install <id> [-y] [--json]",
    });
  }
  const id = positionals[0]!;
  const spec = findToolchainSpec(id);
  if (!spec) {
    throw new MemarError("NOT_FOUND", `Unknown toolchain "${id}".`, {
      hint: "Run `memar tools` to see supported toolchain ids.",
    });
  }

  const json = flagBool(flags, "json");
  const yes = flagBool(flags, "yes");
  const detected = detectToolchain(spec);

  if (detected.installed) {
    if (json) {
      console.log(JSON.stringify({ ok: true, alreadyInstalled: true, toolchain: detected }, null, 2));
    } else {
      console.log(`\n  ${green("✓")} ${bold(spec.name)} is already installed${detected.version ? ` (${detected.version})` : ""} at ${dim(detected.path ?? "")}.`);
    }
    return 0;
  }

  if (!detected.canAutoInstall || !detected.installMethod) {
    throw new MemarError("UNSUPPORTED", `Automatic install is not available for ${spec.name} on this system.`, {
      hint: detected.manualNote
        ? `${detected.manualNote} (${spec.officialUrl})`
        : `Install from the official site: ${spec.officialUrl}`,
    });
  }

  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !yes && !json;
  if (!yes && !interactive) {
    throw new MemarError("USAGE", `Installing ${spec.name} requires confirmation.`, {
      hint: `Pass -y to run: ${detected.installMethod.command}`,
    });
  }

  if (interactive) {
    console.log(`\n  ${teal("◆")} Install ${bold(spec.name)} from official source`);
    console.log(`    ${dim("Source")}   ${detected.installMethod.source}`);
    console.log(`    ${dim("Command")}  ${teal(detected.installMethod.command)}`);
    console.log(`    ${dim("Docs")}     ${dim(detected.installMethod.url)}\n`);
    const prompter = createPrompter();
    try {
      const proceed = await prompter.confirm(`Run this official installer now?`, true);
      if (!proceed) {
        console.log(dim("Cancelled — nothing was installed."));
        return 0;
      }
    } finally {
      prompter.close();
      closeActivePrompter();
    }
  }

  if (!json) {
    console.log(`\n  ${teal("›")} Running: ${dim(detected.installMethod.command)}\n`);
  }

  const result = await installToolchain(spec.id, {
    confirmed: true,
    inheritStdio: !json,
  });

  if (json) {
    console.log(JSON.stringify({ ok: result.ok, result }, null, 2));
    return result.ok ? 0 : 1;
  }

  if (result.ok) {
    console.log(`\n  ${green("✓")} ${bold(`${spec.name} installer finished.`)}`);
    if (!result.toolchain.installed) {
      console.log(dim("    Open a new terminal if the binary is not yet visible on PATH."));
    } else if (result.toolchain.version) {
      console.log(dim(`    Detected version ${result.toolchain.version}.`));
    }
    return 0;
  }
  console.log(`\n  ${red("✗")} Installer exited with code ${result.exitCode}.`);
  console.log(dim(`    Official guide: ${spec.officialUrl}`));
  return 1;
}

export async function runToolsCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub.startsWith("-")) {
    return listTools(argv);
  }
  if (sub === "help") {
    console.log(commandHelp("tools"));
    return 0;
  }
  switch (sub) {
    case "list":
    case "ls":
      return listTools(rest);
    case "check":
      return checkTools(rest);
    case "install":
    case "i":
      return await installToolCommand(rest);
    default:
      throw new MemarError("USAGE", `Unknown tools subcommand "${sub}".`, {
        hint: "Usage: memar tools [list | check <blueprint> | install <id>]",
      });
  }
}
