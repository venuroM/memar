import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { MemarError, errorMessage } from "./errors.ts";
import { findToolchainSpec } from "./toolchain.ts";

/** Commands that normally stay alive forever (dev servers, watchers) and shouldn't auto-run to completion. */
const LONG_RUNNING_PATTERNS = [
  /(?:^|\s)(?:dev|serve|watch|start)(?:\s|$)/i,
  /\buvicorn\b/i,
  /\brunserver\b/i,
  /--reload\b/i,
  /--watch\b/i,
  /\bgo\s+run\b/i,
  /\bcargo\s+run\b/i,
  /\bdotnet\s+run\b/i,
  /\bflutter\s+run\b/i,
  /\bjava\s+-jar\b/i,
];

/** Shell builtins that don't have a standalone binary on PATH. */
const POSIX_SHELL_BUILTINS = new Set(["cd", "echo", "set", "export", "mkdir", "cp", "mv", "rm", "ls", "cat", "true", "false"]);
const WIN_SHELL_BUILTINS = new Set(["cd", "echo", "set", "mkdir", "dir", "type", "copy", "move", "del"]);

export interface ClassifiedCommand {
  command: string;
  executable: string | null;
  toolchainId: string | null;
  longRunning: boolean;
  available: boolean;
}

/** Extract the first command token from a shell command line. */
export function leadingExecutable(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  const first = trimmed.split(/\s+/)[0]!;
  if (!first || first.includes("=")) return null;
  return first;
}

/** True when a command looks like a long-running server/watcher or interactive run step. */
export function isLongRunningCommand(command: string): boolean {
  const trimmed = command.trim();
  // `bun run build`, `bun run typecheck`, `bun run dev -- --help` should NOT be treated as servers.
  if (/\s--help\b|\s-h\b/i.test(trimmed)) return false;
  if (/\b(?:bun|npm|pnpm|yarn)\s+run\s+(?:build|test|lint|check|typecheck|format|fmt)\b/i.test(trimmed)) {
    return false;
  }
  return LONG_RUNNING_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function shouldRunSetup(step: { command: string; auto?: boolean }): boolean {
  return step.auto ?? !isLongRunningCommand(step.command);
}

/** Classify a post-scaffold command so UIs can preselect short setup commands and warn about missing tools. */
export function classifyCommand(
  command: string,
  whichFn: (bin: string) => string | null = (bin) => Bun.which(bin) ?? null,
): ClassifiedCommand {
  const exec = leadingExecutable(command);
  const longRunning = isLongRunningCommand(command);
  if (!exec) {
    return { command, executable: null, toolchainId: null, longRunning, available: true };
  }
  const lower = exec.toLowerCase();
  const builtins = process.platform === "win32" ? WIN_SHELL_BUILTINS : POSIX_SHELL_BUILTINS;
  if (builtins.has(lower) || exec.startsWith(".") || exec.startsWith("/") || exec.includes("\\")) {
    return { command, executable: exec, toolchainId: null, longRunning, available: true };
  }
  const spec = findToolchainSpec(lower);
  const found = whichFn(exec) ?? (lower === "python" ? whichFn("python3") : lower === "python3" ? whichFn("python") : null);
  return {
    command,
    executable: exec,
    toolchainId: spec?.id ?? null,
    longRunning,
    available: Boolean(found),
  };
}

export interface CommandRunResult {
  command: string;
  exitCode: number;
  ok: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  missingTool?: string;
  toolchainId?: string;
  timedOut?: boolean;
}

export interface RunCommandOptions {
  cwd: string;
  /** Per-command timeout in milliseconds (default 5 minutes). */
  timeoutMs?: number;
  /** Attach directly to the parent terminal (for CLI / TUI). */
  inheritStdio?: boolean;
  /** Streaming callback when capturing output. */
  onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
  /** Optional abort signal. */
  signal?: AbortSignal;
  /** Injectable PATH lookup for tests. */
  which?: (bin: string) => string | null;
}

function shellSpawnSpec(command: string, platform: NodeJS.Platform = process.platform): { argv: string[]; windowsVerbatimArguments: boolean } {
  if (platform === "win32") {
    return {
      argv: ["cmd.exe", "/d", "/s", "/c", `"${command}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { argv: ["sh", "-c", command], windowsVerbatimArguments: false };
}

function assertWorkingDir(cwd: string): string {
  const resolved = resolve(cwd);
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new MemarError("NOT_FOUND", `Project folder not found: ${resolved}`);
  }
  return resolved;
}

/** Run a single post-scaffold command inside `options.cwd`. */
export async function runSingleCommand(command: string, options: RunCommandOptions): Promise<CommandRunResult> {
  const cwd = assertWorkingDir(options.cwd);
  const trimmed = command.trim();
  if (!trimmed) {
    throw new MemarError("USAGE", "Command cannot be empty.");
  }

  const info = classifyCommand(trimmed, options.which);
  if (!info.available && info.executable) {
    return {
      command: trimmed,
      exitCode: 127,
      ok: false,
      stdout: "",
      stderr: `"${info.executable}" was not found on PATH.`,
      durationMs: 0,
      missingTool: info.executable,
      ...(info.toolchainId ? { toolchainId: info.toolchainId } : {}),
    };
  }

  const started = performance.now();
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;
  let timedOut = false;

  try {
    const { argv, windowsVerbatimArguments } = shellSpawnSpec(trimmed);
    if (options.signal?.aborted) {
      return { command: trimmed, exitCode: 130, ok: false, stdout: "", stderr: "Command cancelled.", durationMs: 0 };
    }
    const child = options.inheritStdio
      ? Bun.spawn(argv, { cwd, stdin: "inherit", stdout: "inherit", stderr: "inherit", windowsVerbatimArguments })
      : Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsVerbatimArguments });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      try {
        if (process.platform === "win32" && child.pid) {
          Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(child.pid)], {
            stdout: "ignore",
            stderr: "ignore",
            windowsHide: true,
          });
        } else {
          child.kill();
        }
      } catch {
        // already exited
      }
    };
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => {
        timedOut = true;
        onAbort();
      }, timeoutMs);
    }

    const readStream = async (stream: ReadableStream<Uint8Array> | null | undefined, kind: "stdout" | "stderr"): Promise<string> => {
      if (!stream) return "";
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        text += chunk;
        options.onOutput?.(kind, chunk);
      }
      const tail = decoder.decode();
      if (tail) {
        text += tail;
        options.onOutput?.(kind, tail);
      }
      return text;
    };

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        readStream(child.stdout, "stdout"),
        readStream(child.stderr, "stderr"),
        child.exited,
      ]);
      return {
        command: trimmed,
        exitCode,
        ok: exitCode === 0 && !timedOut && !options.signal?.aborted,
        stdout,
        stderr: timedOut ? `${stderr}\nCommand timed out after ${Math.round(timeoutMs / 1000)}s.`.trim() : stderr,
        durationMs: Math.max(0, Math.round(performance.now() - started)),
        ...(timedOut ? { timedOut: true } : {}),
      };
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not run "${trimmed}": ${errorMessage(error)}`, { cause: error });
  }
}

export interface RunCommandsOptions extends RunCommandOptions {
  /** Stop on the first non-zero exit code (default true). */
  stopOnError?: boolean;
  onStepStart?: (command: string, index: number, total: number) => void;
  onStepDone?: (result: CommandRunResult, index: number, total: number) => void;
}

/** Run multiple post-scaffold commands sequentially in `options.cwd`. */
export async function runCommands(commands: string[], options: RunCommandsOptions): Promise<CommandRunResult[]> {
  const results: CommandRunResult[] = [];
  const stopOnError = options.stopOnError !== false;
  for (let i = 0; i < commands.length; i++) {
    if (i > 0 && options.signal?.aborted) break;
    const command = commands[i]!;
    options.onStepStart?.(command, i, commands.length);
    const result = await runSingleCommand(command, options);
    results.push(result);
    options.onStepDone?.(result, i, commands.length);
    if (!result.ok && stopOnError) break;
  }
  return results;
}
