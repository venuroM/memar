import { runAgentsCommand } from "./commands/agents.ts";
import { runListCommand, runPreviewCommand, runShowCommand } from "./commands/catalog.ts";
import { runConfigCommand } from "./commands/config.ts";
import { runDocsCommand } from "./commands/docs.ts";
import { runEditorsCommand } from "./commands/editors.ts";
import { runMcpCommand } from "./commands/mcp.ts";
import { runNewCommand } from "./commands/new.ts";
import {
  runDoctorCommand,
  runInstallCommand,
  runUninstallCommand,
} from "./commands/setup.ts";
import { runTemplatesCommand } from "./commands/templates.ts";
import { runToolsCommand } from "./commands/tools.ts";
import { commandHelp, HELP_TOPICS, mainHelp } from "./help.ts";
import { closeActivePrompter, createPrompter } from "./prompts.ts";
import { bold, dim, red, teal } from "./ui.ts";
import { loadConfig } from "../core/config.ts";
import { getDefaultBlueprintInfo } from "../core/state.ts";
import { loadRegistry } from "../core/registry.ts";
import { detectAgents } from "../core/agents.ts";
import { MemarError, isMemarError } from "../core/errors.ts";
import { VERSION } from "../version.ts";

export { mainHelp };

const COMMAND_ALIASES: Record<string, string> = {
  n: "new",
  ls: "list",
  l: "list",
  i: "install",
  tool: "tools",
  toolchains: "tools",
  editor: "editors",
  doc: "docs",
};

const KNOWN_COMMANDS = new Set([
  "new",
  "tui",
  "web",
  "mcp",
  "docs",
  "list",
  "show",
  "preview",
  "templates",
  "tools",
  "editors",
  "agents",
  "config",
  "install",
  "uninstall",
  "doctor",
  "help",
  "version",
]);

function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

async function runWebCommandCli(argv: string[]): Promise<number> {
  const { runWebCommand } = await import("./commands/web.ts");
  return runWebCommand(argv);
}

async function runTuiCommandCli(argv: string[]): Promise<number> {
  const { runTuiCommand } = await import("./commands/tui.ts");
  return runTuiCommand(argv);
}

async function promptLaunchMode(): Promise<number> {
  const config = loadConfig();
  if (config.defaultMode === "tui") return runTuiCommandCli([]);
  if (config.defaultMode === "web") return runWebCommandCli([]);

  const registry = loadRegistry();
  const agents = detectAgents();
  const defaultInfo = getDefaultBlueprintInfo(undefined, config);
  const usualBlueprint = defaultInfo
    ? registry.blueprints.find((bp) => bp.id === defaultInfo.blueprintId)
    : undefined;

  console.log("");
  console.log(`  ${teal("◆")} ${bold("memar")} ${dim("معمار")}  ${dim(`v${VERSION}`)}`);
  const metaParts = [`${registry.blueprints.length} blueprints`];
  if (agents.length > 0) metaParts.push(`${agents[0]!.name} ready`);
  if (usualBlueprint) metaParts.push(`usual: ${usualBlueprint.name}`);
  console.log(`    ${dim(metaParts.join(" · "))}`);
  console.log("");

  const prompter = createPrompter();
  let mode: "web" | "tui" | "new" | "quit";
  try {
    mode = await prompter.select(
      "Choose how to open Memar",
      [
        { value: "tui", label: "Terminal Studio (TUI)", hint: "fast keyboard studio in this terminal" },
        { value: "web", label: "Web Studio (Browser)", hint: "visual studio & no-code blueprint builder" },
        {
          value: "new",
          label: "Quick Create (CLI)",
          hint: usualBlueprint ? `usual: ${usualBlueprint.name}` : "guided wizard",
        },
        { value: "quit", label: "Exit", hint: "close" },
      ],
      0,
    );
  } catch {
    return 0;
  } finally {
    prompter.close();
    closeActivePrompter();
  }

  switch (mode) {
    case "web":
      return await runWebCommandCli([]);
    case "tui":
      return await runTuiCommandCli([]);
    case "new":
      return await runNewCommand([]);
    case "quit":
      return 0;
  }
}

function commandNotFound(name: string): MemarError {
  const candidates = [...KNOWN_COMMANDS].filter((command) => {
    if (command.startsWith(name) || name.startsWith(command)) return true;
    // cheap edit-distance style check
    let diff = Math.abs(command.length - name.length);
    const max = Math.min(command.length, name.length);
    for (let i = 0; i < max; i++) if (command[i] !== name[i]) diff++;
    return diff <= 2;
  });
  const hint =
    candidates.length > 0
      ? `Did you mean: ${candidates.join(", ")}? Run \`memar --help\` to see all commands.`
      : "Run `memar --help` to see all commands.";
  return new MemarError("USAGE", `Unknown command "${name}".`, { hint });
}

/** Dispatch CLI arguments. Returns the process exit code. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const wantsJson = argv.includes("--json");
  const onSigint = () => {
    closeActivePrompter();
  };
  process.on("SIGINT", onSigint);

  const fail = (error: unknown): number => {
    const memar = isMemarError(error) ? error : undefined;
    const code = memar?.code ?? "INTERNAL";
    const message = error instanceof Error ? error.message : String(error);
    const hint = memar?.hint;
    if (wantsJson) {
      console.log(JSON.stringify({ ok: false, error: { code, message, ...(hint ? { hint } : {}) } }, null, 2));
    } else {
      console.error(`\n  ${red("✗")} ${bold(message)}`);
      if (hint) console.error(`    ${dim(hint)}`);
      if (!memar && error instanceof Error && error.stack) console.error(dim(`\n${error.stack}`));
    }
    return code === "USAGE" ? 2 : 1;
  };

  try {
    const first = argv[0];

    if (!first) {
      if (isInteractive()) {
        return await promptLaunchMode();
      }
      console.log(mainHelp());
      return 0;
    }

    if (first === "--version" || first === "-v" || first === "version") {
      console.log(VERSION);
      return 0;
    }
    if (first === "--help" || first === "-h") {
      console.log(mainHelp());
      return 0;
    }
    if (first === "help") {
      const rawTopic = argv[1];
      if (!rawTopic) {
        console.log(mainHelp());
        return 0;
      }
      const lower = rawTopic.trim().toLowerCase();
      const resolvedTopic = COMMAND_ALIASES[lower] ?? lower;
      if (!HELP_TOPICS.includes(resolvedTopic)) {
        console.error(`\n  ${red("✗")} Unknown help topic "${rawTopic}". Valid topics: ${HELP_TOPICS.join(", ")}.`);
        return 2;
      }
      console.log(commandHelp(resolvedTopic));
      return 0;
    }

    const rest = argv.slice(1);
    const command = COMMAND_ALIASES[first] ?? first;

    switch (command) {
      case "new":
        return await runNewCommand(rest);
      case "tui":
        return await runTuiCommandCli(rest);
      case "web":
        return await runWebCommandCli(rest);
      case "mcp":
        return await runMcpCommand(rest);
      case "docs":
        return runDocsCommand(rest);
      case "list":
        return runListCommand(rest);
      case "show":
        return runShowCommand(rest);
      case "preview":
        return runPreviewCommand(rest);
      case "templates":
        return await runTemplatesCommand(rest);
      case "tools":
        return await runToolsCommand(rest);
      case "editors":
        return runEditorsCommand(rest);
      case "agents":
        return runAgentsCommand(rest);
      case "config":
        return runConfigCommand(rest);
      case "install":
        return runInstallCommand(rest);
      case "uninstall":
        return runUninstallCommand(rest);
      case "doctor":
        return runDoctorCommand(rest);
      default:
        throw commandNotFound(first);
    }
  } catch (error) {
    return fail(error);
  } finally {
    process.off("SIGINT", onSigint);
  }
}

/** Used by the binary entry: set exit code without cutting off pending stdout writes. */
export async function runCli(argv: string[] = process.argv.slice(2)): Promise<never> {
  const code = await main(argv);
  process.exit(code);
}
