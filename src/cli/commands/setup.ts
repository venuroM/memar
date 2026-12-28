import { existsSync, mkdirSync } from "node:fs";
import { flagBool, flagString, parseCommandArgs } from "../args.ts";
import { commandHelp } from "../help.ts";
import {
  bold,
  dim,
  gold,
  green,
  keyValueBlock,
  red,
  statusIcon,
  teal,
} from "../ui.ts";
import { detectAgents, selectAgent } from "../../core/agents.ts";
import {
  binDir,
  collapseHome,
  configPath,
  defaultProjectsDirectory,
  installedBinaryPath,
  loadConfig,
  memarHome,
  templatesDir,
} from "../../core/config.ts";
import { MemarError } from "../../core/errors.ts";
import {
  installBinary,
  isCompiledBinary,
  pathStatus,
  uninstallBinary,
} from "../../core/install.ts";
import { loadRegistry } from "../../core/registry.ts";
import { detectAllToolchains } from "../../core/toolchain.ts";
import { VERSION } from "../../version.ts";

/* --------------------------------- install -------------------------------- */

export function runInstallCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "from", type: "value", valueName: "path" },
    { name: "no-path", type: "boolean" },
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("install"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, {
      hint: "Usage: memar install [--from <path>] [--no-path] [--json]",
    });
  }
  const from = flagString(flags, "from");
  const addPath = !flagBool(flags, "no-path");
  const result = installBinary({ from, addPath });
  const status = pathStatus();

  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          source: result.source,
          destination: result.destination,
          copied: result.copied,
          path: result.path,
          status,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log("");
  console.log(`  ${green("✓")} ${bold(`Installed memar v${VERSION}`)}`);
  console.log(
    keyValueBlock(
      [
        { label: "binary", value: collapseHome(result.destination) + (result.copied ? dim("  (copied)") : dim("  (already in place)")) },
        {
          label: "PATH",
          value: addPath
            ? result.path.updated
              ? `${green("added")} ${collapseHome(result.path.entry)}`
              : result.path.alreadyPresent
                ? `${dim("already present")} ${collapseHome(result.path.entry)}`
                : `${gold("not updated")} — add ${collapseHome(result.path.entry)} manually`
            : dim("left unchanged (--no-path)"),
        },
      ],
      "    ",
    ).join("\n"),
  );

  if (addPath && result.path.note) console.log(`    ${dim(result.path.note)}`);
  if (!status.onProcessPath) {
    console.log(dim("\n    Open a new terminal for the PATH change to take effect, then run `memar --version`."));
  } else {
    console.log(dim("\n    `memar` is ready — try `memar` or `memar web`."));
  }
  return 0;
}

/* -------------------------------- uninstall ------------------------------- */

export function runUninstallCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("uninstall"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, { hint: "Usage: memar uninstall [--json]" });
  }
  const result = uninstallBinary();
  if (flagBool(flags, "json")) {
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    return 0;
  }

  const didSomething = result.binaryRemoved || result.removeScheduled || result.pathRemoved;
  console.log("");
  if (!didSomething) {
    console.log(`  ${gold("•")} ${bold("memar is not installed")} ${dim(`(${collapseHome(result.binaryPath)})`)}`);
    return 0;
  }
  if (result.binaryRemoved) console.log(`  ${green("✓")} Removed ${collapseHome(result.binaryPath)}`);
  else if (result.removeScheduled) {
    console.log(`  ${green("✓")} Scheduled removal of ${collapseHome(result.binaryPath)}`);
    console.log(dim("    The running executable will be deleted a moment after this process exits."));
  }
  if (result.pathRemoved) console.log(`  ${green("✓")} Removed ${collapseHome(binDir())} from your user PATH`);
  else if (result.pathEntryWasPresent) console.log(`  ${gold("•")} PATH entry was present but could not be removed automatically`);
  if (result.note) console.log(`  ${gold("•")} ${result.note}`);
  console.log(dim("\n  Your config and custom blueprints in ~/.memar were kept."));
  return 0;
}

/* --------------------------------- doctor --------------------------------- */

type CheckStatus = "ok" | "warn" | "fail" | "info";

interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

export function collectDoctorChecks(): {
  checks: DoctorCheck[];
  runtimes: Array<{ id: string; label: string; path: string | null; version: string | null; canAutoInstall: boolean }>;
} {
  const checks: DoctorCheck[] = [];
  const config = loadConfig();

  const compiled = isCompiledBinary();
  checks.push({
    id: "binary",
    label: "memar binary",
    status: compiled ? "ok" : "warn",
    detail: compiled
      ? `v${VERSION} · compiled executable (${collapseHome(process.execPath)})`
      : `v${VERSION} · running from source with Bun ${Bun.version} (${collapseHome(process.execPath)})`,
    ...(compiled ? {} : { hint: "`memar install` needs the compiled build: run `bun run build`, then `dist/memar install`." }),
  });

  const home = memarHome();
  let homeWritable = false;
  try {
    mkdirSync(home, { recursive: true });
    homeWritable = existsSync(home);
  } catch {
    homeWritable = false;
  }
  checks.push({
    id: "home",
    label: "Data folder",
    status: homeWritable ? "ok" : "fail",
    detail: `${collapseHome(home)}${homeWritable ? " (writable)" : " (not writable)"}`,
  });

  checks.push({
    id: "config",
    label: "Configuration",
    status: "ok",
    detail: `${collapseHome(configPath())}${existsSync(configPath()) ? "" : " (using defaults; not saved yet)"} · agent=${config.agent}`,
  });

  let customCount = 0;
  let issues = 0;
  try {
    const registry = loadRegistry();
    customCount = registry.blueprints.filter((bp) => bp.source === "custom").length;
    issues = registry.issues.length;
  } catch {
    issues = 1;
  }
  checks.push({
    id: "templates",
    label: "Custom blueprints",
    status: issues === 0 ? "ok" : "warn",
    detail:
      `${customCount} custom blueprint${customCount === 1 ? "" : "s"} in ${collapseHome(templatesDir())}` +
      (issues > 0 ? ` · ${issues} file${issues === 1 ? "" : "s"} with problems` : ""),
    ...(issues > 0 ? { hint: "Run `memar list` to see the files that could not be loaded." } : {}),
  });

  const path = pathStatus();
  if (path.installed) {
    const pathOk = path.inUserPath;
    checks.push({
      id: "installed",
      label: "Installed binary",
      status: pathOk ? "ok" : "warn",
      detail: `${collapseHome(installedBinaryPath())} · ${pathOk ? "on user PATH" : "NOT on user PATH"}${
        path.onProcessPath ? "" : " (new terminal needed)"
      }`,
      ...(pathOk ? {} : { hint: "Run `memar install` again to add ~/.memar/bin to your user PATH." }),
    });
  } else {
    checks.push({
      id: "installed",
      label: "Installed binary",
      status: "warn",
      detail: "not installed to ~/.memar/bin yet",
      hint: "Run `memar install` from the compiled binary to add it to your PATH.",
    });
  }

  const projectsDir = defaultProjectsDirectory(config);
  checks.push({
    id: "projects",
    label: "Default projects folder",
    status: existsSync(projectsDir) ? "ok" : "warn",
    detail: `${collapseHome(projectsDir)}${existsSync(projectsDir) ? "" : " (does not exist yet)"}`,
  });

  const detected = detectAgents();
  const selected = selectAgent(config.agent, detected);
  checks.push({
    id: "agents",
    label: "Coding agents",
    status: detected.length > 0 ? "ok" : "warn",
    detail:
      detected.length > 0
        ? `${detected.map((agent) => agent.name).join(", ")} · will use ${selected?.name ?? "?"}`
        : "none detected on PATH",
    ...(detected.length > 0 ? {} : { hint: "Run `memar agents` to see install hints for OpenCode, Claude Code, Codex and more." }),
  });

  const runtimes = detectAllToolchains().map((tool) => ({
    id: tool.id,
    label: tool.name,
    path: tool.path,
    version: tool.version,
    canAutoInstall: tool.canAutoInstall,
  }));

  return { checks, runtimes };
}

export function runDoctorCommand(argv: string[]): number {
  const { flags, positionals } = parseCommandArgs(argv, [
    { name: "json", type: "boolean" },
    { name: "help", alias: "h", type: "boolean" },
  ]);
  if (flagBool(flags, "help")) {
    console.log(commandHelp("doctor"));
    return 0;
  }
  if (positionals.length > 0) {
    throw new MemarError("USAGE", `Unexpected argument "${positionals[0]}".`, { hint: "Usage: memar doctor [--json]" });
  }

  const { checks, runtimes } = collectDoctorChecks();
  const failures = checks.filter((check) => check.status === "fail").length;
  const warnings = checks.filter((check) => check.status === "warn").length;

  if (flagBool(flags, "json")) {
    console.log(
      JSON.stringify(
        {
          ok: failures === 0,
          version: VERSION,
          compiled: isCompiledBinary(),
          checks,
          runtimes,
          summary: { ok: checks.filter((c) => c.status === "ok").length, warnings, failures },
        },
        null,
        2,
      ),
    );
    return failures > 0 ? 1 : 0;
  }

  console.log(`\n${teal("◆")} ${bold("memar doctor")} ${dim(`· v${VERSION}`)}`);
  console.log("");
  for (const check of checks) {
    const icon =
      check.status === "ok" ? statusIcon(true) : check.status === "fail" ? statusIcon(false) : check.status === "warn" ? gold("!") : dim("·");
    console.log(`  ${icon} ${bold(check.label.padEnd(22))} ${check.detail}`);
    if (check.hint) console.log(`    ${" ".repeat(22)} ${dim(check.hint)}`);
  }

  console.log(`\n  ${bold("Language runtimes on PATH")}`);
  const present = runtimes.filter((runtime) => runtime.path);
  const absent = runtimes.filter((runtime) => !runtime.path);
  console.log(
    `    ${
      present.length > 0
        ? present.map((runtime) => (runtime.version ? `${runtime.label} ${dim(runtime.version)}` : runtime.label)).join(", ")
        : dim("none found")
    }`,
  );
  if (absent.length > 0) {
    console.log(`    ${dim(`not found: ${absent.map((runtime) => runtime.label).join(", ")}`)}`);
    console.log(`    ${dim("Run `memar tools` to inspect official install commands.")}`);
  }

  console.log("");
  if (failures > 0) {
    console.log(`  ${red("✗")} ${failures} check${failures === 1 ? "" : "s"} failed${warnings > 0 ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.`);
  } else if (warnings > 0) {
    console.log(`  ${gold("!")} Everything essential works · ${warnings} suggestion${warnings === 1 ? "" : "s"} above.`);
  } else {
    console.log(`  ${green("✓")} All checks passed.`);
  }
  return failures > 0 ? 1 : 0;
}
