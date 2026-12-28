import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { shouldRunSetup, classifyCommand, isLongRunningCommand, runCommands, runSingleCommand } from "../src/core/runner.ts";
import { removeDir } from "./helpers.ts";

test("setup respects explicit opt-outs and defaults to short commands", () => {
  expect(shouldRunSetup({ command: "npm install", auto: false })).toBe(false);
  expect(shouldRunSetup({ command: "npm install" })).toBe(true);
  expect(shouldRunSetup({ command: "npm run dev" })).toBe(false);
  expect(shouldRunSetup({ command: "npm run dev", auto: true })).toBe(true);
});

let workDir: string;

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), "memar-runner-"));
});

afterEach(() => {
  removeDir(workDir);
});

describe("command classification", () => {
  test("distinguishes long-running servers from setup commands", () => {
    expect(isLongRunningCommand("npm install")).toBe(false);
    expect(isLongRunningCommand("bun test")).toBe(false);
    expect(isLongRunningCommand("bun run build")).toBe(false);
    expect(isLongRunningCommand("bun run dev -- --help")).toBe(false);

    expect(isLongRunningCommand("npm run dev")).toBe(true);
    expect(isLongRunningCommand("uvicorn app.main:app --reload")).toBe(true);
    expect(isLongRunningCommand("go run ./cmd/server")).toBe(true);
    expect(isLongRunningCommand("cargo run -- --name Ada")).toBe(true);
  });

  test("reports missing executables cleanly", () => {
    const info = classifyCommand("cargo test", () => null);
    expect(info.available).toBe(false);
    expect(info.executable).toBe("cargo");
    expect(info.toolchainId).toBe("rust");
  });
});

describe("runSingleCommand / runCommands", () => {
  test("pre-cancelled commands never launch, including attached setup steps", async () => {
    const controller = new AbortController();
    controller.abort();
    for (const inheritStdio of [true, false]) {
      const results = await runCommands(["echo first", "echo second"], {
        cwd: workDir, signal: controller.signal, inheritStdio, stopOnError: false,
      });
      expect(results).toHaveLength(1);
      expect(results[0]?.exitCode).toBe(130);
    }
  });

  test("executes a command in the target folder and captures stdout", async () => {
    const res = await runSingleCommand("bun -e \"console.log('hello-memar')\"", { cwd: workDir });
    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe("hello-memar");
  });

  test("returns missingTool without spawning when executable is absent", async () => {
    const res = await runSingleCommand("definitely-not-installed-bin --help", {
      cwd: workDir,
      which: () => null,
    });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(127);
    expect(res.missingTool).toBe("definitely-not-installed-bin");
  });

  test("stops on error when stopOnError is true", async () => {
    const results = await runCommands(
      ["bun -e \"console.log('one')\"", "bun -e \"process.exit(3)\"", "bun -e \"console.log('three')\""],
      { cwd: workDir, stopOnError: true },
    );
    expect(results).toHaveLength(2);
    expect(results[0]!.ok).toBe(true);
    expect(results[1]!.ok).toBe(false);
    expect(results[1]!.exitCode).toBe(3);
  });
});
