import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { binDir, installedBinaryPath, type MemarConfig } from "../src/core/config.ts";
import { addPathEntry, installBinary, isCompiledBinary, removePathEntry, uninstallBinary } from "../src/core/install.ts";
import { expectMemarError, removeDir } from "./helpers.ts";

let home: string;
let scratch: string;
let previousHome: string | undefined;

beforeEach(() => {
  previousHome = process.env.MEMAR_HOME;
  home = mkdtempSync(join(tmpdir(), "memar-install-home-"));
  scratch = mkdtempSync(join(tmpdir(), "memar-install-src-"));
  process.env.MEMAR_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = previousHome;
  removeDir(home);
  removeDir(scratch);
});

describe("installBinary", () => {
  test("detects running from source instead of a compiled binary", () => {
    const exec = basename(process.execPath).toLowerCase();
    expect(isCompiledBinary()).toBe(exec !== "bun" && exec !== "bun.exe");
    if (!isCompiledBinary()) {
      const error = expectMemarError(() => installBinary(), "NOT_COMPILED");
      expect(error.hint).toContain("bun run build");
    }
  });

  test("copies a binary into ~/.memar/bin without touching PATH when addPath is false", () => {
    const source = join(scratch, "memar-build.exe");
    writeFileSync(source, "fake compiled binary v1", "utf8");

    const first = installBinary({ from: source, addPath: false });
    const destination = installedBinaryPath();
    expect(destination).toBe(join(binDir(), process.platform === "win32" ? "memar.exe" : "memar"));
    expect(first.source).toBe(resolve(source));
    expect(first.destination).toBe(destination);
    expect(first.copied).toBe(true);
    expect(first.path).toEqual({ entry: binDir(), updated: false, alreadyPresent: false });
    expect(existsSync(destination)).toBe(true);
    expect(readFileSync(destination, "utf8")).toBe("fake compiled binary v1");

    // Installing again from a newer build refreshes the copy.
    const newer = join(scratch, "memar-build-v2.exe");
    writeFileSync(newer, "fake compiled binary v2", "utf8");
    const second = installBinary({ from: newer, addPath: false });
    expect(second.copied).toBe(true);
    expect(readFileSync(destination, "utf8")).toBe("fake compiled binary v2");

    // Installing the destination onto itself is a no-op copy.
    const same = installBinary({ from: destination, addPath: false });
    expect(same.copied).toBe(false);
    expect(readFileSync(destination, "utf8")).toBe("fake compiled binary v2");
  });

  test("reports a missing source file", () => {
    const error = expectMemarError(
      () => installBinary({ from: join(scratch, "missing.exe"), addPath: false }),
      "NOT_FOUND",
    );
    expect(error.message).toContain("missing.exe");
    expect(existsSync(installedBinaryPath())).toBe(false);
  });
});

// Execute Memar's actual PowerShell commands, redirecting only the persistent
// variable to a disposable process variable. Never write the developer's PATH.
test.skipIf(process.platform !== "win32")("Windows PATH round-trips through PowerShell, including the last entry", () => {
  const spawn = Bun.spawnSync;
  const original = "C:\\Tools;C:\\کار من\\bin;; C:\\Keep Space ;";
  let stored = original;
  const intercept = spyOn(Bun, "spawnSync");
  try {
    intercept.mockImplementation(((args: string[], options: { env: Record<string, string> }) => {
      expect(args[0]).toBe("powershell.exe");
      const command = args.at(-1)!.replaceAll("'User'", "'Process'").replaceAll("'Path'", "'MEMAR_TEST_PATH'");
      expect(command).not.toMatch(/\b(User|Machine)\b/i);
      const writing = command.includes("::SetEnvironmentVariable");
      const script = writing ? command + "\n[Console]::Out.Write($env:MEMAR_TEST_PATH)" : command;
      const result = spawn([...args.slice(0, -1), script], {
        ...options,
        env: { ...options.env, MEMAR_TEST_PATH: stored },
      });
      if (writing && result.exitCode === 0) stored = result.stdout.toString("utf8");
      return result;
    }) as typeof Bun.spawnSync);
    const source = join(scratch, "memar.exe");
    writeFileSync(source, "test");
    expect(installBinary({ from: source }).path.updated).toBe(true);
    expect(stored).toBe(original + ";" + binDir());
    expect(addPathEntry(binDir().toUpperCase() + "\\").alreadyPresent).toBe(true);
    expect(uninstallBinary()).toMatchObject({ binaryRemoved: true, pathRemoved: true, pathEntryWasPresent: true });
    expect(stored).toBe(original);
    expect(removePathEntry(binDir())).toBe(false);
    stored = binDir();
    expect(removePathEntry(binDir())).toBe(true);
    expect(stored).toBe("");
  } finally {
    intercept.mockRestore();
  }
}, 30000);

// Keep the type import used so this file stays honest about config usage.
export type _Config = MemarConfig;
