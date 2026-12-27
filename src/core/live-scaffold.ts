import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { memarHome } from "./config.ts";
import { MemarError, errorMessage } from "./errors.ts";
import { kebabCase, pascalCase, snakeCase, titleCase } from "./naming.ts";
import { saveCustomBlueprint } from "./registry.ts";
import { detectToolchain, findToolchainSpec } from "./toolchain.ts";
import { serializeBlueprintDraft } from "./yaml-builder.ts";

/** Current cache index schema version. */
export const CACHE_SCHEMA_VERSION = 2;
/** Default freshness window before cached official templates are flagged as outdated (14 days). */
export const DEFAULT_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Effective cache TTL in ms (respects `MEMAR_CACHE_TTL_DAYS` when set to a positive number). */
export function resolveCacheTtlMs(overrideMs?: number): number {
  if (typeof overrideMs === "number" && Number.isFinite(overrideMs) && overrideMs > 0) return overrideMs;
  const raw = process.env.MEMAR_CACHE_TTL_DAYS?.trim();
  if (raw) {
    const days = Number(raw);
    if (Number.isFinite(days) && days > 0 && days <= 3650) {
      return Math.round(days * 24 * 60 * 60 * 1000);
    }
  }
  return DEFAULT_CACHE_TTL_MS;
}

export type CacheHealth = "fresh" | "outdated" | "corrupted" | "uncached";
export type CacheStaleReason = "tool-updated" | "expired" | "missing-file" | "corrupted";

export interface OfficialGeneratorSpec {
  id: string;
  name: string;
  language: string;
  runtime?: string;
  category: string;
  description: string;
  toolchainId: string;
  commandPreview: string;
  buildArgs: (sampleName: string) => string[];
  outputSubdir: (sampleName: string) => string;
  after: string[];
  tags: string[];
}

export interface GeneratorCacheEntry {
  id: string;
  cachedAt: string;
  toolVersion: string | null;
  command: string;
  fileCount: number;
  bytes: number;
  sha256: string;
  blueprintPath: string;
}

interface CacheIndexDocument {
  version: number;
  updatedAt: string;
  entries: Record<string, GeneratorCacheEntry>;
}

export interface GeneratorStatus extends Omit<OfficialGeneratorSpec, "buildArgs" | "outputSubdir"> {
  toolInstalled: boolean;
  toolVersion: string | null;
  cached: GeneratorCacheEntry | null;
  health: CacheHealth;
  staleReason: CacheStaleReason | null;
  ageDays: number | null;
}

export interface GeneratorCacheStats {
  schemaVersion: number;
  indexPath: string;
  ttlDays: number;
  totalCached: number;
  fresh: number;
  outdated: number;
  corrupted: number;
  totalFiles: number;
  totalBytes: number;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".dart_tool",
  "build",
  "target",
  "dist",
  ".venv",
  "__pycache__",
  "bin",
  "obj",
]);

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp",
  ".jar", ".class", ".exe", ".dll", ".so", ".dylib",
  ".zip", ".tar", ".gz", ".pdf", ".ttf", ".otf", ".woff", ".woff2", ".lockb",
  ".pem", ".key", ".p12", ".pfx",
]);

const SENSITIVE_FILENAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
]);

function isSensitiveFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (SENSITIVE_FILENAMES.has(lower)) return true;
  if (lower.startsWith(".env.") && !lower.endsWith(".example") && !lower.endsWith(".sample") && !lower.endsWith(".template")) {
    return true;
  }
  return false;
}

function isInsideMemarHome(filePath: string): boolean {
  const root = resolve(memarHome());
  const target = resolve(filePath);
  const rel = relative(root, target);
  return Boolean(rel) && !isAbsolute(rel) && !rel.startsWith("..") && !rel.includes(`..${sep}`);
}

const MAX_SNAPSHOT_FILES = 120;
const MAX_FILE_BYTES = 128 * 1024;
const SAMPLE_PROJECT_NAME = "memar_tpl_sample";

/** Official upstream CLI generators whose output can be synced and cached locally. */
export const OFFICIAL_GENERATORS: OfficialGeneratorSpec[] = [
  {
    id: "flutter-official",
    name: "Flutter App (Official)",
    language: "Dart",
    runtime: "Flutter",
    category: "Mobile",
    description: "Synced straight from your installed `flutter create` command and cached locally for instant reuse.",
    toolchainId: "flutter",
    commandPreview: "flutter create <name>",
    buildArgs: (name) => ["create", "--no-pub", name],
    outputSubdir: (name) => name,
    after: ["flutter pub get", "flutter test", "flutter run"],
    tags: ["flutter", "dart", "mobile", "official"],
  },
  {
    id: "vite-react-official",
    name: "React + Vite TS (Official)",
    language: "TypeScript",
    runtime: "Vite",
    category: "Frontend",
    description: "Synced straight from `npm create vite@latest -- --template react-ts` and cached locally.",
    toolchainId: "node",
    commandPreview: "npm create -y vite@latest <name> -- --template react-ts",
    buildArgs: (name) => ["create", "-y", "vite@latest", name, "--", "--template", "react-ts"],
    outputSubdir: (name) => name,
    after: ["npm install", "npm run build", "npm run dev"],
    tags: ["react", "vite", "typescript", "official"],
  },
  {
    id: "rust-cli-official",
    name: "Rust Binary (Official)",
    language: "Rust",
    runtime: "Cargo",
    category: "CLI",
    description: "Synced straight from `cargo init --bin` and cached locally.",
    toolchainId: "rust",
    commandPreview: "cargo init --bin --name <name>",
    buildArgs: (name) => ["init", "--bin", "--name", name],
    outputSubdir: () => ".",
    after: ["cargo test", "cargo run"],
    tags: ["rust", "cargo", "cli", "official"],
  },
  {
    id: "go-module-official",
    name: "Go Module (Official)",
    language: "Go",
    category: "CLI",
    description: "Synced straight from `go mod init` using your installed Go version.",
    toolchainId: "go",
    commandPreview: "go mod init <name>",
    buildArgs: (name) => ["mod", "init", name],
    outputSubdir: () => ".",
    after: ["go test ./...", "go build ./..."],
    tags: ["go", "golang", "official"],
  },
  {
    id: "dotnet-console-official",
    name: ".NET Console (Official)",
    language: "C#",
    runtime: ".NET",
    category: "CLI",
    description: "Synced straight from `dotnet new console` using your installed .NET SDK.",
    toolchainId: "dotnet",
    commandPreview: "dotnet new console -n <name>",
    buildArgs: (name) => ["new", "console", "-n", name, "--no-restore"],
    outputSubdir: (name) => name,
    after: ["dotnet restore", "dotnet build", "dotnet run"],
    tags: ["csharp", "dotnet", "official"],
  },
  {
    id: "elixir-mix-official",
    name: "Elixir Mix (Official)",
    language: "Elixir",
    runtime: "Mix",
    category: "Library",
    description: "Synced straight from `mix new` using your installed Elixir version.",
    toolchainId: "elixir",
    commandPreview: "mix new <name>",
    buildArgs: (name) => ["new", name],
    outputSubdir: (name) => name,
    after: ["mix test"],
    tags: ["elixir", "mix", "official"],
  },
  {
    id: "bun-init-official",
    name: "Bun Starter (Official)",
    language: "TypeScript",
    runtime: "Bun",
    category: "Starter",
    description: "Synced straight from `bun init -y` using your installed Bun version.",
    toolchainId: "bun",
    commandPreview: "bun init -y",
    buildArgs: () => ["init", "-y"],
    outputSubdir: (name) => name,
    after: ["bun install", "bun run index.ts"],
    tags: ["bun", "typescript", "official"],
  },
];

export function cacheIndexPath(): string {
  return join(memarHome(), "cache-index.json");
}

/** Compute a stable SHA-256 hex digest for cache integrity verification. */
export function computeSha256(content: string | Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(content);
  return hasher.digest("hex");
}

/** Write a file atomically via temp file + rename so crashes never leave partial cache state. */
function writeFileAtomic(targetPath: string, content: string): void {
  mkdirSync(memarHome(), { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.${suffix}.tmp`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, targetPath);
  } catch (error) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup failure
    }
    throw error;
  }
}

/** Read and normalize both v1 (flat map) and v2 (versioned document) cache indexes. */
export function readCacheIndex(): Record<string, GeneratorCacheEntry> {
  const path = cacheIndexPath();
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const obj = parsed as Record<string, unknown>;
    const rawEntries =
      typeof obj.version === "number" && typeof obj.entries === "object" && obj.entries !== null
        ? (obj.entries as Record<string, unknown>)
        : obj;
    const out: Record<string, GeneratorCacheEntry> = {};
    for (const [id, value] of Object.entries(rawEntries)) {
      if (id === "__proto__" || id === "constructor" || id === "prototype") continue;
      if (typeof value !== "object" || value === null) continue;
      const e = value as Record<string, unknown>;
      if (typeof e.blueprintPath !== "string" || typeof e.cachedAt !== "string") continue;
      out[id] = {
        id,
        cachedAt: e.cachedAt,
        toolVersion: typeof e.toolVersion === "string" ? e.toolVersion : null,
        command: typeof e.command === "string" ? e.command : "",
        fileCount: typeof e.fileCount === "number" ? e.fileCount : 0,
        bytes: typeof e.bytes === "number" ? e.bytes : 0,
        sha256: typeof e.sha256 === "string" ? e.sha256 : "",
        blueprintPath: e.blueprintPath,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCacheIndex(entries: Record<string, GeneratorCacheEntry>): void {
  const doc: CacheIndexDocument = {
    version: CACHE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    entries,
  };
  writeFileAtomic(cacheIndexPath(), `${JSON.stringify(doc, null, 2)}\n`);
}

/** Evaluate cache entry health, checksum integrity, version drift, and age. */
export function evaluateCacheHealth(
  entry: GeneratorCacheEntry | undefined,
  currentToolVersion: string | null,
  options: { now?: Date; ttlMs?: number; verifyChecksum?: boolean } = {},
): { health: CacheHealth; staleReason: CacheStaleReason | null; ageDays: number | null } {
  if (!entry) return { health: "uncached", staleReason: null, ageDays: null };

  const nowMs = (options.now ?? new Date()).getTime();
  const cachedMs = Date.parse(entry.cachedAt);
  const ageMs = Number.isFinite(cachedMs) ? Math.max(0, nowMs - cachedMs) : null;
  const ageDays = ageMs !== null ? Math.floor(ageMs / (24 * 60 * 60 * 1000)) : null;

  if (!existsSync(entry.blueprintPath)) {
    return { health: "corrupted", staleReason: "missing-file", ageDays };
  }
  if (options.verifyChecksum !== false && entry.sha256) {
    try {
      const actual = computeSha256(readFileSync(entry.blueprintPath, "utf8"));
      if (actual !== entry.sha256) {
        return { health: "corrupted", staleReason: "corrupted", ageDays };
      }
    } catch {
      return { health: "corrupted", staleReason: "corrupted", ageDays };
    }
  }
  if (currentToolVersion && entry.toolVersion && currentToolVersion !== entry.toolVersion) {
    return { health: "outdated", staleReason: "tool-updated", ageDays };
  }
  const ttlMs = resolveCacheTtlMs(options.ttlMs);
  if (ageMs === null || ageMs > ttlMs) {
    return { health: "outdated", staleReason: "expired", ageDays };
  }
  return { health: "fresh", staleReason: null, ageDays };
}

/** Find an official generator spec by id. */
export function findOfficialGenerator(id: string): OfficialGeneratorSpec | undefined {
  const needle = id.trim().toLowerCase();
  return OFFICIAL_GENERATORS.find((spec) => spec.id === needle);
}

/** List all official generators alongside toolchain readiness, integrity, and freshness metadata. */
export function listOfficialGenerators(options: { includeVersion?: boolean; ttlMs?: number; now?: Date } = {}): GeneratorStatus[] {
  const index = readCacheIndex();
  const ttlMs = resolveCacheTtlMs(options.ttlMs);
  return OFFICIAL_GENERATORS.map((spec) => {
    const toolSpec = findToolchainSpec(spec.toolchainId);
    const entry = index[spec.id];
    const shouldProbeVersion = options.includeVersion !== false;
    const detected = toolSpec ? detectToolchain(toolSpec, { includeVersion: shouldProbeVersion }) : null;
    const health = evaluateCacheHealth(entry, detected?.version ?? null, {
      now: options.now,
      ttlMs,
      verifyChecksum: true,
    });
    return {
      id: spec.id,
      name: spec.name,
      language: spec.language,
      ...(spec.runtime ? { runtime: spec.runtime } : {}),
      category: spec.category,
      description: spec.description,
      toolchainId: spec.toolchainId,
      commandPreview: spec.commandPreview,
      after: spec.after,
      tags: spec.tags,
      toolInstalled: Boolean(detected?.installed),
      toolVersion: detected?.version ?? null,
      cached: entry ?? null,
      health: health.health,
      staleReason: health.staleReason,
      ageDays: health.ageDays,
    };
  });
}

/** Compute aggregate health and disk-usage statistics for the generator cache. */
export function getGeneratorCacheStats(
  options: { ttlMs?: number; now?: Date; statuses?: GeneratorStatus[]; includeVersion?: boolean } = {},
): GeneratorCacheStats {
  const ttlMs = resolveCacheTtlMs(options.ttlMs);
  const index = readCacheIndex();
  const statuses =
    options.statuses ??
    OFFICIAL_GENERATORS.map((spec) => {
      const entry = index[spec.id];
      const toolSpec = findToolchainSpec(spec.toolchainId);
      // Only probe tool versions for cached entries (or when explicitly asked) so stats stay fast AND accurate.
      const shouldProbe = options.includeVersion === true || (options.includeVersion !== false && Boolean(entry));
      const detected = toolSpec ? detectToolchain(toolSpec, { includeVersion: shouldProbe }) : null;
      const health = evaluateCacheHealth(entry, detected?.version ?? null, {
        now: options.now,
        ttlMs,
        verifyChecksum: true,
      });
      return {
        id: spec.id,
        name: spec.name,
        language: spec.language,
        ...(spec.runtime ? { runtime: spec.runtime } : {}),
        category: spec.category,
        description: spec.description,
        toolchainId: spec.toolchainId,
        commandPreview: spec.commandPreview,
        after: spec.after,
        tags: spec.tags,
        toolInstalled: Boolean(detected?.installed),
        toolVersion: detected?.version ?? null,
        cached: entry ?? null,
        health: health.health,
        staleReason: health.staleReason,
        ageDays: health.ageDays,
      };
    });
  const cached = statuses.filter((s) => s.cached !== null);
  return {
    schemaVersion: CACHE_SCHEMA_VERSION,
    indexPath: cacheIndexPath(),
    ttlDays: Math.round(ttlMs / (24 * 60 * 60 * 1000)),
    totalCached: cached.length,
    fresh: cached.filter((s) => s.health === "fresh").length,
    outdated: cached.filter((s) => s.health === "outdated").length,
    corrupted: cached.filter((s) => s.health === "corrupted").length,
    totalFiles: cached.reduce((sum, s) => sum + (s.cached?.fileCount ?? 0), 0),
    totalBytes: cached.reduce((sum, s) => sum + (s.cached?.bytes ?? 0), 0),
  };
}

/** Replace occurrences of the temporary sample name (snake, slug, pascal, title) with reusable placeholders. */
export function templatizeText(text: string, sampleName: string): string {
  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Escape literal `{{` so upstream templates (GitHub Actions, etc.) don't break Memar's renderer.
  let out = text.replace(/\{\{/g, "\\{{");
  const replacements: Array<[string, string]> = [
    [snakeCase(sampleName), "{{snake}}"],
    [kebabCase(sampleName), "{{slug}}"],
    [pascalCase(sampleName), "{{pascal}}"],
    [titleCase(sampleName), "{{title}}"],
    [sampleName, "{{slug}}"],
  ];
  for (const [needle, token] of replacements) {
    if (needle.length >= 4) {
      out = out.replace(new RegExp(escapeRegex(needle), "g"), token);
    }
  }
  return out;
}

export function collectSnapshotFiles(rootDir: string, sampleName: string): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [];

  const walk = (currentDir: string) => {
    if (files.length >= MAX_SNAPSHOT_FILES) return;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_SNAPSHOT_FILES) return;
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isSensitiveFile(entry.name)) continue;
      if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      let stats;
      try {
        stats = statSync(fullPath);
      } catch {
        continue;
      }
      if (stats.size > MAX_FILE_BYTES) continue;
      let buffer: Buffer;
      try {
        buffer = readFileSync(fullPath);
      } catch {
        continue;
      }
      if (buffer.includes(0)) continue;
      const relPosix = relative(rootDir, fullPath).split(sep).join("/");
      const templatizedPath = sampleName.length >= 4 ? relPosix.replaceAll(sampleName, "{{snake}}") : relPosix;
      files.push({
        path: templatizedPath,
        content: templatizeText(buffer.toString("utf8"), sampleName),
      });
    }
  };

  walk(rootDir);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function executableForSpec(spec: OfficialGeneratorSpec): string {
  if (spec.id === "vite-react-official") return "npm";
  if (spec.id === "rust-cli-official") return "cargo";
  if (spec.id === "elixir-mix-official") return "mix";
  return spec.toolchainId;
}

export interface SyncGeneratorResult {
  entry: GeneratorCacheEntry;
  fileCount: number;
  yaml: string;
}

const IN_FLIGHT_SYNCS = new Map<string, Promise<SyncGeneratorResult>>();

/**
 * Run an official upstream CLI generator into a temp directory, capture its file structure
 * as a reusable YAML blueprint in `~/.memar/templates`, and record integrity-verified cache metadata.
 * Concurrent syncs for the same generator id are coalesced safely.
 */
export async function syncOfficialGenerator(id: string): Promise<SyncGeneratorResult> {
  const key = id.trim().toLowerCase();
  const existing = IN_FLIGHT_SYNCS.get(key);
  if (existing) return existing;
  const run = runSyncOfficialGenerator(id).finally(() => {
    IN_FLIGHT_SYNCS.delete(key);
  });
  IN_FLIGHT_SYNCS.set(key, run);
  return run;
}

async function runSyncOfficialGenerator(id: string): Promise<SyncGeneratorResult> {
  const spec = findOfficialGenerator(id);
  if (!spec) {
    throw new MemarError("NOT_FOUND", `Unknown official generator "${id}".`, {
      hint: `Available generators: ${OFFICIAL_GENERATORS.map((item) => item.id).join(", ")}.`,
    });
  }

  const toolSpec = findToolchainSpec(spec.toolchainId);
  const detected = toolSpec ? detectToolchain(toolSpec) : null;
  if (!detected?.installed) {
    throw new MemarError("NOT_FOUND", `${toolSpec?.name ?? spec.toolchainId} is not installed on PATH.`, {
      hint: `Run \`memar tools install ${spec.toolchainId}\` first, then sync again.`,
    });
  }

  const binName = executableForSpec(spec);
  const binPath = Bun.which(binName) ?? (detected.binary === binName ? detected.path : null);
  if (!binPath) {
    throw new MemarError("NOT_FOUND", `"${binName}" was not found on PATH.`, {
      hint: `Make sure ${toolSpec?.name ?? binName} is installed and available on PATH.`,
    });
  }

  const tempRoot = mkdtempSync(join(tmpdir(), "memar-sync-"));
  try {
    const args = spec.buildArgs(SAMPLE_PROJECT_NAME);
    const runCwd = spec.id === "bun-init-official" ? join(tempRoot, SAMPLE_PROJECT_NAME) : tempRoot;
    if (runCwd !== tempRoot) mkdirSync(runCwd, { recursive: true });

    const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(binPath);
    const quote = (a: string) => {
      const clean = a.replace(/[\r\n\0]/g, "");
      return /[\s"&|<>^%]/.test(clean) ? `"${clean.replace(/"/g, '\\"')}"` : clean;
    };
    const argv = isWinScript
      ? ["cmd.exe", "/d", "/s", "/c", `"${[binPath, ...args].map(quote).join(" ")}"`]
      : [binPath, ...args];

    const child = Bun.spawn(argv, {
      cwd: runCwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
      windowsVerbatimArguments: isWinScript,
    });
    const timeoutMs = 120_000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform === "win32" && child.pid) {
          Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(child.pid)], { stdout: "ignore", stderr: "ignore", windowsHide: true });
        } else {
          child.kill();
        }
      } catch {
        // already exited
      }
    }, timeoutMs);
    let stdout = "";
    let stderr = "";
    let exitCode = 1;
    try {
      [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (timedOut) {
      throw new MemarError("IO_ERROR", `Official generator "${spec.commandPreview}" timed out after ${timeoutMs / 1000}s.`, {
        hint: "Check your network connection and try syncing again.",
      });
    }
    if (exitCode !== 0) {
      throw new MemarError("IO_ERROR", `Official generator "${spec.commandPreview}" exited with code ${exitCode}.`, {
        hint: (stderr || stdout).trim().slice(0, 300) || "Check your network connection and toolchain version.",
      });
    }

    const subdir = spec.outputSubdir(SAMPLE_PROJECT_NAME);
    const snapshotRoot = subdir === "." ? tempRoot : join(tempRoot, subdir);
    if (!existsSync(snapshotRoot)) {
      throw new MemarError("IO_ERROR", `Expected generated folder was not created: ${subdir}`);
    }

    const files = collectSnapshotFiles(snapshotRoot, SAMPLE_PROJECT_NAME);
    if (files.length === 0) {
      throw new MemarError("IO_ERROR", `No text template files were captured from "${spec.commandPreview}".`);
    }

    const yaml = serializeBlueprintDraft({
      id: spec.id,
      name: spec.name,
      language: spec.language,
      runtime: spec.runtime,
      category: spec.category,
      description: spec.description,
      tags: spec.tags,
      requires: [spec.toolchainId],
      vars: [],
      directories: [],
      files,
      after: spec.after,
    });

    const saved = saveCustomBlueprint(yaml, { overwrite: true, format: "yaml" });
    const persisted = readFileSync(saved.filePath, "utf8");
    const entry: GeneratorCacheEntry = {
      id: spec.id,
      cachedAt: new Date().toISOString(),
      toolVersion: detected.version,
      command: spec.commandPreview,
      fileCount: files.length,
      bytes: Buffer.byteLength(persisted, "utf8"),
      sha256: computeSha256(persisted),
      blueprintPath: saved.filePath,
    };
    const index = readCacheIndex();
    index[spec.id] = entry;
    writeCacheIndex(index);

    return { entry, fileCount: files.length, yaml: persisted };
  } catch (error) {
    if (error instanceof MemarError) throw error;
    throw new MemarError("IO_ERROR", `Failed to sync "${spec.id}": ${errorMessage(error)}`, { cause: error });
  } finally {
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // best-effort temp cleanup
    }
  }
}

/** Sync all installed official generators that are uncached, outdated, or corrupted. */
export async function syncAllReadyGenerators(options: { force?: boolean } = {}): Promise<{
  synced: string[];
  skipped: string[];
  failed: Array<{ id: string; error: string }>;
}> {
  const statuses = listOfficialGenerators({ includeVersion: true });
  const synced: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];

  for (const status of statuses) {
    if (!status.toolInstalled || (!options.force && status.health === "fresh")) {
      skipped.push(status.id);
      continue;
    }
    try {
      await syncOfficialGenerator(status.id);
      synced.push(status.id);
    } catch (error) {
      failed.push({ id: status.id, error: errorMessage(error) });
    }
  }

  return { synced, skipped, failed };
}

/** Remove cache metadata and optionally delete the cached blueprint YAML file. */
export function clearGeneratorCache(id: string, options: { removeFile?: boolean } = {}): { removed: boolean; freedBytes: number } {
  const index = readCacheIndex();
  const entry = index[id];
  if (!entry) return { removed: false, freedBytes: 0 };
  let freedBytes = 0;
  if (options.removeFile && isInsideMemarHome(entry.blueprintPath) && existsSync(entry.blueprintPath)) {
    try {
      freedBytes = statSync(entry.blueprintPath).size;
      rmSync(entry.blueprintPath, { force: true });
    } catch {
      // still clean index entry
    }
  }
  delete index[id];
  writeCacheIndex(index);
  return { removed: true, freedBytes };
}

export interface SnapshotDirectoryOptions {
  /** Override blueprint id (derived from name otherwise). */
  id?: string;
  /** Human-readable blueprint name (defaults to folder name). */
  name?: string;
  /** Language label (auto-guessed when omitted). */
  language?: string;
  /** Category label (default "Starter"). */
  category?: string;
  /** One-line description. */
  description?: string;
  /** Save directly into ~/.memar/templates (default false). */
  save?: boolean;
  /** Allow overwriting an existing custom blueprint with the same id. */
  overwrite?: boolean;
  templatesDirectory?: string;
}

export interface SnapshotDirectoryResult {
  yaml: string;
  id: string;
  name: string;
  language: string;
  fileCount: number;
  savedPath?: string;
}

function guessLanguage(files: Array<{ path: string }>): string {
  const names = files.map((f) => f.path.toLowerCase());
  if (names.some((n) => n === "pubspec.yaml" || n.endsWith(".dart"))) return "Dart";
  if (names.some((n) => n === "cargo.toml" || n.endsWith(".rs"))) return "Rust";
  if (names.some((n) => n === "go.mod" || n.endsWith(".go"))) return "Go";
  if (names.some((n) => n === "pyproject.toml" || n.endsWith(".py"))) return "Python";
  if (names.some((n) => n === "tsconfig.json" || n.endsWith(".ts") || n.endsWith(".tsx"))) return "TypeScript";
  if (names.some((n) => n === "package.json" || n.endsWith(".js") || n.endsWith(".jsx"))) return "JavaScript";
  if (names.some((n) => n === "pom.xml" || n.endsWith(".java"))) return "Java";
  if (names.some((n) => n.endsWith(".csproj") || n.endsWith(".cs"))) return "C#";
  if (names.some((n) => n === "cmakelists.txt" || n.endsWith(".cpp"))) return "C++";
  if (names.some((n) => n.endsWith(".rb") || n === "gemfile")) return "Ruby";
  if (names.some((n) => n === "mix.exs" || n.endsWith(".ex"))) return "Elixir";
  return "Text";
}

/**
 * Turn any existing project folder into a reusable Memar YAML blueprint.
 * Skips build outputs, VCS directories, binaries, and oversized files; templatizes the folder name.
 */
export function snapshotDirectoryToBlueprint(
  sourceDir: string,
  options: SnapshotDirectoryOptions = {},
): SnapshotDirectoryResult {
  const resolved = resolve(sourceDir);
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new MemarError("NOT_FOUND", `Folder not found: ${resolved}`);
  }
  const folderName = basename(resolved);
  const files = collectSnapshotFiles(resolved, folderName);
  if (files.length === 0) {
    throw new MemarError("BAD_REQUEST", `No readable text files were found in ${resolved}.`, {
      hint: "Make sure the folder contains source files outside node_modules, dist, build, or .git.",
    });
  }

  const name = options.name?.trim() || titleCase(folderName) || "Custom Snapshot";
  const id = (options.id?.trim() || kebabCase(folderName) || "custom-snapshot")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "custom-snapshot";
  const language = options.language?.trim() || guessLanguage(files);
  const category = options.category?.trim() || "Starter";
  const description = options.description?.trim() || `Reusable ${language} blueprint captured from ${folderName}.`;

  const yaml = serializeBlueprintDraft({
    id,
    name,
    language,
    category,
    description,
    tags: ["snapshot", language.toLowerCase()],
    vars: [],
    directories: [],
    files,
    after: [],
  });

  if (options.save) {
    const saved = saveCustomBlueprint(yaml, {
      overwrite: options.overwrite,
      format: "yaml",
      templatesDirectory: options.templatesDirectory,
    });
    return { yaml, id: saved.blueprint.id, name, language, fileCount: files.length, savedPath: saved.filePath };
  }

  return { yaml, id, name, language, fileCount: files.length };
}

/** Prune corrupted, missing, or orphaned entries from the cache index (self-healing maintenance). */
export function pruneGeneratorCache(): { pruned: string[]; freedBytes: number } {
  const index = readCacheIndex();
  const pruned: string[] = [];
  let freedBytes = 0;
  for (const [id, entry] of Object.entries(index)) {
    const isUnknown = !findOfficialGenerator(id);
    const check = evaluateCacheHealth(entry, null, { verifyChecksum: true });
    if (isUnknown || check.health === "corrupted") {
      if (isInsideMemarHome(entry.blueprintPath) && existsSync(entry.blueprintPath)) {
        try {
          freedBytes += statSync(entry.blueprintPath).size;
          rmSync(entry.blueprintPath, { force: true });
        } catch {
          // ignore
        }
      }
      delete index[id];
      pruned.push(id);
    }
  }
  if (pruned.length > 0) writeCacheIndex(index);
  return { pruned, freedBytes };
}
