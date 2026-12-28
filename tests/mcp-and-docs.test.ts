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

describe("dual-era MCP server", () => {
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
    expect(logLevel?.result).toEqual({});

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
