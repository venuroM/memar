import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { binDir, installedBinaryPath, type MemarConfig } from "../src/core/config.ts";
import { installBinary, isCompiledBinary } from "../src/core/install.ts";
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

// Keep the type import used so this file stays honest about config usage.
export type _Config = MemarConfig;
