import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "bun:test";
import { MemarError, isMemarError, type ErrorCode } from "../src/core/errors.ts";

/** Create an isolated temporary folder for a test. */
export function makeTempDir(prefix = "memar-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Remove a temporary folder tree. */
export function removeDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

/** Assert that `fn` throws a MemarError with the given code (and optional field). */
export function expectMemarError(fn: () => unknown, code: ErrorCode, field?: string): MemarError {
  let caught: unknown;
  let threw = false;
  try {
    fn();
  } catch (error) {
    threw = true;
    caught = error;
  }
  if (!threw) throw new Error(`Expected a MemarError with code ${code}, but nothing was thrown.`);
  if (!isMemarError(caught)) throw caught;
  expect(caught.code).toBe(code);
  if (field !== undefined) expect(caught.field).toBe(field);
  return caught;
}

/** Replace process.env values for the duration of a callback, then restore them. */
export function withEnv<T>(patch: Record<string, string | undefined>, fn: () => T): T {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(patch)) previous[key] = process.env[key];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
