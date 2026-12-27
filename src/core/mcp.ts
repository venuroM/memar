import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { VERSION } from "../version.ts";
import { detectAgents, selectAgent } from "./agents.ts";
import { expandHome, loadConfig } from "./config.ts";
import { DOCS, findDoc } from "./docs.ts";
import { detectEditors, selectEditor } from "./editors.ts";
import { errorMessage, isMemarError } from "./errors.ts";
import { getGeneratorCacheStats, listOfficialGenerators, snapshotDirectoryToBlueprint } from "./live-scaffold.ts";
import { findBlueprint, loadRegistry, validateBlueprintSource } from "./registry.ts";
import { applyPlan, isFilesystemRoot, planScaffold } from "./scaffold.ts";
import { recordProjectCreated } from "./state.ts";
import { summarizeBlueprint } from "./template.ts";
import { checkBlueprintToolchains, detectAllToolchains } from "./toolchain.ts";
import type { VarInput } from "./variables.ts";

/**
 * Dual-era MCP protocol versions supported by Memar:
 * - "2026-07-28": modern stateless era (`server/discover`, per-request `_meta`, `resultType`).
 * - "2025-11-25" .. "2024-11-05": handshake era (`initialize`, `notifications/initialized`).
 */
export const MCP_SUPPORTED_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

const MODERN_VERSION = "2026-07-28";
const LEGACY_DEFAULT_VERSION = "2025-11-25";
const MAX_STDIO_LINE_BYTES = 16 * 1024 * 1024;
const SERVER_INFO = {
  name: "memar",
  title: "Memar",
  version: VERSION,
  description: "Architecture-first project scaffolding engine with built-in blueprints, SHA-256 generator cache v2, and toolchain checks.",
  websiteUrl: "https://github.com/venuroM/memar",
};
const SERVER_INSTRUCTIONS =
  "Memar is an architecture-first project scaffolding engine. Prefer `list_blueprints` and `preview_project` before calling `create_project`. Never assume a target folder is empty; set `into` or `force` only when explicitly intended.";

export interface McpSessionContext {
  /** Set when a legacy handshake client called `initialize` with a pre-2026 version. */
  negotiatedVersion?: string;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

interface McpToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: "list_blueprints",
    title: "List Blueprints",
    description: "List built-in and custom Memar blueprints with optional language, category, or keyword filtering.",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string", description: "Filter by programming language (case-insensitive)." },
        category: { type: "string", description: "Filter by category such as API, CLI, Library, or Starter." },
        query: { type: "string", description: "Keyword matched against id, name, description, and tags." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_blueprint",
    title: "Get Blueprint",
    description: "Inspect a blueprint's variables, files, directories, required toolchains, post-scaffold commands, and raw YAML.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Blueprint id, name, or unique language/category alias." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "preview_project",
    title: "Preview Project",
    description: "Dry-run render a blueprint into memory without touching disk. Returns planned directories, files, and resolved variables.",
    inputSchema: {
      type: "object",
      properties: {
        blueprint: { type: "string", description: "Blueprint id." },
        name: { type: "string", description: "Project name (default: my-app)." },
        overrides: { type: "object", description: "Optional variable overrides." },
        author: { type: "string", description: "Optional author override." },
      },
      required: ["blueprint"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "create_project",
    title: "Create Project",
    description: "Scaffold a project onto disk safely. Refuses non-empty directories unless `into` or `force` is explicitly set.",
    inputSchema: {
      type: "object",
      properties: {
        blueprint: { type: "string", description: "Blueprint id." },
        parentDir: { type: "string", description: "Existing parent folder where the project folder will be created." },
        name: { type: "string", description: "Project folder name." },
        overrides: { type: "object", description: "Optional variable overrides." },
        author: { type: "string", description: "Optional author override." },
        into: { type: "boolean", description: "Allow writing into a non-empty folder, keeping existing files." },
        force: { type: "boolean", description: "Overwrite conflicting files (never deletes unrelated files)." },
      },
      required: ["blueprint", "parentDir", "name"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "validate_blueprint",
    title: "Validate Blueprint",
    description: "Validate a custom YAML or JSON blueprint source via schema check and dry-run render.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "YAML or JSON blueprint content." },
        name: { type: "string", description: "Sample project name used for dry-run rendering." },
      },
      required: ["source"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "snapshot_folder_to_blueprint",
    title: "Snapshot Folder to Blueprint",
    description: "Capture an existing local project directory into a reusable Memar YAML blueprint (ignoring node_modules, .git, dist, build, and binaries).",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Path to the source project folder." },
        id: { type: "string", description: "Optional custom blueprint id." },
        name: { type: "string", description: "Optional display name." },
        language: { type: "string", description: "Optional language label override." },
        save: { type: "boolean", description: "Save directly into ~/.memar/templates (default: false)." },
        overwrite: { type: "boolean", description: "Allow overwriting an existing custom blueprint with the same id." },
      },
      required: ["dir"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "check_toolchains",
    title: "Check Toolchains",
    description: "Detect installed compilers and runtimes, or verify the requirements for a specific blueprint.",
    inputSchema: {
      type: "object",
      properties: {
        blueprint: { type: "string", description: "Optional blueprint id to check requirements for." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "detect_environment",
    title: "Detect Environment",
    description: "Detect installed CLI coding agents and code editors on the system.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_cache_status",
    title: "Get Generator Cache Status",
    description: "Inspect Memar's SHA-256 verified official generator cache (v2): aggregate disk stats, TTL, and per-generator freshness/integrity health.",
    inputSchema: {
      type: "object",
      properties: {
        includeVersion: { type: "boolean", description: "Probe installed toolchain versions to detect version drift (default: true)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "list_docs",
    title: "List Documentation",
    description: "List built-in Memar documentation pages from `docs/`.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "read_doc",
    title: "Read Documentation",
    description: "Read a built-in Markdown documentation page by slug (e.g. getting-started, blueprints, mcp, cli, tools-and-cache).",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Documentation page slug." },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

const MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: "memar://blueprints/{id}",
    name: "Blueprint YAML Source",
    description: "Raw YAML/JSON blueprint definition by id.",
    mimeType: "application/yaml",
  },
  {
    uriTemplate: "memar://docs/{slug}",
    name: "Memar Documentation Guide",
    description: "Built-in Markdown documentation guide by topic slug.",
    mimeType: "text/markdown",
  },
];

const MCP_PROMPTS = [
  {
    name: "scaffold-project",
    description: "Guide an AI agent to choose a blueprint, check toolchains, preview, and scaffold a clean project.",
    arguments: [
      { name: "goal", description: "What project you want to build.", required: true },
      { name: "parentDir", description: "Parent folder where the project should be created.", required: false },
    ],
  },
  {
    name: "create-blueprint",
    description: "Guide an AI agent to author and validate a reusable Memar blueprint YAML.",
    arguments: [
      { name: "stack", description: "Target language, framework, and architecture.", required: true },
    ],
  },
];

function withModernMeta(payload: Record<string, unknown>, isModern: boolean): Record<string, unknown> {
  return isModern ? { resultType: "complete", ...payload } : payload;
}

function toolResult(data: unknown, isError = false, isModern = true): Record<string, unknown> {
  return withModernMeta(
    {
      content: [
        {
          type: "text",
          text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
        },
      ],
      ...(typeof data === "object" && data !== null && !Array.isArray(data)
        ? { structuredContent: data }
        : {}),
      ...(isError ? { isError: true } : {}),
    },
    isModern,
  );
}

function executeTool(name: string, args: Record<string, unknown>, isModern = true): Record<string, unknown> {
  const ok = (data: unknown) => toolResult(data, false, isModern);
  const err = (data: unknown) => toolResult(data, true, isModern);
  try {
    switch (name) {
      case "list_blueprints": {
        const registry = loadRegistry();
        const lang = typeof args.language === "string" ? args.language.trim().toLowerCase() : "";
        const cat = typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
        const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const blueprints = registry.blueprints
          .map(summarizeBlueprint)
          .filter((bp) => (!lang || bp.language.toLowerCase() === lang))
          .filter((bp) => (!cat || bp.category.toLowerCase() === cat))
          .filter((bp) =>
            !q
              ? true
              : [bp.id, bp.name, bp.language, bp.runtime ?? "", bp.category, bp.description, ...bp.tags]
                  .join(" ")
                  .toLowerCase()
                  .includes(q),
          );
        return ok({ count: blueprints.length, blueprints, issues: registry.issues });
      }
      case "get_blueprint": {
        const id = String(args.id ?? "");
        const bp = findBlueprint(id);
        return ok({
          ...summarizeBlueprint(bp),
          directories: bp.directories,
          filePaths: bp.files.map((f) => f.path),
          afterSteps: bp.afterSteps ?? bp.after.map((run) => ({ run })),
          raw: bp.raw,
        });
      }
      case "preview_project": {
        const bp = findBlueprint(String(args.blueprint ?? ""));
        const name = typeof args.name === "string" && args.name.trim() ? args.name.trim() : "my-app";
        const overrides = (args.overrides && typeof args.overrides === "object" && !Array.isArray(args.overrides)
          ? args.overrides
          : {}) as Record<string, VarInput>;
        const author = typeof args.author === "string" && args.author.trim() ? args.author.trim() : loadConfig().author;
        const plan = planScaffold({ blueprint: bp, targetDir: resolve(".", name), name, author, overrides });
        return ok({
          blueprint: bp.id,
          name: plan.name,
          vars: plan.vars,
          directories: plan.directories.map((d) => d.path),
          files: plan.files.map((f) => ({ path: f.path, bytes: f.bytes, kind: f.kind, ...(f.summary ? { summary: f.summary } : {}) })),
          totalBytes: plan.totalBytes,
          after: plan.after,
        });
      }
      case "create_project": {
        const bp = findBlueprint(String(args.blueprint ?? ""));
        const parentRaw = String(args.parentDir ?? "").trim();
        const name = String(args.name ?? "").trim();
        if (!parentRaw || !name) {
          return err({ error: "Both `parentDir` and `name` are required." });
        }
        const parentDir = resolve(expandHome(parentRaw));
        if (!existsSync(parentDir) || !statSync(parentDir).isDirectory()) {
          return err({ error: `Parent folder not found: ${parentDir}` });
        }
        const targetDir = join(parentDir, name);
        if (isFilesystemRoot(targetDir)) {
          return err({ error: "Refusing to scaffold directly into a filesystem root." });
        }
        const overrides = (args.overrides && typeof args.overrides === "object" && !Array.isArray(args.overrides)
          ? args.overrides
          : {}) as Record<string, VarInput>;
        const author = typeof args.author === "string" && args.author.trim() ? args.author.trim() : loadConfig().author;
        const plan = planScaffold({ blueprint: bp, targetDir, name, author, overrides });
        const result = applyPlan(plan, { into: args.into === true, force: args.force === true });
        try {
          recordProjectCreated({ blueprintId: bp.id, name: plan.name, targetDir: plan.targetDir });
        } catch {
          // Non-fatal: the project was already created on disk.
        }
        return ok({
          targetDir: plan.targetDir,
          created: result.created,
          skipped: result.skipped,
          directories: result.directories,
          bytes: result.bytes,
          durationMs: result.durationMs,
          after: plan.after,
        });
      }
      case "validate_blueprint": {
        const source = String(args.source ?? "");
        const name = typeof args.name === "string" && args.name.trim() ? args.name.trim() : "sample-project";
        const validated = validateBlueprintSource(source, { name, filePath: null });
        return ok({
          valid: true,
          summary: validated.summary,
          renderedFiles: validated.plan.files.map((f) => f.path),
          renderedDirectories: validated.plan.directories.map((d) => d.path),
          totalBytes: validated.plan.totalBytes,
        });
      }
      case "snapshot_folder_to_blueprint": {
        const dir = resolve(expandHome(String(args.dir ?? "")));
        const res = snapshotDirectoryToBlueprint(dir, {
          id: typeof args.id === "string" ? args.id : undefined,
          name: typeof args.name === "string" ? args.name : undefined,
          language: typeof args.language === "string" ? args.language : undefined,
          save: args.save === true,
          overwrite: args.overwrite === true,
        });
        return ok(res);
      }
      case "check_toolchains": {
        const bpId = typeof args.blueprint === "string" ? args.blueprint.trim() : "";
        if (bpId) {
          const bp = findBlueprint(bpId);
          const toolchains = checkBlueprintToolchains({
            language: bp.language,
            runtime: bp.runtime,
            requires: bp.requires,
            after: bp.after,
          });
          return ok({ blueprint: bp.id, toolchains, missing: toolchains.filter((t) => !t.installed) });
        }
        const toolchains = detectAllToolchains();
        return ok({ toolchains, installedCount: toolchains.filter((t) => t.installed).length, total: toolchains.length });
      }
      case "detect_environment": {
        const config = loadConfig();
        const agents = detectAgents();
        const editors = detectEditors();
        return ok({
          agents: {
            configured: config.agent,
            selected: selectAgent(config.agent, agents)?.id ?? null,
            detected: agents,
            verified: agents,
          },
          editors: {
            configured: config.editor,
            selected: selectEditor(config.editor, editors)?.id ?? null,
            detected: editors,
          },
        });
      }
      case "get_cache_status": {
        const includeVersion = args.includeVersion !== false;
        const generators = listOfficialGenerators({ includeVersion });
        const stats = getGeneratorCacheStats({ statuses: generators });
        return ok({ stats, generators });
      }
      case "list_docs": {
        return ok({ docs: DOCS.map((d) => ({ slug: d.slug, title: d.title, summary: d.summary, uri: `memar://docs/${d.slug}` })) });
      }
      case "read_doc": {
        const doc = findDoc(String(args.slug ?? ""));
        if (!doc) return err({ error: `Unknown doc slug "${String(args.slug ?? "")}". Available: ${DOCS.map((d) => d.slug).join(", ")}` });
        return ok(doc.content);
      }
      default:
        return err({ error: `Unknown tool "${name}".` });
    }
  } catch (error) {
    const payload = isMemarError(error)
      ? { code: error.code, error: error.message, ...(error.hint ? { hint: error.hint } : {}) }
      : { error: errorMessage(error) };
    return err(payload);
  }
}

function negotiateLegacyVersion(requested: string | undefined): string {
  if (!requested) return LEGACY_DEFAULT_VERSION;
  if ((MCP_SUPPORTED_VERSIONS as readonly string[]).includes(requested)) return requested;
  // Choose the highest version older than or equal to requested when possible, else latest legacy.
  const older = MCP_SUPPORTED_VERSIONS.find((v) => v <= requested && v !== MODERN_VERSION);
  return older ?? LEGACY_DEFAULT_VERSION;
}

function checkModernMetaVersion(params: Record<string, unknown> | undefined): string | null {
  const meta = params?._meta;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  const requested = (meta as Record<string, unknown>)["io.modelcontextprotocol/protocolVersion"];
  if (typeof requested !== "string" || requested.trim() === "") return null;
  return (MCP_SUPPORTED_VERSIONS as readonly string[]).includes(requested) ? null : requested;
}

function capabilitiesObject(): Record<string, unknown> {
  return {
    tools: { listChanged: false },
    resources: { subscribe: false, listChanged: false },
    prompts: { listChanged: false },
    completions: {},
    logging: {},
  };
}

function handleCompletion(params: Record<string, unknown>): { values: string[]; total: number; hasMore: boolean } {
  const ref = (params.ref && typeof params.ref === "object" ? params.ref : {}) as Record<string, unknown>;
  const arg = (params.argument && typeof params.argument === "object" ? params.argument : {}) as Record<string, unknown>;
  const argName = typeof arg.name === "string" ? arg.name : "";
  const prefix = typeof arg.value === "string" ? arg.value.trim().toLowerCase() : "";

  let candidates: string[] = [];
  if (ref.type === "ref/resource") {
    const uri = typeof ref.uri === "string" ? ref.uri : "";
    if (uri.startsWith("memar://blueprints/") || argName === "id") {
      candidates = loadRegistry().blueprints.map((b) => b.id);
    } else if (uri.startsWith("memar://docs/") || argName === "slug") {
      candidates = DOCS.map((d) => d.slug);
    }
  } else if (ref.type === "ref/prompt") {
    if (argName === "stack") {
      candidates = ["TypeScript Bun API", "Python FastAPI", "Go HTTP Service", "Rust CLI", "React + Vite"];
    } else if (argName === "goal") {
      candidates = loadRegistry().blueprints.map((b) => `${b.name} (${b.id})`);
    }
  }

  const matched = candidates.filter((item) => item.toLowerCase().includes(prefix));
  const limit = 25;
  return {
    values: matched.slice(0, limit),
    total: matched.length,
    hasMore: matched.length > limit,
  };
}

/**
 * Handle a single JSON-RPC 2.0 MCP message (stateless `2026-07-28` or handshake `2025-11-25` and earlier).
 * Returns `null` for notifications that must not receive a reply.
 */
export function handleMcpMessage(msg: JsonRpcRequest, session?: McpSessionContext): JsonRpcResponse | null {
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? (msg.id ?? null) : null;

  if (msg.jsonrpc !== undefined && msg.jsonrpc !== "2.0") {
    return hasId ? { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request: jsonrpc must be \"2.0\"" } } : null;
  }
  if (typeof msg.method !== "string" || msg.method.trim() === "") {
    return hasId ? { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request: missing method" } } : null;
  }

  const method = msg.method;
  const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? msg.params : {};

  // Notifications carry no `id` and never receive a response.
  if (!hasId) return null;

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "logging/setLevel") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  // Modern stateless discovery (MCP 2026-07-28+).
  if (method === "server/discover") {
    const unsupported = checkModernMetaVersion(params);
    if (unsupported) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32022,
          message: "Unsupported protocol version",
          data: { supported: [...MCP_SUPPORTED_VERSIONS], requested: unsupported },
        },
      };
    }
    if (session) session.negotiatedVersion = MODERN_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resultType: "complete",
        supportedVersions: [...MCP_SUPPORTED_VERSIONS],
        capabilities: capabilitiesObject(),
        _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO },
        instructions: SERVER_INSTRUCTIONS,
        ttlMs: 3_600_000,
        cacheScope: "public",
      },
    };
  }

  // Legacy handshake negotiation (MCP 2025-11-25 and earlier).
  if (method === "initialize") {
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
    const negotiated = negotiateLegacyVersion(requested);
    if (session) session.negotiatedVersion = negotiated;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiated,
        capabilities: capabilitiesObject(),
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      },
    };
  }

  // Reject unknown protocol version supplied in per-request `_meta` (2026-07-28+).
  const unsupported = checkModernMetaVersion(params);
  if (unsupported) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32022,
        message: "Unsupported protocol version",
        data: { supported: [...MCP_SUPPORTED_VERSIONS], requested: unsupported },
      },
    };
  }

  const isModern = !session?.negotiatedVersion || session.negotiatedVersion >= MODERN_VERSION;

  switch (method) {
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: withModernMeta({ tools: MCP_TOOLS }, isModern),
      };

    case "tools/call": {
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: executeTool(toolName, toolArgs, isModern),
      };
    }

    case "resources/list": {
      const registry = loadRegistry();
      const resources = [
        {
          uri: "memar://cache/stats",
          name: "Generator Cache Stats",
          description: "Live SHA-256 generator cache v2 health, TTL, and disk usage statistics.",
          mimeType: "application/json",
        },
        ...DOCS.map((doc) => ({
          uri: `memar://docs/${doc.slug}`,
          name: doc.title,
          description: doc.summary,
          mimeType: "text/markdown",
        })),
        ...registry.blueprints.map((bp) => ({
          uri: `memar://blueprints/${bp.id}`,
          name: bp.name,
          description: bp.description,
          mimeType: "application/yaml",
        })),
      ];
      return { jsonrpc: "2.0", id, result: withModernMeta({ resources }, isModern) };
    }

    case "resources/templates/list":
      return { jsonrpc: "2.0", id, result: withModernMeta({ resourceTemplates: MCP_RESOURCE_TEMPLATES }, isModern) };

    case "resources/read": {
      const uri = typeof params.uri === "string" ? params.uri : "";
      if (uri === "memar://cache/stats") {
        const stats = getGeneratorCacheStats();
        return {
          jsonrpc: "2.0",
          id,
          result: withModernMeta(
            { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(stats, null, 2) }] },
            isModern,
          ),
        };
      }
      if (uri.startsWith("memar://docs/")) {
        const doc = findDoc(uri.slice("memar://docs/".length));
        if (!doc) return { jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } };
        return {
          jsonrpc: "2.0",
          id,
          result: withModernMeta({ contents: [{ uri, mimeType: "text/markdown", text: doc.content }] }, isModern),
        };
      }
      if (uri.startsWith("memar://blueprints/")) {
        try {
          const bp = findBlueprint(uri.slice("memar://blueprints/".length));
          return {
            jsonrpc: "2.0",
            id,
            result: withModernMeta({ contents: [{ uri, mimeType: "application/yaml", text: bp.raw }] }, isModern),
          };
        } catch {
          return { jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } };
        }
      }
      return { jsonrpc: "2.0", id, error: { code: -32002, message: `Unknown resource URI: ${uri}` } };
    }

    case "prompts/list":
      return { jsonrpc: "2.0", id, result: withModernMeta({ prompts: MCP_PROMPTS }, isModern) };

    case "prompts/get": {
      const promptName = typeof params.name === "string" ? params.name : "";
      const promptArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (promptName === "scaffold-project") {
        const goal = String(promptArgs.goal ?? "a new project");
        const parent = promptArgs.parentDir ? ` in "${String(promptArgs.parentDir)}"` : "";
        return {
          jsonrpc: "2.0",
          id,
          result: withModernMeta(
            {
              description: "Scaffold a project using Memar.",
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Use Memar MCP tools to scaffold ${goal}${parent}. First call \`list_blueprints\`, check required tools with \`check_toolchains\`, preview with \`preview_project\`, and then call \`create_project\` only after confirming the target path is safe.`,
                  },
                },
              ],
            },
            isModern,
          ),
        };
      }
      if (promptName === "create-blueprint") {
        const stack = String(promptArgs.stack ?? "a custom stack");
        return {
          jsonrpc: "2.0",
          id,
          result: withModernMeta(
            {
              description: "Author and validate a reusable Memar blueprint.",
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Read \`memar://docs/blueprints\`, then design a clean Memar YAML blueprint for ${stack}. Validate it with \`validate_blueprint\` before presenting it.`,
                  },
                },
              ],
            },
            isModern,
          ),
        };
      }
      return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${promptName}` } };
    }

    case "completion/complete":
      return {
        jsonrpc: "2.0",
        id,
        result: withModernMeta({ completion: handleCompletion(params) }, isModern),
      };

    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

/** Run the Memar MCP server over newline-delimited JSON-RPC 2.0 on stdio. */
export async function runMcpStdioServer(): Promise<number> {
  const decoder = new TextDecoder();
  const session: McpSessionContext = {};
  let buffer = "";

  const writeResponse = (response: JsonRpcResponse) => {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  };

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (Buffer.byteLength(trimmed, "utf8") > MAX_STDIO_LINE_BYTES) {
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request exceeds maximum frame size (16 MB)" } });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
        return;
      }
      const replies: JsonRpcResponse[] = [];
      for (const item of parsed) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const reply = handleMcpMessage(item as JsonRpcRequest, session);
          if (reply) replies.push(reply);
        } else {
          replies.push({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
        }
      }
      if (replies.length > 0) {
        process.stdout.write(`${JSON.stringify(replies)}\n`);
      }
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
      return;
    }
    const reply = handleMcpMessage(parsed as JsonRpcRequest, session);
    if (reply) writeResponse(reply);
  };

  for await (const chunk of process.stdin) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > MAX_STDIO_LINE_BYTES) {
      buffer = "";
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request exceeds maximum frame size (16 MB)" } });
      continue;
    }
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      processLine(line);
      newlineIndex = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) processLine(buffer);
  return 0;
}
