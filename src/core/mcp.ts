import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { VERSION } from "../version.ts";
import { detectAgents, selectAgent } from "./agents.ts";
import { expandHome, loadConfig } from "./config.ts";
import { DOCS, findDoc } from "./docs.ts";
import { detectEditors, selectEditor } from "./editors.ts";
import { errorMessage, isMemarError } from "./errors.ts";
import { snapshotDirectoryToBlueprint } from "./live-scaffold.ts";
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
const SERVER_INFO = { name: "memar", version: VERSION };
const SERVER_INSTRUCTIONS =
  "Memar is an architecture-first project scaffolding engine. Prefer `list_blueprints` and `preview_project` before calling `create_project`. Never assume a target folder is empty; set `into` or `force` only when explicitly intended.";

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
    description: "Report verified CLI coding agents (filtering out broken stubs/shims) and detected code editors on the system.",
    inputSchema: {
      type: "object",
      properties: {},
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

function toolResult(data: unknown, isError = false): Record<string, unknown> {
  return {
    resultType: "complete",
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
  };
}

function executeTool(name: string, args: Record<string, unknown>): Record<string, unknown> {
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
        return toolResult({ count: blueprints.length, blueprints, issues: registry.issues });
      }
      case "get_blueprint": {
        const id = String(args.id ?? "");
        const bp = findBlueprint(id);
        return toolResult({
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
        return toolResult({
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
          return toolResult({ error: "Both `parentDir` and `name` are required." }, true);
        }
        const parentDir = resolve(expandHome(parentRaw));
        if (!existsSync(parentDir) || !statSync(parentDir).isDirectory()) {
          return toolResult({ error: `Parent folder not found: ${parentDir}` }, true);
        }
        const targetDir = join(parentDir, name);
        if (isFilesystemRoot(targetDir)) {
          return toolResult({ error: "Refusing to scaffold directly into a filesystem root." }, true);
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
        return toolResult({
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
        return toolResult({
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
        return toolResult(res);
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
          return toolResult({ blueprint: bp.id, toolchains, missing: toolchains.filter((t) => !t.installed) });
        }
        const toolchains = detectAllToolchains();
        return toolResult({ toolchains, installedCount: toolchains.filter((t) => t.installed).length, total: toolchains.length });
      }
      case "detect_environment": {
        const config = loadConfig();
        const agents = detectAgents();
        const editors = detectEditors();
        return toolResult({
          agents: {
            configured: config.agent,
            selected: selectAgent(config.agent, agents)?.id ?? null,
            verified: agents,
          },
          editors: {
            configured: config.editor,
            selected: selectEditor(config.editor, editors)?.id ?? null,
            detected: editors,
          },
        });
      }
      case "list_docs": {
        return toolResult({ docs: DOCS.map((d) => ({ slug: d.slug, title: d.title, summary: d.summary, uri: `memar://docs/${d.slug}` })) });
      }
      case "read_doc": {
        const doc = findDoc(String(args.slug ?? ""));
        if (!doc) return toolResult({ error: `Unknown doc slug "${String(args.slug ?? "")}". Available: ${DOCS.map((d) => d.slug).join(", ")}` }, true);
        return toolResult(doc.content);
      }
      default:
        return toolResult({ error: `Unknown tool "${name}".` }, true);
    }
  } catch (error) {
    const payload = isMemarError(error)
      ? { code: error.code, error: error.message, ...(error.hint ? { hint: error.hint } : {}) }
      : { error: errorMessage(error) };
    return toolResult(payload, true);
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
    resources: { listChanged: false },
    prompts: { listChanged: false },
  };
}

/**
 * Handle a single JSON-RPC 2.0 MCP message (stateless `2026-07-28` or handshake `2025-11-25` and earlier).
 * Returns `null` for notifications that must not receive a reply.
 */
export function handleMcpMessage(msg: JsonRpcRequest): JsonRpcResponse | null {
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? (msg.id ?? null) : null;
  const method = msg.method ?? "";
  const params = msg.params ?? {};

  // Notifications carry no `id` and never receive a response.
  if (!hasId) return null;

  if (method === "ping") {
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
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: negotiateLegacyVersion(requested),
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

  switch (method) {
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { resultType: "complete", tools: MCP_TOOLS },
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
        result: executeTool(toolName, toolArgs),
      };
    }

    case "resources/list": {
      const registry = loadRegistry();
      const resources = [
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
      return { jsonrpc: "2.0", id, result: { resultType: "complete", resources } };
    }

    case "resources/read": {
      const uri = typeof params.uri === "string" ? params.uri : "";
      if (uri.startsWith("memar://docs/")) {
        const doc = findDoc(uri.slice("memar://docs/".length));
        if (!doc) return { jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } };
        return {
          jsonrpc: "2.0",
          id,
          result: {
            resultType: "complete",
            contents: [{ uri, mimeType: "text/markdown", text: doc.content }],
          },
        };
      }
      if (uri.startsWith("memar://blueprints/")) {
        try {
          const bp = findBlueprint(uri.slice("memar://blueprints/".length));
          return {
            jsonrpc: "2.0",
            id,
            result: {
              resultType: "complete",
              contents: [{ uri, mimeType: "application/yaml", text: bp.raw }],
            },
          };
        } catch {
          return { jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } };
        }
      }
      return { jsonrpc: "2.0", id, error: { code: -32002, message: `Unknown resource URI: ${uri}` } };
    }

    case "prompts/list":
      return { jsonrpc: "2.0", id, result: { resultType: "complete", prompts: MCP_PROMPTS } };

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
          result: {
            resultType: "complete",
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
        };
      }
      if (promptName === "create-blueprint") {
        const stack = String(promptArgs.stack ?? "a custom stack");
        return {
          jsonrpc: "2.0",
          id,
          result: {
            resultType: "complete",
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
        };
      }
      return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${promptName}` } };
    }

    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

/** Run the Memar MCP server over newline-delimited JSON-RPC 2.0 on stdio. */
export async function runMcpStdioServer(): Promise<number> {
  const decoder = new TextDecoder();
  let buffer = "";

  const writeResponse = (response: JsonRpcResponse) => {
    process.stdout.write(`${JSON.stringify(response)}\n`);
  };

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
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
          const reply = handleMcpMessage(item as JsonRpcRequest);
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
    const reply = handleMcpMessage(parsed as JsonRpcRequest);
    if (reply) writeResponse(reply);
  };

  for await (const chunk of process.stdin) {
    buffer += decoder.decode(chunk, { stream: true });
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
