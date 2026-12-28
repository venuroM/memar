import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CACHE_SCHEMA_VERSION,
  DEFAULT_CACHE_TTL_MS,
  OFFICIAL_GENERATORS,
  cacheIndexPath,
  clearGeneratorCache,
  computeSha256,
  evaluateCacheHealth,
  findOfficialGenerator,
  getGeneratorCacheStats,
  pruneGeneratorCache,
  readCacheIndex,
  snapshotDirectoryToBlueprint,
  templatizeText,
  writeCacheIndex,
  type GeneratorCacheEntry,
} from "../src/core/live-scaffold.ts";

let tempHome = "";
const prevHome = process.env.MEMAR_HOME;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "memar-live-cache-"));
  process.env.MEMAR_HOME = tempHome;
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = prevHome;
  if (tempHome) rmSync(tempHome, { recursive: true, force: true });
});

function createCachedBlueprint(id: string, content = "id: demo\n", overrides: Partial<GeneratorCacheEntry> = {}): GeneratorCacheEntry {
  mkdirSync(join(tempHome, "templates"), { recursive: true });
  const filePath = join(tempHome, "templates", `${id}.yaml`);
  writeFileSync(filePath, content, "utf8");
  return {
    id,
    cachedAt: new Date().toISOString(),
    toolVersion: "1.0.0",
    command: `${id} init`,
    fileCount: 3,
    bytes: Buffer.byteLength(content, "utf8"),
    sha256: computeSha256(content),
    blueprintPath: filePath,
    ...overrides,
  };
}

describe("live-scaffold official generators", () => {
  test("ships official generators for major stacks", () => {
    expect(OFFICIAL_GENERATORS.length).toBeGreaterThanOrEqual(7);
    expect(findOfficialGenerator("flutter-official")?.toolchainId).toBe("flutter");
    expect(findOfficialGenerator("vite-react-official")?.toolchainId).toBe("node");
    expect(findOfficialGenerator("rust-cli-official")?.toolchainId).toBe("rust");
  });

  test("templatizes snake, slug, pascal, and title forms and escapes literal handlebars", () => {
    const raw = [
      'name: "memar_tpl_sample"',
      'pkg: "memar-tpl-sample"',
      "class MemarTplSample {}",
      'title: "Memar Tpl Sample"',
      'expr: "${{ github.sha }}"',
    ].join("\n");
    const out = templatizeText(raw, "memar_tpl_sample");
    expect(out).toContain("{{snake}}");
    expect(out).toContain("{{slug}}");
    expect(out).toContain("{{pascal}}");
    expect(out).toContain("{{title}}");
    expect(out).toContain("\\{{ github.sha }}");
  });
});

describe("generator cache schema v2", () => {
  test("computeSha256 is deterministic and content-sensitive", () => {
    const a = computeSha256("hello memar");
    const b = computeSha256("hello memar");
    const c = computeSha256("hello memar!");
    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test("roundtrips v2 cache index and stays backward compatible with v1 flat maps", () => {
    const entry = createCachedBlueprint("go-module-official");
    writeCacheIndex({ [entry.id]: entry });

    const loaded = readCacheIndex();
    expect(loaded[entry.id]).toEqual(entry);

    // Simulate legacy v1 flat map without `version` wrapper.
    writeFileSync(cacheIndexPath(), JSON.stringify({ [entry.id]: entry }), "utf8");
    const loadedV1 = readCacheIndex();
    expect(loadedV1[entry.id]?.blueprintPath).toBe(entry.blueprintPath);
    expect(loadedV1[entry.id]?.sha256).toBe(entry.sha256);
  });

  test("evaluateCacheHealth classifies fresh, tool-updated, expired, missing-file, and corrupted", () => {
    const now = new Date("2026-12-27T00:00:00.000Z");
    const freshEntry = createCachedBlueprint("bun-init-official", "id: bun-init\n", {
      cachedAt: "2026-12-25T00:00:00.000Z",
      toolVersion: "1.4.5",
    });

    expect(evaluateCacheHealth(undefined, "1.4.5", { now })).toEqual({
      health: "uncached",
      staleReason: null,
      ageDays: null,
    });
    expect(evaluateCacheHealth(freshEntry, "1.4.5", { now })).toEqual({
      health: "fresh",
      staleReason: null,
      ageDays: 2,
    });
    expect(evaluateCacheHealth(freshEntry, "1.5.0", { now })).toEqual({
      health: "outdated",
      staleReason: "tool-updated",
      ageDays: 2,
    });

    const expiredEntry = {
      ...freshEntry,
      cachedAt: new Date(now.getTime() - DEFAULT_CACHE_TTL_MS - 2 * 24 * 60 * 60 * 1000).toISOString(),
    };
    expect(evaluateCacheHealth(expiredEntry, "1.4.5", { now }).staleReason).toBe("expired");

    const invalidDateEntry = { ...freshEntry, cachedAt: "not-a-valid-date" };
    expect(evaluateCacheHealth(invalidDateEntry, "1.4.5", { now })).toEqual({
      health: "outdated",
      staleReason: "expired",
      ageDays: null,
    });

    const missingEntry = { ...freshEntry, blueprintPath: join(tempHome, "does-not-exist.yaml") };
    expect(evaluateCacheHealth(missingEntry, "1.4.5", { now })).toEqual({
      health: "corrupted",
      staleReason: "missing-file",
      ageDays: 2,
    });

    writeFileSync(freshEntry.blueprintPath, "tampered content\n", "utf8");
    expect(evaluateCacheHealth(freshEntry, "1.4.5", { now })).toEqual({
      health: "corrupted",
      staleReason: "corrupted",
      ageDays: 2,
    });
  });

  test("prune and clear preserve unrelated files named by a damaged index", () => {
    const path = join(tempHome, "config.json");
    writeFileSync(path, "{}");
    const entry = createCachedBlueprint("bun-init-official", "original", { blueprintPath: path });
    writeCacheIndex({ [entry.id]: entry });
    expect(pruneGeneratorCache().freedBytes).toBe(0);
    expect(existsSync(path)).toBe(true);
    writeCacheIndex({ [entry.id]: entry });
    expect(clearGeneratorCache(entry.id, { removeFile: true }).freedBytes).toBe(0);
    expect(existsSync(path)).toBe(true);
  });

  test("computes aggregate stats, prunes corrupted entries, and clears cached files", () => {
    const good = createCachedBlueprint("bun-init-official", "id: bun-init-official\n");
    const bad = createCachedBlueprint("go-module-official", "id: go-module-official\n");
    writeCacheIndex({ [good.id]: good, [bad.id]: bad });

    // Tamper with `bad` so checksum verification marks it corrupted.
    writeFileSync(bad.blueprintPath, "corrupted!\n", "utf8");

    const stats = getGeneratorCacheStats();
    expect(stats.schemaVersion).toBe(CACHE_SCHEMA_VERSION);
    expect(stats.totalCached).toBe(2);
    expect(stats.corrupted).toBe(1);
    expect(stats.totalFiles).toBe(6);

    const pruned = pruneGeneratorCache();
    expect(pruned.pruned).toEqual([bad.id]);
    expect(existsSync(bad.blueprintPath)).toBe(false);
    expect(readCacheIndex()[good.id]).toBeDefined();

    const cleared = clearGeneratorCache(good.id, { removeFile: true });
    expect(cleared.removed).toBe(true);
    expect(cleared.freedBytes).toBeGreaterThan(0);
    expect(existsSync(good.blueprintPath)).toBe(false);
    expect(readCacheIndex()[good.id]).toBeUndefined();
  });
});

describe("snapshotDirectoryToBlueprint", () => {
  test("captures source files, ignores build/vcs dirs, templatizes folder name, and saves cleanly", () => {
    const sampleDir = join(tempHome, "billing-service");
    mkdirSync(join(sampleDir, "src"), { recursive: true });
    mkdirSync(join(sampleDir, "node_modules", "pkg"), { recursive: true });
    mkdirSync(join(sampleDir, ".git"), { recursive: true });
    writeFileSync(join(sampleDir, "package.json"), '{\n  "name": "billing-service"\n}\n', "utf8");
    writeFileSync(join(sampleDir, "src", "index.ts"), 'console.log("billing-service");\n', "utf8");
    writeFileSync(join(sampleDir, "node_modules", "pkg", "skip.js"), "skip", "utf8");
    writeFileSync(join(sampleDir, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");

    const result = snapshotDirectoryToBlueprint(sampleDir, { save: true });
    expect(result.id).toBe("billing-service");
    expect(result.language).toBe("TypeScript");
    expect(result.fileCount).toBe(2);
    expect(result.savedPath && existsSync(result.savedPath)).toBe(true);
    expect(result.yaml).toContain("{{slug}}");
    expect(result.yaml).not.toContain("node_modules");
    expect(result.yaml).not.toContain(".git/HEAD");
  });
});
