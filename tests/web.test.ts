import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_SOURCES } from "../src/core/builtins.ts";
import { VERSION } from "../src/version.ts";
import { startWebServer } from "../src/web/server.ts";

let smokeHome = "";
let prevMemarHome: string | undefined;
let srv: ReturnType<typeof startWebServer>;
let base = "";

async function getJson<T = Record<string, any>>(path: string): Promise<T> {
  const res = await fetch(base + path);
  return (await res.json()) as T;
}

async function postJson<T = Record<string, any>>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

beforeAll(() => {
  prevMemarHome = process.env.MEMAR_HOME;
  smokeHome = mkdtempSync(join(tmpdir(), "memar-web-test-"));
  process.env.MEMAR_HOME = smokeHome;
  srv = startWebServer({ port: 0 });
  base = srv.url;
});

afterAll(() => {
  srv?.stop();
  if (prevMemarHome === undefined) {
    delete process.env.MEMAR_HOME;
  } else {
    process.env.MEMAR_HOME = prevMemarHome;
  }
  if (smokeHome) rmSync(smokeHome, { recursive: true, force: true });
});

describe("Web Studio HTTP & API", () => {
  test("serves static studio assets and /healthz", async () => {
    const paths = [
      "/",
      "/assets/app.css",
      "/assets/app.js",
      "/assets/core.js",
      "/assets/picker.js",
      "/assets/studio.js",
      "/assets/editor.js",
      "/assets/tools.js",
      "/assets/docs.js",
      "/assets/setup.js",
      "/favicon.svg",
      "/healthz",
    ];
    for (const p of paths) {
      const res = await fetch(base + p);
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(text.length).toBeGreaterThan(p === "/healthz" ? 2 : 50);
    }
  });

  test("exposes system info, templates list, and template detail", async () => {
    const sys = await getJson("/api/system");
    expect(sys.ok).toBe(true);
    expect(sys.version).toBe(VERSION);

    const tpls = await getJson("/api/templates");
    expect(tpls.ok).toBe(true);
    expect(tpls.templates).toHaveLength(BUILTIN_SOURCES.length);

    const detail = await getJson("/api/templates/typescript-bun-cli");
    expect(detail.ok).toBe(true);
    expect(typeof detail.blueprint.raw).toBe("string");
  });

  test("previews plans, inspects targets, and browses directories", async () => {
    const { data: preview } = await postJson("/api/preview", {
      blueprint: "typescript-bun-cli",
      name: "acme-tool",
      overrides: {},
    });
    expect(preview.ok).toBe(true);
    expect(preview.plan.files.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(preview.plan.files).includes("{{")).toBe(false);

    const target = await getJson(
      `/api/target?parent=${encodeURIComponent(tmpdir())}&name=memar-web-target-${Date.now()}`,
    );
    expect(target.ok).toBe(true);
    expect(target.parentExists).toBe(true);
    expect(target.blockedByFile).toBe(false);

    const fsList = await getJson(`/api/fs?path=${encodeURIComponent(tmpdir())}`);
    expect(fsList.ok).toBe(true);
    expect(fsList.directories.length).toBeGreaterThan(0);
    expect(fsList.roots.length).toBeGreaterThan(0);
  });

  test("reads and updates config, and blocks cross-origin POST requests", async () => {
    const cfg = await getJson("/api/config");
    expect(cfg.ok).toBe(true);
    expect(cfg.config.webPort).toBe(4310);

    const { data: cfgSet } = await postJson("/api/config", { values: { author: "Smoke Tester" } });
    expect(cfgSet.ok).toBe(true);
    expect(cfgSet.config.author).toBe("Smoke Tester");

    const csrf = await fetch(base + "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ key: "author", value: "x" }),
    });
    expect(csrf.status).toBe(403);
  });

  test("validates, saves, previews, scaffolds with conflict modes, and deletes a custom blueprint", async () => {
    const src = [
      "version: 1",
      "id: web-test-bp",
      "name: Web Test",
      "language: Text",
      "category: Test",
      "description: A web test blueprint.",
      "vars:",
      "  - key: color",
      "    type: string",
      "    default: teal",
      "files:",
      "  - path: README.md",
      "    content: |",
      "      # {{title}}",
      "      Color is {{color}}.",
      "  - path: extra/notes.txt",
      '    when: color == "teal"',
      "    content: notes",
      "after:",
      "  - echo done",
      "",
    ].join("\n");

    const { data: val } = await postJson("/api/templates/validate", { source: src, name: "demo-app" });
    expect(val.ok).toBe(true);
    expect(val.valid).toBe(true);
    expect(val.plan.files).toHaveLength(4);

    const { data: bad } = await postJson("/api/templates/validate", {
      source: src.replace("{{color}}", "{{colour}}"),
    });
    expect(bad.ok).toBe(false);
    expect(typeof bad.error?.message).toBe("string");

    const { data: saved } = await postJson("/api/templates", { source: src });
    expect(saved.ok).toBe(true);
    expect(saved.created).toBe(true);

    const parentDir = mkdtempSync(join(tmpdir(), "memar-web-create-"));
    try {
      const { data: preview2 } = await postJson("/api/preview", {
        blueprint: "web-test-bp",
        name: "demo-app",
        overrides: { color: "red" },
      });
      expect(preview2.ok).toBe(true);
      expect(preview2.plan.files).toHaveLength(3);

      const { data: created } = await postJson("/api/create", {
        blueprint: "web-test-bp",
        parentDir,
        name: "demo-app",
        overrides: { color: "teal" },
        into: false,
        force: false,
      });
      expect(created.ok).toBe(true);
      expect(created.result.created.length).toBeGreaterThanOrEqual(4);

      const { data: again } = await postJson("/api/create", {
        blueprint: "web-test-bp",
        parentDir,
        name: "demo-app",
        overrides: {},
        into: false,
        force: false,
      });
      expect(again.ok).toBe(false);
      expect(again.error?.code).toBe("TARGET_NOT_EMPTY");

      const { data: into } = await postJson("/api/create", {
        blueprint: "web-test-bp",
        parentDir,
        name: "demo-app",
        overrides: {},
        into: true,
        force: false,
      });
      expect(into.ok).toBe(true);
      expect(into.result.created).toHaveLength(0);
      expect(into.result.skipped.length).toBeGreaterThanOrEqual(4);
    } finally {
      rmSync(parentDir, { recursive: true, force: true });
      const delRes = await fetch(base + "/api/templates/web-test-bp", { method: "DELETE" });
      const del = (await delRes.json()) as Record<string, any>;
      expect(del.ok).toBe(true);
      expect(del.removed).toBe("web-test-bp");
    }
  });

  test("returns 404 JSON for unknown API routes", async () => {
    const res = await fetch(base + "/api/nope");
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error?.code).toBe("NOT_FOUND");
  });

  test("lists installed toolchains and checks blueprint requirements", async () => {
    const toolchains = await getJson("/api/toolchains");
    expect(toolchains.ok).toBe(true);
    expect(Array.isArray(toolchains.toolchains)).toBe(true);
    expect(toolchains.toolchains.length).toBeGreaterThanOrEqual(10);

    const tcCheck = await getJson("/api/toolchains/check?blueprint=typescript-bun-cli");
    expect(tcCheck.ok).toBe(true);
    expect(tcCheck.toolchains.some((t: { id: string; installed: boolean }) => t.id === "bun" && t.installed)).toBe(true);
  }, 30_000);

  test("executes commands, pins the default blueprint and serializes visual drafts", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "memar-web-cmd-"));
    try {
      const { data: runCmd } = await postJson("/api/run-commands", {
        dir: workDir,
        commands: [`bun -e "console.log('ran-ok')"`],
      });
      expect(runCmd.ok).toBe(true);
      expect(runCmd.results?.[0]?.stdout?.trim()).toBe("ran-ok");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }

    const { data: defSet } = await postJson("/api/state/default", {
      action: "set",
      blueprintId: "typescript-bun-cli",
    });
    expect(defSet.ok).toBe(true);
    expect(defSet.defaultInfo?.blueprintId).toBe("typescript-bun-cli");

    const { data: serialized } = await postJson("/api/templates/serialize", {
      draft: {
        id: "vis-smoke",
        name: "Visual Smoke",
        language: "TypeScript",
        category: "Test",
        description: "Visual builder test.",
        tags: ["visual"],
        requires: ["node"],
        vars: [],
        directories: [],
        files: [{ path: "README.md", content: "# {{title}}\n" }],
        after: [{ run: "npm install", label: "Install", auto: true }],
      },
    });
    expect(serialized.ok).toBe(true);
    expect(serialized.valid).toBe(true);
    expect(typeof serialized.source).toBe("string");
    expect(serialized.source).toContain("id: vis-smoke");
  });

  test("lists editors, manages generator cache, snapshots folders, and serves docs", async () => {
    const editors = await getJson("/api/editors");
    expect(editors.ok).toBe(true);
    expect(Array.isArray(editors.detected)).toBe(true);
    expect(Array.isArray(editors.known)).toBe(true);

    const generators = await getJson("/api/generators");
    expect(generators.ok).toBe(true);
    expect(generators.generators.length).toBeGreaterThanOrEqual(7);
    expect(typeof generators.stats?.schemaVersion).toBe("number");

    const { data: prune } = await postJson("/api/generators/prune", {});
    expect(prune.ok).toBe(true);
    expect(Array.isArray(prune.pruned)).toBe(true);

    const snapDir = mkdtempSync(join(tmpdir(), "memar-web-snap-"));
    try {
      writeFileSync(join(snapDir, "README.md"), "# Snapshot Sample\n", "utf8");
      const { data: snap } = await postJson("/api/templates/snapshot", { dir: snapDir, save: false });
      expect(snap.ok).toBe(true);
      expect(snap.fileCount).toBeGreaterThanOrEqual(1);
      expect(typeof snap.yaml).toBe("string");
    } finally {
      rmSync(snapDir, { recursive: true, force: true });
    }

    const docsList = await getJson("/api/docs");
    expect(docsList.ok).toBe(true);
    expect(docsList.docs.length).toBeGreaterThanOrEqual(5);

    const docMcp = await getJson("/api/docs/mcp");
    expect(docMcp.ok).toBe(true);
    expect(docMcp.doc?.content).toContain("server/discover");
  });
});
