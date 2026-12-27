import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERSION } from "../src/version.ts";
import { BUILTIN_SOURCES } from "../src/core/builtins.ts";

const smokeHome = mkdtempSync(join(tmpdir(), "memar-smoke-"));
process.env.MEMAR_HOME = smokeHome;
const { startWebServer } = await import("../src/web/server.ts");

const srv = startWebServer({ port: 0 });
const base = srv.url;
let failures = 0;
function check(label: string, ok: boolean, extra = "") {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
}

for (const p of ["/", "/assets/app.css", "/assets/app.js", "/assets/core.js", "/assets/picker.js", "/assets/studio.js", "/assets/editor.js", "/assets/tools.js", "/assets/docs.js", "/assets/setup.js", "/favicon.svg", "/healthz"]) {
  const r = await fetch(base + p);
  const text = await r.text();
  const min = p === "/healthz" ? 2 : 50;
  check(`GET ${p}`, r.status === 200 && text.length > min, `${r.status} ${text.length}b`);
}

const sys = await (await fetch(base + "/api/system")).json();
check("system", sys.ok && sys.version === VERSION, `agent=${sys.agents?.selected?.id ?? "none"} compiled=${sys.compiled}`);

const tpls = await (await fetch(base + "/api/templates")).json();
check("templates", tpls.ok && tpls.templates.length === BUILTIN_SOURCES.length, `${tpls.templates?.length} templates, ${tpls.issues?.length} issues`);

const detail = await (await fetch(base + "/api/templates/typescript-bun-cli")).json();
check("template detail", detail.ok && typeof detail.blueprint.raw === "string");

const preview = await (await fetch(base + "/api/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blueprint: "typescript-bun-cli", name: "acme-tool", overrides: {} }) })).json();
check("preview", preview.ok && preview.plan.files.length >= 5 && !JSON.stringify(preview.plan.files).includes("{{"), `${preview.plan?.files?.length} files`);

const target = await (await fetch(`${base}/api/target?parent=${encodeURIComponent(tmpdir())}&name=memar-smoke-target-${Date.now()}`)).json();
check("target", target.ok && target.parentExists && !target.blockedByFile);

const fsList = await (await fetch(`${base}/api/fs?path=${encodeURIComponent(tmpdir())}`)).json();
check("fs", fsList.ok && fsList.directories.length > 0 && fsList.roots.length > 0, `${fsList.directories.length} dirs, roots=${fsList.roots.join(",")}`);

const cfg = await (await fetch(base + "/api/config")).json();
check("config get", cfg.ok && cfg.config.webPort === 4310);

const cfgSet = await (await fetch(base + "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values: { author: "Smoke Tester" } }) })).json();
check("config set", cfgSet.ok && cfgSet.config.author === "Smoke Tester");

const src = `version: 1\nid: smoke-test\nname: Smoke Test\nlanguage: Text\ncategory: Test\ndescription: A smoke test blueprint.\nvars:\n  - key: color\n    type: string\n    default: teal\nfiles:\n  - path: README.md\n    content: |\n      # {{title}}\n      Color is {{color}}.\n  - path: extra/notes.txt\n    when: color == "teal"\n    content: notes\nafter:\n  - echo done\n`;
const val = await (await fetch(base + "/api/templates/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: src, name: "demo-app" }) })).json();
check("validate", val.ok && val.valid && val.plan.files.length === 4, val.error?.message ?? `${val.plan?.files?.length} files`);
const bad = await (await fetch(base + "/api/templates/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: src.replace("{{color}}", "{{colour}}") }) })).json();
check("validate rejects unknown var", bad.ok === false && typeof bad.error?.message === "string", bad.error?.message);

const saved = await (await fetch(base + "/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: src }) })).json();
check("template save", saved.ok && saved.created === true, saved.error?.message);
const preview2 = await (await fetch(base + "/api/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blueprint: "smoke-test", name: "demo-app", overrides: { color: "red" } }) })).json();
check("preview custom + when false", preview2.ok && preview2.plan.files.length === 3, `${preview2.plan?.files?.length} files`);

const parentDir = mkdtempSync(join(tmpdir(), "memar-smoke-create-"));
const created = await (await fetch(base + "/api/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blueprint: "smoke-test", parentDir, name: "demo-app", overrides: { color: "teal" }, into: false, force: false }) })).json();
check("create", created.ok && created.result.created.length >= 4, created.error?.message ?? created.result.created?.join(","));
const again = await (await fetch(base + "/api/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blueprint: "smoke-test", parentDir, name: "demo-app", overrides: {}, into: false, force: false }) })).json();
check("create refuses non-empty without into", again.ok === false && again.error?.code === "TARGET_NOT_EMPTY", `${again.error?.code}`);
const into = await (await fetch(base + "/api/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ blueprint: "smoke-test", parentDir, name: "demo-app", overrides: {}, into: true, force: false }) })).json();
check("create into keeps files", into.ok && into.result.created.length === 0 && into.result.skipped.length >= 4, `${into.result?.created?.length} created / ${into.result?.skipped?.length} skipped`);

const del = await (await fetch(base + "/api/templates/smoke-test", { method: "DELETE" })).json();
check("template delete", del.ok && del.removed === "smoke-test", del.error?.message);

const notFound = await fetch(base + "/api/nope");
check("unknown api 404 json", notFound.status === 404 && (await notFound.json()).error?.code === "NOT_FOUND");

const toolchains = await (await fetch(base + "/api/toolchains")).json();
check("toolchains list", toolchains.ok && Array.isArray(toolchains.toolchains) && toolchains.toolchains.length >= 10, `${toolchains.toolchains?.length} tools`);

const tcCheck = await (await fetch(`${base}/api/toolchains/check?blueprint=typescript-bun-cli`)).json();
check("toolchains check", tcCheck.ok && Array.isArray(tcCheck.toolchains) && tcCheck.toolchains.some((t: { id: string; installed: boolean }) => t.id === "bun" && t.installed));

const runCmd = await (await fetch(base + "/api/run-commands", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: parentDir, commands: ["bun -e \"console.log('ran-ok')\""] }) })).json();
check("run-commands", runCmd.ok && runCmd.results?.[0]?.stdout?.trim() === "ran-ok");

const defSet = await (await fetch(base + "/api/state/default", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set", blueprintId: "typescript-bun-cli" }) })).json();
check("state default set", defSet.ok && defSet.defaultInfo?.blueprintId === "typescript-bun-cli");

const serialized = await (await fetch(base + "/api/templates/serialize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: { id: "vis-smoke", name: "Visual Smoke", language: "TypeScript", category: "Test", description: "Visual builder test.", tags: ["visual"], requires: ["node"], vars: [], directories: [], files: [{ path: "README.md", content: "# {{title}}\n" }], after: [{ run: "npm install", label: "Install", auto: true }] } }) })).json();
check("templates serialize + validate", serialized.ok && serialized.valid && typeof serialized.source === "string" && serialized.source.includes("id: vis-smoke"));

const editors = await (await fetch(base + "/api/editors")).json();
check("editors list", editors.ok && Array.isArray(editors.detected) && Array.isArray(editors.known), `${editors.detected?.length} detected`);

const generators = await (await fetch(base + "/api/generators")).json();
check("generators list", generators.ok && Array.isArray(generators.generators) && generators.generators.length >= 7 && typeof generators.stats?.schemaVersion === "number", `${generators.generators?.length} generators, cache v${generators.stats?.schemaVersion}`);

const prune = await (await fetch(base + "/api/generators/prune", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
check("generators prune", prune.ok && Array.isArray(prune.pruned));

const csrf = await fetch(base + "/api/config", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ key: "author", value: "x" }) });
check("blocks cross-origin POST", csrf.status === 403);

const snap = await (await fetch(base + "/api/templates/snapshot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: parentDir, save: false }) })).json();
check("templates snapshot", snap.ok && snap.fileCount >= 1 && typeof snap.yaml === "string", `${snap.fileCount} files`);

const docsList = await (await fetch(base + "/api/docs")).json();
check("docs list", docsList.ok && Array.isArray(docsList.docs) && docsList.docs.length >= 5, `${docsList.docs?.length} docs`);

const docMcp = await (await fetch(base + "/api/docs/mcp")).json();
check("docs read mcp", docMcp.ok && docMcp.doc?.content?.includes("server/discover"));

srv.stop();
rmSync(smokeHome, { recursive: true, force: true });
rmSync(parentDir, { recursive: true, force: true });
console.log(failures === 0 ? "\nALL SMOKE CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
