import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";

export interface AgentDefinition {
  id: string;
  name: string;
  command: string;
  /** Alternative executable names checked if `command` is not found. */
  aliases?: string[];
  description: string;
  install: string;
  /** Extra arguments passed before the user's own. */
  args?: string[];
}

export interface DetectedAgent {
  id: string;
  name: string;
  command: string;
  path: string;
  description: string;
  install: string;
  args: string[];
}

/** Known agents, in the order "auto" prefers them. */
export const KNOWN_AGENTS: AgentDefinition[] = [
  {
    id: "opencode",
    name: "OpenCode",
    command: "opencode",
    description: "Open-source AI coding agent for the terminal. Reads AGENTS.md automatically.",
    install: "npm install -g opencode-ai",
  },
  {
    id: "claude",
    name: "Claude Code",
    command: "claude",
    description: "Anthropic's terminal coding agent.",
    install: "npm install -g @anthropic-ai/claude-code",
  },
  {
    id: "codex",
    name: "Codex CLI",
    command: "codex",
    description: "OpenAI's local coding agent.",
    install: "npm install -g @openai/codex",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    command: "gemini",
    description: "Google's open-source terminal agent.",
    install: "npm install -g @google/gemini-cli",
  },
  {
    id: "cursor-agent",
    name: "Cursor Agent",
    command: "cursor-agent",
    description: "Cursor's command-line agent.",
    install: "curl https://cursor.com/install -fsS | bash",
  },
  {
    id: "amp",
    name: "Amp",
    command: "amp",
    description: "Sourcegraph's agentic coding tool.",
    install: "npm install -g @sourcegraph/amp",
  },
  {
    id: "copilot",
    name: "GitHub Copilot CLI",
    command: "copilot",
    description: "GitHub's terminal coding agent.",
    install: "npm install -g @github/copilot",
  },
  {
    id: "aider",
    name: "Aider",
    command: "aider",
    description: "AI pair programming in your terminal.",
    install: "pipx install aider-chat",
  },
  {
    id: "goose",
    name: "Goose",
    command: "goose",
    description: "Block's open-source extensible AI coding agent.",
    install: "curl -fsSL https://github.com/block/goose/releases/download/stable/download_cli.sh | bash",
  },
  {
    id: "qwen",
    name: "Qwen Code",
    command: "qwen",
    description: "Alibaba's open-source terminal coding agent.",
    install: "npm install -g @qwen-code/qwen-code",
  },
  {
    id: "cline",
    name: "Cline CLI",
    command: "cline",
    description: "Autonomous coding agent CLI.",
    install: "npm install -g cline",
  },
  {
    id: "kilocode",
    name: "Kilo Code",
    command: "kilo",
    aliases: ["kilocode"],
    description: "Open-source multi-model terminal coding agent.",
    install: "npm install -g @kilocode/cli",
  },
  {
    id: "crush",
    name: "Crush",
    command: "crush",
    description: "Charm's glamourous terminal coding agent.",
    install: "npm install -g @charmland/crush",
  },
  {
    id: "continue",
    name: "Continue CLI",
    command: "cn",
    aliases: ["continue-cli"],
    description: "Continue's open-source headless & terminal coding agent.",
    install: "npm install -g @continuedev/cli",
  },
  {
    id: "antigravity",
    name: "Antigravity CLI",
    command: "agy",
    aliases: ["antigravity"],
    description: "Google Antigravity's agentic CLI.",
    install: "https://antigravity.google",
  },
  {
    id: "amazon-q",
    name: "Amazon Q Developer CLI",
    command: "q",
    description: "AWS terminal coding & cloud agent.",
    install: "https://aws.amazon.com/q/developer/",
  },
  {
    id: "kiro",
    name: "Kiro CLI",
    command: "kiro-cli",
    description: "Spec-driven agentic CLI from AWS.",
    install: "https://kiro.dev",
  },
  {
    id: "droid",
    name: "Factory Droid",
    command: "droid",
    description: "Factory's autonomous software engineering agent CLI.",
    install: "curl -fsSL https://app.factory.ai/cli | sh",
  },
  {
    id: "auggie",
    name: "Auggie (Augment)",
    command: "auggie",
    description: "Augment Code's context-engine terminal agent.",
    install: "npm install -g @augmentcode/auggie",
  },
  {
    id: "vibe",
    name: "Mistral Vibe",
    command: "vibe",
    description: "Mistral AI's open-source terminal coding agent.",
    install: "pipx install mistral-vibe",
  },
  {
    id: "plandex",
    name: "Plandex",
    command: "plandex",
    description: "Open-source terminal agent built for large multi-file tasks.",
    install: "curl -sL https://plandex.ai/install.sh | bash",
  },
  {
    id: "openhands",
    name: "OpenHands CLI",
    command: "openhands",
    description: "Open-source autonomous AI software developer.",
    install: "pipx install openhands-ai",
  },
  {
    id: "mentat",
    name: "Mentat",
    command: "mentat",
    description: "AI coding assistant that edits multiple files directly from the CLI.",
    install: "pipx install mentat",
  },
];

function fallbackAgentPaths(command: string): string[] {
  const home = homedir();
  const dirs = [
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    join(home, ".cargo", "bin"),
    join(home, ".opencode", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".amp", "bin"),
    join(home, ".npm-global", "bin"),
    join(home, ".gemini", "antigravity", "bin"),
  ];
  if (process.platform === "win32") {
    if (process.env.APPDATA) {
      dirs.push(join(process.env.APPDATA, "npm"));
      dirs.push(join(process.env.APPDATA, "Antigravity", "bin"));
    }
    if (process.env.LOCALAPPDATA) {
      dirs.push(join(process.env.LOCALAPPDATA, "Programs", "bin"));
      dirs.push(join(process.env.LOCALAPPDATA, "Programs", "Antigravity", "bin"));
      dirs.push(join(process.env.LOCALAPPDATA, "Programs", "Kiro", "bin"));
      dirs.push(join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"));
    }
    const exts = [".exe", ".cmd", ".bat"];
    return dirs.flatMap((dir) => exts.map((ext) => join(dir, `${command}${ext}`)));
  }
  dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  return dirs.map((dir) => join(dir, command));
}

function which(command: string): string | null {
  try {
    const found = Bun.which(command);
    if (found) return found;
  } catch {
    // fall through to well-known user bin folders
  }
  for (const candidate of fallbackAgentPaths(command)) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const VERIFY_CACHE = new Map<string, boolean>();
const STUB_OUTPUT_PATTERN =
  /was not found|is not installed|not installed on your system|run .+ in a terminal to install|install .+ to use|no such file/i;

/**
 * Verify a candidate agent executable is actually installed and not a placeholder shim
 * (e.g. VS Code's `copilot-shim\copilot.exe`, which exits 127 until Copilot CLI is installed).
 */
export function verifyAgentBinary(binaryPath: string): boolean {
  let cacheKey = binaryPath;
  try {
    const stats = statSync(binaryPath);
    if (!stats.isFile()) return false;
    cacheKey = `${binaryPath}:${stats.size}:${Math.floor(stats.mtimeMs)}`;
  } catch {
    return false;
  }

  const cached = VERIFY_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  const isCopilotShim = /[\\/]copilot-shim[\\/]/i.test(binaryPath);
  const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(binaryPath);
  const probeArgs = ["--version"];

  let usable = true;
  try {
    const argv = isWinScript
      ? ["cmd.exe", "/d", "/s", "/c", `"${[binaryPath, ...probeArgs].map((a) => (/[\s"&|<>^]/.test(a) ? `"${a}"` : a)).join(" ")}"`]
      : [binaryPath, ...probeArgs];
    const result = Bun.spawnSync(argv, {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 2500,
      windowsHide: true,
      windowsVerbatimArguments: isWinScript,
    });
    const stdout = result.stdout ? Buffer.from(result.stdout).toString("utf8") : "";
    const stderr = result.stderr ? Buffer.from(result.stderr).toString("utf8") : "";
    const combined = `${stdout}\n${stderr}`.trim();
    if (result.exitCode === 127 || result.exitCode === 9009) {
      usable = false;
    } else if (STUB_OUTPUT_PATTERN.test(combined)) {
      usable = false;
    } else if (isCopilotShim && result.exitCode !== 0) {
      usable = false;
    }
  } catch {
    // Only fail closed on known shim paths; slow/unusual CLIs that fail to spawn `--version` shouldn't vanish unexpectedly.
    if (isCopilotShim) usable = false;
  }

  VERIFY_CACHE.set(cacheKey, usable);
  return usable;
}

export interface DetectAgentsOptions {
  /** Probe candidate binaries to filter out broken stubs/shims (default true). */
  verify?: boolean;
}

/** Detect installed coding agents by looking up their command and aliases on PATH and standard install folders. */
export function detectAgents(options: DetectAgentsOptions = {}): DetectedAgent[] {
  const verify = options.verify !== false;
  const detected: DetectedAgent[] = [];
  for (const def of KNOWN_AGENTS) {
    const candidates = [def.command, ...(def.aliases ?? [])];
    let resolvedCommand = def.command;
    let resolvedPath: string | null = null;
    for (const candidate of candidates) {
      const found = which(candidate);
      if (!found) continue;
      if (verify && !verifyAgentBinary(found)) continue;
      resolvedCommand = candidate;
      resolvedPath = found;
      break;
    }
    if (!resolvedPath) continue;
    detected.push({
      id: def.id,
      name: def.name,
      command: resolvedCommand,
      path: resolvedPath,
      description: def.description,
      install: def.install,
      args: def.args ?? [],
    });
  }
  return detected;
}

/**
 * Pick the agent to use for a preference ("auto", a known id, or a custom command on PATH).
 * Falls back to the first detected agent unless `allowFallback` is false.
 */
export function selectAgent(
  preference: string,
  detected: DetectedAgent[] = detectAgents(),
  options: { allowFallback?: boolean } = {},
): DetectedAgent | undefined {
  const pref = (preference || "auto").trim();
  const allowFallback = options.allowFallback !== false;
  if (pref !== "auto") {
    const known = KNOWN_AGENTS.find(
      (agent) => agent.id === pref || agent.command === pref || (agent.aliases?.includes(pref) ?? false),
    );
    if (known) {
      const match = detected.find((agent) => agent.id === known.id);
      if (match) return match;
    } else {
      const path = which(pref);
      if (path) {
        return {
          id: pref,
          name: pref,
          command: pref,
          path,
          description: "Custom agent command.",
          install: "",
          args: [],
        };
      }
    }
    if (!allowFallback) return undefined;
  }
  return detected[0];
}

/** Like selectAgent, but throws a helpful error when no agent is available. */
export function requireAgent(preference: string, options: { explicit?: boolean } = {}): DetectedAgent {
  const detected = detectAgents();
  const agent = selectAgent(preference, detected, { allowFallback: !options.explicit });
  if (agent) return agent;

  if (options.explicit && preference !== "auto") {
    throw new MemarError("AGENT_NOT_FOUND", `Agent "${preference}" is not installed or not on PATH.`, {
      hint: "Run `memar agents` to see detected agents and install hints.",
    });
  }
  throw new MemarError("AGENT_NOT_FOUND", "No coding agent was found on PATH.", {
    hint: `Install one (for example: ${KNOWN_AGENTS[0]!.install}), then run \`memar agents\` to verify.`,
  });
}

export interface LaunchCommand {
  command: string;
  args: string[];
}

function quoteForCmd(value: string): string {
  const sanitized = value.replace(/[\r\n\0]/g, "");
  if (!/[\s"&|<>^%]/.test(sanitized)) return sanitized;
  return `"${sanitized.replace(/"/g, '\\"')}"`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function agentCommandLine(agent: Pick<DetectedAgent, "command" | "args"> & { path?: string }, shell: "cmd" | "posix"): string {
  const exe = agent.path || agent.command;
  const parts = [exe, ...(agent.args ?? [])];
  return shell === "cmd" ? parts.map(quoteForCmd).join(" ") : parts.map(shellQuote).join(" ");
}

/**
 * Build the platform command that opens a visible terminal in `dir` and runs the agent.
 * Exported for tests and for `memar agents launch --print`.
 */
export function buildTerminalLaunch(
  agent: Pick<DetectedAgent, "command" | "args"> & { path?: string },
  dir: string,
  platform: NodeJS.Platform = process.platform,
  whichFn: (command: string) => string | null = which,
): LaunchCommand {
  if (platform === "win32") {
    const cmdLine = agentCommandLine(agent, "cmd");
    const wt = whichFn("wt");
    if (wt) {
      return {
        command: wt,
        args: ["-w", "-1", "new-tab", "--startingDirectory", dir, "cmd.exe", "/k", cmdLine],
      };
    }
    return {
      command: "cmd.exe",
      args: ["/c", "start", "", "/D", dir, "cmd.exe", "/k", cmdLine],
    };
  }
  if (platform === "darwin") {
    const safeDir = dir.replace(/[\r\n\0]/g, "");
    const script = `cd ${shellQuote(safeDir)} && ${agentCommandLine(agent, "posix")}`;
    const escaped = script.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return {
      command: "osascript",
      args: ["-e", `tell application "Terminal" to do script "${escaped}"`, "-e", 'tell application "Terminal" to activate'],
    };
  }
  // Linux and other Unix-like systems: keep the terminal open after the agent exits.
  const script = `cd ${shellQuote(dir)} && ${agentCommandLine(agent, "posix")}; echo; echo "Agent session ended. Press Enter to close."; read -r _`;
  const candidates: Array<{ bin: string; args: (cmd: string) => string[] }> = [
    { bin: "x-terminal-emulator", args: (cmd) => ["-e", "bash", "-lc", cmd] },
    { bin: "gnome-terminal", args: (cmd) => ["--", "bash", "-lc", cmd] },
    { bin: "konsole", args: (cmd) => ["-e", "bash", "-lc", cmd] },
    { bin: "alacritty", args: (cmd) => ["-e", "bash", "-lc", cmd] },
    { bin: "kitty", args: (cmd) => ["bash", "-lc", cmd] },
    { bin: "wezterm", args: (cmd) => ["start", "--", "bash", "-lc", cmd] },
    { bin: "xterm", args: (cmd) => ["-e", "bash", "-lc", cmd] },
  ];
  for (const candidate of candidates) {
    const found = whichFn(candidate.bin);
    if (found) return { command: found, args: candidate.args(script) };
  }
  return { command: candidates[0]!.bin, args: candidates[0]!.args(script) };
}

function spawnDetached(command: string, args: string[]): void {
  const child = Bun.spawn([command, ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    windowsHide: false,
  });
  child.unref();
}

/** Open a new terminal window in `dir` and start the agent there (web UI path). */
export function launchAgentInTerminal(dir: string, agent: Pick<DetectedAgent, "command" | "args"> & { path?: string }): void {
  const launch = buildTerminalLaunch(agent, dir);
  try {
    spawnDetached(launch.command, launch.args);
  } catch (error) {
    throw new MemarError("AGENT_LAUNCH_FAILED", `Could not open a terminal for ${agent.command}: ${errorMessage(error)}`, {
      hint: "Run `memar agents` to check the agent, or launch it manually in the project folder.",
      cause: error,
    });
  }
}

/** Run the agent attached to the current terminal (CLI / TUI path). Returns its exit code. */
export async function launchAgentAttached(dir: string, agent: Pick<DetectedAgent, "command" | "args"> & { path?: string }): Promise<number> {
  const target = agent.path || agent.command;
  const fullArgs = agent.args ?? [];
  const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(target);
  const argv = isWinScript
    ? ["cmd.exe", "/d", "/s", "/c", `"${[target, ...fullArgs].map(quoteForCmd).join(" ")}"`]
    : [target, ...fullArgs];
  try {
    const child = Bun.spawn(argv, {
      cwd: dir,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, MEMAR_PROJECT_DIR: dir },
      windowsVerbatimArguments: isWinScript,
    });
    return await child.exited;
  } catch (error) {
    throw new MemarError("AGENT_LAUNCH_FAILED", `Could not launch ${agent.command}: ${errorMessage(error)}`, {
      hint: "Make sure the command works in your terminal, then try again.",
      cause: error,
    });
  }
}

/** Open a folder in the system file explorer. */
export function openInFileExplorer(dir: string): void {
  const platform = process.platform;
  try {
    if (platform === "win32") {
      spawnDetached("explorer.exe", [dir]);
    } else if (platform === "darwin") {
      spawnDetached("open", [dir]);
    } else {
      spawnDetached("xdg-open", [dir]);
    }
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not open ${dir} in the file explorer: ${errorMessage(error)}`, { cause: error });
  }
}

/** Open an http(s) URL in the default browser. */
export function openUrl(url: string): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    const safeUrl = parsed.toString();
    if (process.platform === "win32") {
      Bun.spawn(["rundll32.exe", "url.dll,FileProtocolHandler", safeUrl], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        windowsHide: true,
      }).unref();
    } else if (process.platform === "darwin") {
      spawnDetached("open", [safeUrl]);
    } else {
      spawnDetached("xdg-open", [safeUrl]);
    }
  } catch {
    // Opening a browser is a convenience; never fatal.
  }
}
