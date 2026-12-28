import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { basename, delimiter, join, resolve } from "node:path";
import { binDir, installedBinaryPath } from "./config.ts";
import { MemarError, errorMessage } from "./errors.ts";

const BLOCK_START = "# >>> memar >>>";
const BLOCK_END = "# <<< memar <<<";

/** True when running from a `bun build --compile` executable rather than the Bun runtime. */
export function isCompiledBinary(): boolean {
  const exe = basename(process.execPath).toLowerCase();
  return exe !== "bun" && exe !== "bun.exe";
}

function normalizeDirEntry(value: string): string {
  const normalized = value.trim().replace(/[\\/]+$/, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function normalizePathText(value: string): string {
  return value.replace(/[\\/]+$/, "");
}

/* ----------------------------- Windows user PATH --------------------------- */

function runPowerShell(script: string, extraEnv: Record<string, string> = {}): { ok: boolean; stdout: string; stderr: string } {
  // Windows PowerShell otherwise encodes redirected output in the OEM code page.
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    script,
  ].join("\n");
  const result = Bun.spawnSync(
    ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
    {
      env: { ...process.env, ...extraEnv },
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    },
  );
  const stdout = result.stdout ? Buffer.from(result.stdout).toString("utf8") : "";
  const stderr = result.stderr ? Buffer.from(result.stderr).toString("utf8") : "";
  return { ok: result.exitCode === 0, stdout, stderr };
}

function readWindowsUserPath(): string {
  const result = runPowerShell("[Console]::Out.Write([Environment]::GetEnvironmentVariable('Path','User'))");
  if (!result.ok) {
    throw new MemarError("IO_ERROR", `Could not read the Windows user PATH: ${result.stderr.trim() || "PowerShell failed"}`, {
      hint: "You can add the folder manually through System Properties → Environment Variables.",
    });
  }
  return result.stdout;
}

function writeWindowsUserPath(value: string): void {
  const script = [
    "$new = $env:MEMAR_NEW_USER_PATH",
    "if ([string]::IsNullOrEmpty($new)) { $new = $null }",
    "[Environment]::SetEnvironmentVariable('Path', $new, 'User')",
  ].join("\n");
  const result = runPowerShell(script, { MEMAR_NEW_USER_PATH: value });
  if (!result.ok) {
    throw new MemarError("IO_ERROR", `Could not update the Windows user PATH: ${result.stderr.trim() || "PowerShell failed"}`, {
      hint: `Check this folder in your user PATH: ${binDir()}`,
    });
  }
}

function splitWindowsPath(pathValue: string): string[] {
  // Normalize for comparison only. Other entries must survive a round trip verbatim.
  return pathValue ? pathValue.split(";") : [];
}

function windowsPathContains(pathValue: string, dir: string): boolean {
  const target = normalizeDirEntry(dir);
  return splitWindowsPath(pathValue).some((entry) => normalizeDirEntry(entry) === target);
}

function addWindowsPath(dir: string): { updated: boolean; alreadyPresent: boolean } {
  const current = readWindowsUserPath();
  if (windowsPathContains(current, dir)) return { updated: false, alreadyPresent: true };
  const entries = splitWindowsPath(current);
  entries.push(dir);
  writeWindowsUserPath(entries.join(";"));
  return { updated: true, alreadyPresent: false };
}

function removeWindowsPath(dir: string): boolean {
  const current = readWindowsUserPath();
  const entries = splitWindowsPath(current);
  const target = normalizeDirEntry(dir);
  const next = entries.filter((entry) => normalizeDirEntry(entry) !== target);
  if (next.length === entries.length) return false;
  writeWindowsUserPath(next.join(";"));
  return true;
}

/* ------------------------------- POSIX shell rc ---------------------------- */

function shellQuoteDouble(value: string): string {
  return value.replace(/["\\$`]/g, (ch) => `\\${ch}`);
}

function posixPathExportLine(dir: string, fish: boolean): string {
  const home = homedir();
  const isHome = dir === home;
  const underHome = !isHome && dir.startsWith(home + "/");
  const quoted = isHome
    ? `"$HOME"`
    : underHome
      ? `"$HOME${shellQuoteDouble(dir.slice(home.length))}"`
      : `"${shellQuoteDouble(dir)}"`;
  if (fish) {
    return `fish_add_path ${quoted}`;
  }
  return `export PATH=${quoted.slice(0, -1)}:$PATH"`;
}

function posixRcFiles(): Array<{ file: string; fish: boolean }> {
  const home = homedir();
  const files: Array<{ file: string; fish: boolean }> = [
    { file: join(home, ".bashrc"), fish: false },
    { file: join(home, ".zshrc"), fish: false },
    { file: join(home, ".profile"), fish: false },
  ];
  for (const name of [".bash_profile", ".bash_login", ".zprofile"]) {
    const file = join(home, name);
    if (existsSync(file)) files.push({ file, fish: false });
  }
  const fishConfigDir = join(home, ".config", "fish");
  if (existsSync(fishConfigDir) || Bun.which("fish")) {
    files.push({ file: join(fishConfigDir, "config.fish"), fish: true });
  }

  return files;
}

function blockPattern(): RegExp {
  return /# >>> memar >>>\r?\n[\s\S]*?# <<< memar <<<\r?\n?/g;
}

function addPosixPath(dir: string): { updated: boolean; alreadyPresent: boolean; files: string[] } {
  const files: string[] = [];
  let alreadyPresent = false;
  for (const { file, fish } of posixRcFiles()) {
    let content = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (content.includes(BLOCK_START)) {
      alreadyPresent = true;
      continue;
    }
    const block = `${BLOCK_START}\n${posixPathExportLine(dir, fish)}\n${BLOCK_END}\n`;
    const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    try {
      mkdirSync(resolve(file, ".."), { recursive: true });
      writeFileSync(file, `${content}${prefix}${content.length > 0 ? "\n" : ""}${block}`, "utf8");
      files.push(file);
    } catch {
      // Ignore unwritable rc files (e.g. read-only home); caller reports the ones that worked.
    }
  }
  return { updated: files.length > 0, alreadyPresent: alreadyPresent && files.length === 0, files };
}

function removePosixPath(): string[] {
  const changed: string[] = [];
  for (const { file } of posixRcFiles()) {
    if (!existsSync(file)) continue;
    const content = readFileSync(file, "utf8");
    if (!content.includes(BLOCK_START)) continue;
    const next = content.replace(blockPattern(), "").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "\n");
    try {
      writeFileSync(file, next, "utf8");
      changed.push(file);
    } catch {
      // ignore
    }
  }
  return changed;
}

function posixPathInRc(dir: string = binDir()): boolean {
  if (process.env.PATH?.split(delimiter).some((entry) => normalizeDirEntry(entry) === normalizeDirEntry(dir))) {
    return true;
  }
  for (const { file } of posixRcFiles()) {
    if (existsSync(file) && readFileSync(file, "utf8").includes(BLOCK_START)) return true;
  }
  return false;
}

/* --------------------------------- Public API ------------------------------ */

export function addPathEntry(dir: string): { updated: boolean; alreadyPresent: boolean; note?: string } {
  if (process.platform === "win32") return addWindowsPath(dir);
  const result = addPosixPath(dir);
  return result.files.length > 0
    ? { updated: true, alreadyPresent: false, note: `Updated ${result.files.join(", ")}` }
    : { updated: false, alreadyPresent: result.alreadyPresent };
}

export function removePathEntry(dir: string): boolean {
  if (process.platform === "win32") return removeWindowsPath(dir);
  return removePosixPath().length > 0;
}

export interface PathStatus {
  binDir: string;
  installedPath: string;
  installed: boolean;
  inUserPath: boolean;
  onProcessPath: boolean;
  whichMemar: string | null;
}

export function userPathContains(dir: string): boolean {
  try {
    if (process.platform === "win32") return windowsPathContains(readWindowsUserPath(), dir);
    return posixPathInRc(dir);
  } catch {
    return false;
  }
}

export function pathStatus(): PathStatus {
  const dir = binDir();
  const dest = installedBinaryPath();
  return {
    binDir: dir,
    installedPath: dest,
    installed: existsSync(dest),
    inUserPath: userPathContains(dir),
    onProcessPath: (process.env.PATH ?? "").split(delimiter).some((entry) => normalizeDirEntry(entry) === normalizeDirEntry(dir)),
    whichMemar: Bun.which("memar") ?? null,
  };
}

export interface InstallOptions {
  /** Source binary. Defaults to the currently running compiled executable. */
  from?: string;
  /** Add ~/.memar/bin to the user PATH. Default true. */
  addPath?: boolean;
}

export interface InstallResult {
  source: string;
  destination: string;
  copied: boolean;
  path: { updated: boolean; alreadyPresent: boolean; entry: string; note?: string };
}

/** Copy the memar binary into ~/.memar/bin and add that folder to the user PATH. */
export function installBinary(options: InstallOptions = {}): InstallResult {
  if (!options.from && !isCompiledBinary()) {
    throw new MemarError("NOT_COMPILED", "`memar install` needs the compiled binary, but you are running from source with Bun.", {
      hint: "Run `bun run build` first, then run `dist/memar install` (or `memar install --from <path>`).",
    });
  }
  const source = resolve(options.from ?? process.execPath);
  if (!existsSync(source) || !statSync(source).isFile()) {
    throw new MemarError("NOT_FOUND", `Binary not found: ${source}`);
  }
  const entry = binDir();
  const destination = installedBinaryPath();

  let copied = false;
  try {
    mkdirSync(entry, { recursive: true });
    if (normalizeDirEntry(resolve(source)) !== normalizeDirEntry(resolve(destination))) {
      const staged = join(entry, `.memar-${randomUUID()}.tmp`);
      try {
        copyFileSync(source, staged);
        if (process.platform !== "win32") chmodSync(staged, 0o755);
        renameSync(staged, destination);
        copied = true;
      } finally {
        rmSync(staged, { force: true });
      }
    }
    if (process.platform !== "win32") chmodSync(destination, 0o755);
  } catch (error) {
    throw new MemarError("IO_ERROR", `Could not install the binary to ${destination}: ${errorMessage(error)}`, {
      hint: "If memar is currently running from that file, close it and try again.",
      cause: error,
    });
  }

  const addToPath = options.addPath !== false;
  const pathResult = addToPath ? addPathEntry(entry) : { updated: false, alreadyPresent: false };
  const result: InstallResult = {
    source,
    destination,
    copied,
    path: { ...pathResult, entry },
  };
  return result;
}

export interface UninstallResult {
  binaryPath: string;
  binaryRemoved: boolean;
  removeScheduled: boolean;
  pathEntryWasPresent: boolean;
  pathRemoved: boolean;
  note?: string;
}

/** Remove the installed binary and the PATH entry. Safe to run from the installed binary. */
export function uninstallBinary(): UninstallResult {
  const entry = binDir();
  const dest = installedBinaryPath();
  const existed = existsSync(dest);
  let removeScheduled = false;
  let binaryRemoved = false;

  if (existed) {
    try {
      rmSync(dest, { force: true });
      binaryRemoved = true;
    } catch {
      if (process.platform === "win32" && normalizeDirEntry(resolve(process.execPath)) === normalizeDirEntry(resolve(dest))) {
        // A running Windows executable cannot delete itself; let a detached shell do it a moment later.
        try {
          Bun.spawn(["cmd.exe", "/d", "/c", 'ping -n 2 127.0.0.1 >nul & del /f /q "%MEMAR_DELETE_TARGET%"'], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
            windowsHide: true,
            env: { ...process.env, MEMAR_DELETE_TARGET: dest },
          }).unref();
          removeScheduled = true;
        } catch {
          // reported below
        }
      }
    }
  }

  // Don't swallow a failed registry read or read it twice during uninstall.
  const hadPosixEntry = process.platform !== "win32" && userPathContains(entry);
  const pathRemoved = removePathEntry(entry);
  const pathEntryWasPresent = pathRemoved || hadPosixEntry;

  const result: UninstallResult = {
    binaryPath: dest,
    binaryRemoved,
    removeScheduled,
    pathEntryWasPresent,
    pathRemoved,
  };
  if (existed && !binaryRemoved && !removeScheduled) {
    result.note = `Could not delete ${dest}. Close any running memar process and remove it manually.`;
  }
  return result;
}

export { normalizePathText };
