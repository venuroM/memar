import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCS, findDoc, renderMarkdownForTerminal } from "../src/core/docs.ts";
import { handleMcpMessage, MCP_SUPPORTED_VERSIONS, MCP_TOOLS } from "../src/core/mcp.ts";

let tempHome = "";
const prevHome = process.env.MEMAR_HOME;

beforeEach(() => {
  tempHome = mkdtempSync(join(tmpdir(), "memar-mcp-test-"));
  process.env.MEMAR_HOME = tempHome;
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.MEMAR_HOME;
  else process.env.MEMAR_HOME = prevHome;
  if (tempHome) rmSync(tempHome, { recursive: true, force: true });
});

describe("MCP server", () => {
  test("supports modern stateless 2026-07-28 server/discover and rejects unknown _meta version", () => {
    const ok = handleMcpMessage({
      jsonrpc: "2.0",
      id: "d-1",
      method: "server/discover",
      params: {
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      },
    });
    expect(ok?.result?.resultType).toBe("complete");
    expect(ok?.result?.supportedVersions).toEqual([...MCP_SUPPORTED_VERSIONS]);
    expect((ok?.result?.capabilities as Record<string, unknown>)?.tools).toBeDefined();

    const bad = handleMcpMessage({
      jsonrpc: "2.0",
      id: "d-2",
      method: "server/discover",
      params: {
        _meta: { "io.modelcontextprotocol/protocolVersion": "1999-01-01" },
      },
    });
    expect(bad?.error?.code).toBe(-32022);
    expect((bad?.error?.data as { requested: string }).requested).toBe("1999-01-01");
  });

  test("uses each request's protocol version and keeps local resources private", () => {
    const session = { negotiatedVersion: "2025-11-25" };
    const request = (method: string, version = "2026-07-28", uri = "memar://docs/mcp") =>
      handleMcpMessage({
        id: 1, jsonrpc: "2.0", method,
        params: { uri, _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientCapabilities": {},
        } },
      }, session);
    for (const method of ["tools/list", "resources/list", "resources/templates/list", "prompts/list", "resources/read"]) {
      expect(request(method)?.result).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private" });
    }
    expect(request("ping")?.result?.resultType).toBe("complete");
    expect(request("ping", "unknown")?.error?.code).toBe(-32022);
    expect(request("resources/read", "2026-07-28", "memar://missing")?.error?.code).toBe(-32602);
    expect(request("resources/read", "2025-11-25", "memar://missing")?.error?.code).toBe(-32002);
    expect(session.negotiatedVersion).toBe("2025-11-25");
  });

  test("supports legacy initialize handshake and ignores notifications", () => {
    const init = handleMcpMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    });
    expect(init?.result?.protocolVersion).toBe("2025-11-25");
    expect((init?.result?.serverInfo as { name: string }).name).toBe("memar");

    const note = handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note).toBeNull();
  });

  test("previews and creates a project over stdio without generated metadata", async () => {
    const args = { blueprint: "web-static", name: "site", includeMeta: false };
    const messages = [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/call", params: { name: "preview_project", arguments: args } },
      { id: 3, method: "tools/call", params: { name: "create_project", arguments: { ...args, parentDir: tempHome } } },
    ];
    const input = messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n";
    const proc = Bun.spawn([process.execPath, "run", "src/cli.ts", "mcp"], {
      stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe", env: { ...process.env, MEMAR_HOME: tempHome },
    });
    const [out, stderr, status] = await Promise.all([
      new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
    ]);
    expect(status).toBe(0);
    expect(stderr).toBe("");
    const replies = out.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3]);
    const files = replies[1].result.structuredContent.files.map((file: { path: string }) => file.path);
    expect(files).toContain("index.html");
    expect(replies[2].result.structuredContent.created).toEqual(files);
    expect(existsSync(join(tempHome, "site", "index.html"))).toBe(true);
    for (const path of ["AGENTS.md", ".memar/manifest.json"]) {
      expect(files).not.toContain(path);
      expect(existsSync(join(tempHome, "site", path))).toBe(false);
    }
  }, 15000);

  test("executes stateless tools without prior initialize", () => {
    const toolsList = handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect((toolsList?.result?.tools as unknown[]).length).toBe(MCP_TOOLS.length);

    const listed = handleMcpMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_blueprints", arguments: { language: "Rust" } },
    });
    const listData = listed?.result?.structuredContent as { count: number; blueprints: Array<{ id: string }> };
    expect(listData.count).toBe(2);
    expect(listData.blueprints.map((b) => b.id)).toContain("rust-cli");

    const preview = handleMcpMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "preview_project", arguments: { blueprint: "go-cli", name: "demo-cli" } },
    });
    expect((preview?.result?.structuredContent as { files: unknown[] }).files.length).toBeGreaterThanOrEqual(5);

    const outParent = mkdtempSync(join(tmpdir(), "memar-mcp-proj-"));
    try {
      const created = handleMcpMessage({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "create_project", arguments: { blueprint: "go-cli", parentDir: outParent, name: "demo-cli" } },
      });
      const targetDir = (created?.result?.structuredContent as { targetDir: string }).targetDir;
      expect(existsSync(join(targetDir, "AGENTS.md"))).toBe(true);
    } finally {
      rmSync(outParent, { recursive: true, force: true });
    }
  });

  test("exposes docs and blueprints as MCP resources and prompts", () => {
    const resources = handleMcpMessage({ jsonrpc: "2.0", id: 6, method: "resources/list" });
    const list = resources?.result?.resources as Array<{ uri: string }>;
    expect(list.some((r) => r.uri === "memar://docs/mcp")).toBe(true);
    expect(list.some((r) => r.uri === "memar://blueprints/rust-cli")).toBe(true);

    const read = handleMcpMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "resources/read",
      params: { uri: "memar://docs/mcp" },
    });
    const text = (read?.result?.contents as Array<{ text: string }>)[0]?.text ?? "";
    expect(text).toContain("server/discover");

    const prompt = handleMcpMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "prompts/get",
      params: { name: "scaffold-project", arguments: { goal: "a Go API" } },
    });
    expect(prompt?.result?.messages).toBeDefined();

    const unknown = handleMcpMessage({ jsonrpc: "2.0", id: 9, method: "does/not/exist" });
    expect(unknown?.error?.code).toBe(-32601);
  });

  test("supports resource templates, completions, cache status, logging/setLevel, and legacy era fidelity", () => {
    const templates = handleMcpMessage({ jsonrpc: "2.0", id: 10, method: "resources/templates/list" });
    const uriTemplates = (templates?.result?.resourceTemplates as Array<{ uriTemplate: string }>).map((t) => t.uriTemplate);
    expect(uriTemplates).toContain("memar://blueprints/{id}");
    expect(uriTemplates).toContain("memar://docs/{slug}");

    const completion = handleMcpMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "completion/complete",
      params: { ref: { type: "ref/resource", uri: "memar://blueprints/{id}" }, argument: { name: "id", value: "rust" } },
    });
    const values = (completion?.result?.completion as { values: string[] }).values;
    expect(values).toContain("rust-cli");

    const cacheRes = handleMcpMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "resources/read",
      params: { uri: "memar://cache/stats" },
    });
    const cacheText = (cacheRes?.result?.contents as Array<{ text: string }>)[0]?.text ?? "";
    expect(JSON.parse(cacheText).schemaVersion).toBe(2);

    const cacheTool = handleMcpMessage({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "get_cache_status", arguments: { includeVersion: false } },
    });
    expect((cacheTool?.result?.structuredContent as { stats: { schemaVersion: number } }).stats.schemaVersion).toBe(2);

    const logLevel = handleMcpMessage({ jsonrpc: "2.0", id: 14, method: "logging/setLevel", params: { level: "info" } });
    expect(logLevel?.result?.resultType).toBe("complete");

    // Legacy handshake session omits modern-only `resultType`.
    const session = {};
    handleMcpMessage({ jsonrpc: "2.0", id: 15, method: "initialize", params: { protocolVersion: "2025-11-25" } }, session);
    const legacyList = handleMcpMessage({ jsonrpc: "2.0", id: 16, method: "tools/list" }, session);
    expect(legacyList?.result?.resultType).toBeUndefined();
    expect(Array.isArray(legacyList?.result?.tools)).toBe(true);

    // Invalid JSON-RPC version returns -32600.
    const invalid = handleMcpMessage({ jsonrpc: "1.0", id: 17, method: "ping" });
    expect(invalid?.error?.code).toBe(-32600);
  });
});

describe("built-in docs", () => {
  test("bundles all markdown guides and renders clean terminal text", () => {
    expect(DOCS.length).toBeGreaterThanOrEqual(5);
    expect(findDoc("mcp")?.title).toBe("MCP Server");
    expect(findDoc("getting-started.md")?.slug).toBe("getting-started");

    const rendered = renderMarkdownForTerminal(findDoc("mcp")!.content, { color: false });
    expect(rendered).toContain("MCP Server Guide");
    expect(rendered).toContain("server/discover");
    expect(rendered).not.toContain("\x1b[");
  });
});
