/* Memar Studio — Visual No-Code Blueprint Builder (with optional YAML Source view). */
(function () {
  "use strict";

  const M = window.Memar;
  const { $, esc, icon, api, toast, toastError, state, spinner } = M;

  const TOOL_IDS = ["bun", "node", "python", "go", "rust", "java", "maven", "dotnet", "gcc", "gpp", "cmake", "ruby", "elixir", "flutter"];

  function slugify(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "custom-blueprint";
  }

  function freshDraft() {
    return {
      name: "My Custom App",
      id: "my-custom-app",
      idTouched: false,
      language: "TypeScript",
      runtime: "Node",
      category: "Starter",
      description: "A clean custom blueprint created visually in Memar.",
      tags: "starter",
      requires: ["node"],
      vars: [
        {
          key: "description",
          label: "Description",
          type: "string",
          description: "Short summary shown in README and package metadata.",
          placeholder: "What does this project do?",
          default: "{{title}} — scaffolded with Memar.",
          required: false,
          optionsText: "",
          keyTouched: true,
        },
      ],
      directories: [{ path: "src", summary: "Source code", when: "" }],
      files: [
        { path: "README.md", summary: "Project readme", when: "", content: "# {{title}}\n\n{{description}}\n" },
        { path: "src/index.ts", summary: "Entry point", when: "", content: 'console.log("Hello from {{title}}!");\n' },
      ],
      after: [
        { run: "npm install", label: "Install dependencies", when: "", auto: true },
      ],
      guide: "",
    };
  }

  let rootEl = null;
  let mode = "visual"; // "visual" | "yaml"
  let draft = freshDraft();
  let selectedKind = "file"; // "file" | "dir"
  let selectedDirIndex = 0;
  let selectedFileIndex = 0;
  let editingExistingId = null;
  let editingSource = "new"; // "new" | "builtin" | "custom"
  let listSearch = "";
  let listFilter = "all";
  let yamlText = "";
  let status = null; // { ok: boolean, message: string }
  let busy = false;

  const VAR_PRESETS = [
    { id: "description", chip: "Description", var: { key: "description", label: "Description", type: "string", default: "{{title}} project.", description: "Short summary shown in README and package metadata.", placeholder: "What does this project do?", required: false, optionsText: "", keyTouched: true } },
    { id: "license", chip: "License", var: { key: "license", label: "License", type: "select", default: "MIT", description: "Open-source license for this repository.", placeholder: "", required: false, optionsText: "MIT, Apache-2.0, ISC, GPL-3.0, Proprietary", keyTouched: true } },
    { id: "tests", chip: "Tests toggle", var: { key: "withTests", label: "Include test setup", type: "boolean", default: true, description: "Generate starter test files and configuration.", placeholder: "", required: false, optionsText: "", keyTouched: true } },
    { id: "docker", chip: "Docker toggle", var: { key: "withDocker", label: "Include Dockerfile", type: "boolean", default: false, description: "Include a container build setup.", placeholder: "", required: false, optionsText: "", keyTouched: true } },
    { id: "port", chip: "Port", var: { key: "port", label: "Server port", type: "string", default: "3000", description: "Default local development port.", placeholder: "3000", required: false, optionsText: "", keyTouched: true } },
  ];

  function camelKey(label) {
    const words = String(label || "")
      .replace(/[^a-zA-Z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return "";
    return words
      .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
      .join("")
      .replace(/^\d+/, "");
  }

  function parseSelectOpts(optionsText) {
    return String(optionsText || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const RESERVED_KEYS = new Set(["name", "slug", "snake", "pascal", "camel", "title", "author", "year", "date", "packagePath", "venvPython", "pythonCommand"]);

  function varKeyIssue(v, idx) {
    const key = String(v.key || "").trim();
    if (!key) return "Key is required.";
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) return "Use letters, numbers, or _ (start with a letter).";
    if (RESERVED_KEYS.has(key)) return `"${key}" is a built-in variable name.`;
    const dup = draft.vars.findIndex((other, i) => i !== idx && String(other.key || "").trim() === key);
    if (dup >= 0) return `Duplicate key (same as variable #${dup + 1}).`;
    return "";
  }

  function toPayloadDraft() {
    return {
      id: draft.id.trim() || slugify(draft.name),
      name: draft.name.trim() || "Custom Blueprint",
      language: draft.language.trim() || "Text",
      runtime: draft.runtime.trim() || undefined,
      category: draft.category.trim() || "Starter",
      description: draft.description.trim() || "Custom blueprint.",
      tags: draft.tags.split(",").map((t) => t.trim()).filter(Boolean),
      requires: draft.requires,
      vars: draft.vars
        .filter((v) => v.key.trim())
        .map((v) => {
          const out = {
            key: v.key.trim(),
            label: v.label.trim() || v.key.trim(),
            type: v.type || "string",
          };
          if (v.description && v.description.trim()) out.description = v.description.trim();
          if (v.placeholder && v.placeholder.trim()) out.placeholder = v.placeholder.trim();
          if (v.required) out.required = true;
          if (v.type === "select") {
            const opts = parseSelectOpts(v.optionsText);
            out.options = (opts.length ? opts : ["default"]).map((value) => ({ value, label: value }));
            out.default = opts.includes(v.default) ? v.default : out.options[0].value;
          } else if (v.type === "boolean") {
            out.default = Boolean(v.default);
          } else if (v.default !== undefined && String(v.default) !== "") {
            out.default = String(v.default);
          }
          return out;
        }),
      directories: draft.directories
        .filter((d) => d.path.trim())
        .map((d) => ({
          path: d.path.trim(),
          ...(d.summary.trim() ? { summary: d.summary.trim() } : {}),
          ...(d.when.trim() ? { when: d.when.trim() } : {}),
        })),
      files: draft.files
        .filter((f) => f.path.trim())
        .map((f) => ({
          path: f.path.trim(),
          content: f.content || "",
          ...(f.summary.trim() ? { summary: f.summary.trim() } : {}),
          ...(f.when.trim() ? { when: f.when.trim() } : {}),
        })),
      after: draft.after
        .filter((a) => a.run.trim())
        .map((a) => ({
          run: a.run.trim(),
          ...(a.label.trim() ? { label: a.label.trim() } : {}),
          ...(a.when.trim() ? { when: a.when.trim() } : {}),
          auto: a.auto,
        })),
      ...(draft.guide.trim() ? { guide: draft.guide.trim() } : {}),
    };
  }

  function loadBlueprintIntoDraft(bp) {
    editingExistingId = bp.id;
    editingSource = bp.source;
    const isBuiltin = bp.source === "builtin";
    draft = {
      name: isBuiltin ? `${bp.name} Copy` : bp.name,
      id: isBuiltin ? `${bp.id}-custom` : bp.id,
      idTouched: true,
      language: bp.language || "Text",
      runtime: bp.runtime || "",
      category: bp.category || "Starter",
      description: bp.description || "",
      tags: (bp.tags || []).join(", "),
      requires: [...(bp.requires || [])],
      vars: (bp.vars || []).map((v) => ({
        key: v.key,
        label: v.label || v.key,
        type: v.type || "string",
        description: v.description || "",
        placeholder: v.placeholder || "",
        default: v.type === "boolean" ? Boolean(v.default) : String(v.default ?? ""),
        required: Boolean(v.required),
        optionsText: (v.options || []).map((o) => (typeof o === "string" ? o : o.value)).join(", "),
        keyTouched: true,
      })),
      directories: (bp.directories || []).map((d) => ({
        path: d.path || "",
        summary: d.summary || "",
        when: d.when || "",
      })),
      files: (bp.fileDefs || []).map((f) => ({
        path: f.path || "",
        summary: f.summary || "",
        when: f.when || "",
        content: f.content || "",
      })),
      after: (bp.afterSteps || (bp.after || []).map((run) => ({ run }))).map((step) => ({
        run: typeof step === "string" ? step : step.run,
        label: typeof step === "string" ? "" : step.label || "",
        when: typeof step === "string" ? "" : step.when || "",
        auto: typeof step === "string" ? false : Boolean(step.auto),
      })),
      guide: bp.guide || "",
    };
    selectedKind = "file";
    selectedDirIndex = 0;
    selectedFileIndex = 0;
    yamlText = bp.raw || "";
    status = isBuiltin
      ? { ok: true, message: `Loaded "${bp.name}" as a remix — saving creates a new custom blueprint.` }
      : { ok: true, message: `Editing custom blueprint "${bp.id}".` };
  }

  function filteredList() {
    const q = listSearch.trim().toLowerCase();
    return (state.templates || []).filter((tpl) => {
      if (listFilter === "builtin" && tpl.source !== "builtin") return false;
      if (listFilter === "custom" && tpl.source !== "custom") return false;
      if (!q) return true;
      return [tpl.id, tpl.name, tpl.language, tpl.category].join(" ").toLowerCase().includes(q);
    });
  }

  /* --------------------------------- render --------------------------------- */

  function sidebarHtml() {
    const items = filteredList()
      .map((tpl) => {
        const active = editingExistingId === tpl.id;
        return (
          `<button type="button" class="bp-card${active ? " is-active" : ""}" data-ed-load="${esc(tpl.id)}">` +
          `<span class="bp-card-top"><span class="bp-name">${esc(tpl.name)}</span>` +
          `${tpl.source === "custom" ? `<span class="pill pill-teal">Custom</span>` : ""}</span>` +
          `<span class="bp-meta">${esc(tpl.language)} · ${tpl.fileCount} files</span>` +
          `</button>`
        );
      })
      .join("");

    return (
      `<aside class="vb-sidebar">` +
      `<div class="vb-side-head">` +
      `<div class="vb-side-title"><span>Blueprints</span><span class="nav-count">${(state.templates || []).length}</span></div>` +
      `<div class="vb-side-actions">` +
      `<button type="button" class="btn btn-outline btn-sm" data-ed-import title="Install plugin from file, folder, or URL">${icon("download")}<span>Import</span></button>` +
      `<button type="button" class="btn btn-teal btn-sm" data-ed-new>${icon("plus")}<span>New</span></button>` +
      `</div>` +
      `<button type="button" class="btn btn-soft btn-sm" style="width:100%" data-ed-snapshot title="Capture any existing project folder into a reusable blueprint">${icon("folder")}<span>From folder</span></button>` +
      `<input id="ed-search" class="input" type="search" value="${esc(listSearch)}" placeholder="Filter…" aria-label="Filter blueprints">` +
      `<div class="filter-row">` +
      `<button type="button" class="chip${listFilter === "all" ? " is-active" : ""}" data-ed-filter="all">All</button>` +
      `<button type="button" class="chip${listFilter === "custom" ? " is-active" : ""}" data-ed-filter="custom">Custom</button>` +
      `<button type="button" class="chip${listFilter === "builtin" ? " is-active" : ""}" data-ed-filter="builtin">Built-in</button>` +
      `</div></div>` +
      `<div class="vb-list">${items || `<div class="dim" style="padding:12px">No blueprints found.</div>`}</div>` +
      `</aside>`
    );
  }

  function visualHtml() {
    const file = draft.files[selectedFileIndex] || null;
    const toolChips = TOOL_IDS.map((id) => {
      const on = draft.requires.includes(id);
      return `<button type="button" class="vb-tool-chip${on ? " is-active" : ""}" data-ed-tool="${esc(id)}">${on ? "✓ " : ""}${esc(id)}</button>`;
    }).join("");

    const varsHtml = draft.vars
      .map((v, i) => {
        const keyVal = String(v.key || "").trim();
        const issue = varKeyIssue(v, i);
        const opts = v.type === "select" ? parseSelectOpts(v.optionsText) : [];
        const selectDefOptions = (opts.length ? opts : ["default"])
          .map((o) => `<option value="${esc(o)}"${String(v.default) === o ? " selected" : ""}>${esc(o)}</option>`)
          .join("");
        const previewLabel = v.label || keyVal || "Option";
        const previewSummary =
          v.type === "boolean"
            ? `${previewLabel}: ${v.default ? "On" : "Off"}`
            : v.type === "select"
              ? `${previewLabel}: ${opts.includes(String(v.default)) ? v.default : opts[0] || "—"}`
              : `${previewLabel}${v.required ? " *" : ""}${v.default ? ` = ${v.default}` : ""}`;

        return (
          `<div class="vb-var-card${issue ? " has-issue" : ""}" data-var-idx="${i}">` +
          `<div class="vb-var-head">` +
          `<div class="vb-var-badges">` +
          `<button type="button" class="token-chip" data-copy-token="{{${esc(keyVal || "var")}}}" title="Copy {{${esc(keyVal || "var")}}}">{{${esc(keyVal || "var")}}}</button>` +
          `<span class="vb-var-preview" title="How this variable appears during project creation">${esc(previewSummary)}</span>` +
          (issue ? `<span class="vb-var-err">${esc(issue)}</span>` : "") +
          `</div>` +
          `<div class="vb-var-actions">` +
          `<button type="button" class="btn-icon" data-ed-var-up="${i}" title="Move up"${i === 0 ? " disabled" : ""}>${icon("arrowUp")}</button>` +
          `<button type="button" class="btn-icon" data-ed-var-dup="${i}" title="Duplicate variable">${icon("copy")}</button>` +
          `<button type="button" class="btn-icon" data-ed-del-var="${i}" title="Remove variable">${icon("trash")}</button>` +
          `</div></div>` +

          `<div class="vb-var-grid">` +
          `<div class="field"><label class="field-label">Label (shown to user)</label><input class="input" data-v-field="label" data-v-idx="${i}" value="${esc(v.label)}" placeholder="e.g. License"></div>` +
          `<div class="field"><label class="field-label">Key (placeholder name)</label><input class="input mono" data-v-field="key" data-v-idx="${i}" value="${esc(v.key)}" placeholder="e.g. license"></div>` +
          `<div class="field"><label class="field-label">Type</label><select class="select" data-v-field="type" data-v-idx="${i}">` +
          `<option value="string"${v.type === "string" ? " selected" : ""}>Text (short)</option>` +
          `<option value="text"${v.type === "text" ? " selected" : ""}>Text (long)</option>` +
          `<option value="boolean"${v.type === "boolean" ? " selected" : ""}>Toggle (yes/no)</option>` +
          `<option value="select"${v.type === "select" ? " selected" : ""}>Dropdown</option>` +
          `</select></div>` +
          `</div>` +

          (v.type === "select"
            ? `<div class="vb-var-grid-2">` +
              `<div class="field"><label class="field-label">Choices (comma separated)</label><input class="input" data-v-field="optionsText" data-v-idx="${i}" value="${esc(v.optionsText || "")}" placeholder="MIT, Apache-2.0, ISC"></div>` +
              `<div class="field"><label class="field-label">Default choice</label><select class="select" data-v-field="default" data-v-idx="${i}">${selectDefOptions}</select></div>` +
              `</div>`
            : `<div class="vb-var-grid-2">` +
              `<div class="field"><label class="field-label">${v.type === "boolean" ? "Default state" : "Default value"}</label>` +
              (v.type === "boolean"
                ? `<select class="select" data-v-field="default" data-v-idx="${i}"><option value="false"${!v.default ? " selected" : ""}>Off</option><option value="true"${v.default ? " selected" : ""}>On</option></select>`
                : `<input class="input" data-v-field="default" data-v-idx="${i}" value="${esc(String(v.default ?? ""))}" placeholder="Optional (supports {{title}}, {{author}}, …)">`) +
              `</div>` +
              `<div class="field"><label class="field-label">Help text (optional)</label><input class="input" data-v-field="description" data-v-idx="${i}" value="${esc(v.description || "")}" placeholder="Short hint shown under the input"></div>` +
              `</div>`) +

          `<div class="vb-var-foot">` +
          `<label class="check-row" style="font-size:12px"><input type="checkbox" data-v-field="required" data-v-idx="${i}"${v.required ? " checked" : ""}><span>Required</span></label>` +
          (v.type !== "boolean" && v.type !== "select"
            ? `<input class="input" style="max-width:260px;height:30px;font-size:12px" data-v-field="placeholder" data-v-idx="${i}" value="${esc(v.placeholder || "")}" placeholder="Placeholder (optional)">`
            : v.type === "select"
              ? `<input class="input" style="max-width:340px;height:30px;font-size:12px" data-v-field="description" data-v-idx="${i}" value="${esc(v.description || "")}" placeholder="Help text (optional)">`
              : `<span></span>`) +
          `</div>` +
          `</div>`
        );
      })
      .join("");

    const varPresetChips = VAR_PRESETS.map(
      (p) => `<button type="button" class="token-chip" data-add-var-preset="${esc(p.id)}">+ ${esc(p.chip)}</button>`,
    ).join("");

    const fileListHtml = draft.files
      .map(
        (f, i) =>
          `<button type="button" class="vb-file-item${i === selectedFileIndex ? " is-active" : ""}" data-ed-file="${i}">` +
          `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.path || "(unnamed)")}</span>` +
          `</button>`,
      )
      .join("");

    const afterHtml = draft.after
      .map(
        (a, i) =>
          `<div class="vb-cmd-row">` +
          `<input class="input mono" data-a-field="run" data-a-idx="${i}" value="${esc(a.run)}" placeholder="e.g. npm install">` +
          `<input class="input" data-a-field="label" data-a-idx="${i}" value="${esc(a.label)}" placeholder="Label (optional)">` +
          `<input class="input mono" data-a-field="when" data-a-idx="${i}" value="${esc(a.when)}" placeholder="When (optional)">` +
          `<label class="check-row" style="white-space:nowrap;font-size:12px"><input type="checkbox" data-a-field="auto" data-a-idx="${i}"${a.auto ? " checked" : ""}><span>Auto</span></label>` +
          `<button type="button" class="btn-icon" data-ed-del-after="${i}" title="Remove command">${icon("trash")}</button>` +
          `</div>`,
      )
      .join("");

    const folderList = draft.directories.map((d, i) => ({
      kind: "dir",
      index: i,
      path: d.path.trim().replace(/\/+$/, ""),
      summary: d.summary,
      when: d.when,
    }));
    const fileList = draft.files.map((f, i) => ({
      kind: "file",
      index: i,
      path: f.path.trim(),
      summary: f.summary,
      when: f.when,
    }));
    const treeEntries = [...folderList, ...fileList].sort((a, b) => {
      if (a.path !== b.path) return a.path.localeCompare(b.path);
      return a.kind === "dir" ? -1 : 1;
    });
    const fmTreeHtml = treeEntries
      .map((entry) => {
        const parts = (entry.path || "").split("/").filter(Boolean);
        const depth = Math.max(0, parts.length - 1);
        const label = entry.path || "(unnamed)";
        const active = entry.kind === selectedKind && (entry.kind === "dir" ? entry.index === selectedDirIndex : entry.index === selectedFileIndex);
        return (
          `<button type="button" class="fm-row${entry.kind === "dir" ? " is-dir" : ""}${active ? " is-active" : ""}" ` +
          `style="padding-left:${8 + depth * 12}px" ` +
          `data-fm-kind="${entry.kind}" data-fm-idx="${entry.index}">` +
          `<span class="fm-ico">${entry.kind === "dir" ? icon("folder") : icon("file")}</span>` +
          `<span class="fm-name" title="${esc(label)}">${esc(label)}</span>` +
          `</button>`
        );
      })
      .join("");

    const activeDir = selectedKind === "dir" ? draft.directories[selectedDirIndex] : null;
    const activeFile = selectedKind === "file" ? draft.files[selectedFileIndex] : null;

    const folderDatalist = draft.directories
      .filter((d) => d.path.trim())
      .map((d) => `<option value="${esc(d.path.trim().replace(/\/+$/, ""))}/"></option>`)
      .join("");

    const customTokens = draft.vars
      .map((v) => String(v.key || "").trim())
      .filter((k) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k));
    const tokenButtons = ["name", "slug", "snake", "pascal", "camel", "title", "author", "year"]
      .map((tok) => `<button type="button" class="token-chip" data-insert-token="{{${tok}}}" title="Insert {{${tok}}} at cursor">{{${tok}}}</button>`)
      .concat(
        customTokens.map(
          (tok) => `<button type="button" class="token-chip is-custom" data-insert-token="{{${esc(tok)}}}" title="Insert custom variable {{${esc(tok)}}}">{{${esc(tok)}}}</button>`,
        ),
      )
      .join("");

    const fmEditorHtml = activeDir
      ? `<div class="vb-file-editor">` +
        `<div class="vb-grid-3">` +
        `<div class="field"><label class="field-label">Folder path</label><input class="input mono" data-d-field="path" data-d-idx="${selectedDirIndex}" value="${esc(activeDir.path)}" placeholder="src/features"></div>` +
        `<div class="field"><label class="field-label">Purpose (optional)</label><input class="input" data-d-field="summary" data-d-idx="${selectedDirIndex}" value="${esc(activeDir.summary)}" placeholder="Feature modules"></div>` +
        `<div class="field"><label class="field-label">Only if (optional)</label><input class="input mono" data-d-field="when" data-d-idx="${selectedDirIndex}" value="${esc(activeDir.when)}" placeholder="e.g. withAuth"></div>` +
        `</div>` +
        `<div class="vb-empty-hint" style="margin-top:8px">Selected folder: <code>${esc(activeDir.path || "/")}</code> — click <strong>+ File</strong> above to create a file inside it, or <strong>+ Folder</strong> for a subfolder.</div>` +
        `<div style="display:flex;justify-content:flex-end">` +
        `<button type="button" class="btn btn-ghost btn-sm" data-ed-del-dir="${selectedDirIndex}" style="color:var(--danger)">${icon("trash")}<span>Delete folder</span></button>` +
        `</div></div>`
      : activeFile
        ? `<div class="vb-file-editor">` +
          `<div class="vb-grid-3">` +
          `<div class="field"><label class="field-label">File path</label><input id="vb-file-path" list="vb-folder-suggestions" class="input mono" value="${esc(activeFile.path)}" placeholder="src/index.ts"></div>` +
          `<div class="field"><label class="field-label">Summary (optional)</label><input id="vb-file-summary" class="input" value="${esc(activeFile.summary)}" placeholder="Entry point"></div>` +
          `<div class="field"><label class="field-label">Only if (optional)</label><input id="vb-file-when" class="input mono" value="${esc(activeFile.when)}" placeholder="e.g. withTests"></div>` +
          `</div>` +
          `<textarea id="vb-file-content" class="vb-code-area" spellcheck="false" placeholder="File template content…">${esc(activeFile.content)}</textarea>` +
          `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">` +
          `<div class="token-strip"><span class="dim" style="font-size:11.5px">Insert:</span>${tokenButtons}</div>` +
          `<button type="button" class="btn btn-ghost btn-sm" data-ed-del-file="${selectedFileIndex}" style="color:var(--danger)"${draft.files.length <= 1 ? " disabled" : ""}>${icon("trash")}<span>Delete file</span></button>` +
          `</div></div>`
        : `<div class="vb-empty-hint">Select a folder or file from the left, or click <strong>+ Folder</strong> / <strong>+ File</strong>.</div>`;

    return (
      `<section class="vb-card">` +
      `<div class="vb-card-head"><div><div class="vb-card-title">Basics</div><div class="vb-card-sub">No YAML required — fill in the details and Memar generates clean YAML automatically.</div></div></div>` +
      `<div class="vb-grid-3">` +
      `<div class="field"><label class="field-label" for="vb-name">Name</label><input id="vb-name" class="input" value="${esc(draft.name)}" placeholder="Flutter Starter"></div>` +
      `<div class="field"><label class="field-label" for="vb-id">ID</label><input id="vb-id" class="input mono" value="${esc(draft.id)}" placeholder="flutter-starter"></div>` +
      `<div class="field"><label class="field-label" for="vb-cat">Category</label><input id="vb-cat" class="input" value="${esc(draft.category)}" placeholder="Mobile / API / CLI"></div>` +
      `</div>` +
      `<div class="vb-grid-3">` +
      `<div class="field"><label class="field-label" for="vb-lang">Language</label><input id="vb-lang" class="input" value="${esc(draft.language)}" placeholder="TypeScript / Dart / Python"></div>` +
      `<div class="field"><label class="field-label" for="vb-runtime">Runtime / Framework</label><input id="vb-runtime" class="input" value="${esc(draft.runtime)}" placeholder="Optional (e.g. Node, Bun)"></div>` +
      `<div class="field"><label class="field-label" for="vb-tags">Tags (comma separated)</label><input id="vb-tags" class="input" value="${esc(draft.tags)}" placeholder="api, starter"></div>` +
      `</div>` +
      `<div class="field"><label class="field-label" for="vb-desc">Description</label><input id="vb-desc" class="input" value="${esc(draft.description)}" placeholder="One sentence explaining what this blueprint creates"></div>` +
      `<div class="field"><label class="field-label">Required compilers / runtimes</label><div class="vb-tools-grid">${toolChips}</div></div>` +
      `</section>` +

      `<section class="vb-card">` +
      `<div class="vb-card-head">` +
      `<div><div class="vb-card-title">Project structure</div><div class="vb-card-sub">Select any folder to add items inside it, or click a file to edit its contents.</div></div>` +
      `<div class="fm-actions">` +
      `<button type="button" class="btn btn-outline btn-sm" data-ed-add-dir>${icon("folder")}<span>New folder</span></button>` +
      `<button type="button" class="btn btn-teal btn-sm" data-ed-add-file>${icon("plus")}<span>New file</span></button>` +
      `</div></div>` +
      `<datalist id="vb-folder-suggestions">${folderDatalist}</datalist>` +
      `<div class="fm-layout">` +
      `<div class="fm-pane">` +
      `<div class="fm-pane-head"><span>Explorer</span><span>${draft.directories.length} folders · ${draft.files.length} files</span></div>` +
      `<div class="fm-tree">${fmTreeHtml || `<div class="dim" style="padding:12px">Empty — use New folder or New file above.</div>`}</div>` +
      `</div>` +
      fmEditorHtml +
      `</div></section>` +

      `<section class="vb-card">` +
      `<div class="vb-card-head"><div><div class="vb-card-title">Variables</div><div class="vb-card-sub">Questions asked when creating a project. Click any <code>{{key}}</code> chip to copy or insert it into your files.</div></div>` +
      `<button type="button" class="btn btn-soft btn-sm" data-ed-add-var>${icon("plus")}<span>Add variable</span></button></div>` +
      `<div class="token-strip"><span class="dim" style="font-size:11.5px">Quick add:</span>${varPresetChips}</div>` +
      (varsHtml || `<div class="vb-empty-hint">No custom variables yet — pick a quick preset above or click <strong>Add variable</strong>. Built-ins like <code>{{name}}</code>, <code>{{slug}}</code>, and <code>{{author}}</code> are always available.</div>`) +
      `</section>` +

      `<section class="vb-card">` +
      `<div class="vb-card-head"><div><div class="vb-card-title">Post-scaffold commands</div><div class="vb-card-sub">Commands to run after creating the project (e.g. <code>npm install</code>, <code>flutter pub get</code>). Toggle <strong>Auto</strong> for setup commands.</div></div>` +
      `<button type="button" class="btn btn-soft btn-sm" data-ed-add-after>${icon("plus")}<span>Add command</span></button></div>` +
      (afterHtml || `<div class="vb-empty-hint">No commands yet. Click <strong>Add command</strong> to run something like <code>npm install</code> at the end.</div>`) +
      `</section>`
    );
  }

  function yamlHtml() {
    return (
      `<section class="vb-card">` +
      `<div class="vb-card-head"><div><div class="vb-card-title">YAML Source (optional)</div><div class="vb-card-sub">Auto-generated from your visual blueprint. Edit directly only if you want full manual control.</div></div></div>` +
      `<textarea id="vb-yaml-area" class="vb-yaml-preview" spellcheck="false">${esc(yamlText)}</textarea>` +
      `</section>`
    );
  }

  function render() {
    if (!rootEl || !rootEl.isConnected) return;
    const canDelete = editingSource === "custom" && editingExistingId;
    const statusHtml = status
      ? `<span class="${status.ok ? "vb-status-ok" : "vb-status-err"}">${status.ok ? "✓ " : "✗ "}${esc(status.message)}</span>`
      : "";

    rootEl.innerHTML =
      `<div class="vb-shell">` +
      sidebarHtml() +
      `<main class="vb-main">` +
      `<div class="vb-topbar vb-topbar-sticky">` +
      `<div class="vb-topbar-left">` +
      `<h1 style="font-size:20px;font-weight:700;letter-spacing:-0.02em">${editingSource === "custom" ? esc(draft.name || editingExistingId) : "Blueprint Builder"}</h1>` +
      `<div class="vb-mode-switch">` +
      `<button type="button" class="vb-mode-btn${mode === "visual" ? " is-active" : ""}" data-ed-mode="visual">Visual Builder</button>` +
      `<button type="button" class="vb-mode-btn${mode === "yaml" ? " is-active" : ""}" data-ed-mode="yaml">YAML Source</button>` +
      `</div></div>` +
      `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">` +
      (canDelete
        ? `<button type="button" class="btn btn-ghost btn-sm" data-ed-delete style="color:var(--danger)"${busy ? " disabled" : ""}>${icon("trash")}<span>Delete</span></button>`
        : "") +
      `<button type="button" class="btn btn-outline btn-sm" data-ed-validate${busy ? " disabled" : ""}>${icon("check")}<span>Validate</span></button>` +
      `<button type="button" class="btn btn-teal btn-sm" data-ed-save${busy ? " disabled" : ""}>${busy ? spinner("spin-xs") : icon("save")}<span>Save blueprint</span></button>` +
      `</div></div>` +
      (statusHtml ? `<div>${statusHtml}</div>` : "") +
      (mode === "visual" ? visualHtml() : yamlHtml()) +
      `</main></div>`;
  }

  /* --------------------------------- actions -------------------------------- */

  async function currentYamlSource() {
    if (mode === "yaml") {
      const area = $("#vb-yaml-area");
      if (area) yamlText = area.value;
      return yamlText;
    }
    const res = await api("/api/templates/serialize", {
      method: "POST",
      body: { draft: toPayloadDraft(), validate: false },
    });
    yamlText = res.source || "";
    return yamlText;
  }

  async function switchMode(nextMode) {
    if (nextMode === mode) return;
    if (nextMode === "yaml") {
      try {
        await currentYamlSource();
      } catch (err) {
        toastError(err);
        return;
      }
    }
    mode = nextMode;
    render();
  }

  async function validateNow() {
    busy = true;
    status = null;
    render();
    try {
      const source = await currentYamlSource();
      const res = await api("/api/templates/validate", { method: "POST", body: { source } });
      status = { ok: true, message: `Valid! ${res.plan.files.length} files, ${res.plan.directories.length} folders ready.` };
      toast("Blueprint is valid", "success", { timeout: 2400 });
    } catch (err) {
      status = { ok: false, message: err.message || "Validation failed." };
      toastError(err);
    } finally {
      busy = false;
      render();
    }
  }

  async function saveNow() {
    busy = true;
    status = null;
    render();
    try {
      const source = await currentYamlSource();
      const overwrite = editingSource === "custom" && draft.id.trim() === editingExistingId;
      const res = await api("/api/templates", {
        method: "POST",
        body: { source, overwrite, format: "yaml" },
      });
      await M.refreshTemplates();
      editingExistingId = res.blueprint.id;
      editingSource = "custom";
      status = {
        ok: true,
        message: res.created ? `Saved new blueprint "${res.blueprint.id}".` : `Updated "${res.blueprint.id}".`,
      };
      toast(res.created ? "Blueprint created!" : "Blueprint updated!", "success", { timeout: 3000 });
    } catch (err) {
      status = { ok: false, message: err.message || "Could not save blueprint." };
      toastError(err);
    } finally {
      busy = false;
      render();
    }
  }

  async function deleteNow() {
    if (editingSource !== "custom" || !editingExistingId) return;
    const ok = await M.confirmDialog({
      title: `Delete "${editingExistingId}"?`,
      message: "This removes the custom blueprint YAML file from your templates folder.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      danger: true,
      icon: "trash",
    });
    if (!ok) return;
    try {
      await api(`/api/templates/${encodeURIComponent(editingExistingId)}`, { method: "DELETE" });
      await M.refreshTemplates();
      editingExistingId = null;
      editingSource = "new";
      draft = freshDraft();
      selectedKind = "file";
    selectedDirIndex = 0;
    selectedFileIndex = 0;
      status = { ok: true, message: "Blueprint removed." };
      toast("Blueprint deleted", "info", { timeout: 2400 });
    } catch (err) {
      toastError(err);
    }
    render();
  }

  async function loadTemplate(id) {
    try {
      const res = await api(`/api/templates/${encodeURIComponent(id)}`);
      loadBlueprintIntoDraft(res.blueprint);
      mode = "visual";
      render();
    } catch (err) {
      toastError(err);
    }
  }

  /* --------------------------------- events --------------------------------- */

  function openImportModal() {
    const html =
      `<button type="button" class="modal-close" data-close>${icon("x")}</button>` +
      `<div><div class="eyebrow">Plugin</div><h2 class="modal-title">Install blueprint plugin</h2>` +
      `<p class="modal-body" style="margin-top:6px">Drop a YAML/JSON file or folder into <code>${esc(state.templatesDirectory || "~/.memar/templates")}</code>, upload a file, or install from a URL or local path.</p></div>` +
      `<div class="field"><label class="field-label" for="imp-source">Local path, plugin folder, or URL</label>` +
      `<input id="imp-source" class="input mono" placeholder="https://raw.githubusercontent.com/.../blueprint.yaml"></div>` +
      `<div class="field"><label class="field-label" for="imp-file">Or choose a file from your computer</label>` +
      `<input id="imp-file" type="file" accept=".yaml,.yml,.json" class="input" style="padding:7px"></div>` +
      `<div class="modal-actions">` +
      `<button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>` +
      `<button type="button" class="btn btn-teal btn-sm" data-imp-go>${icon("download")}<span>Install plugin</span></button>` +
      `</div>`;

    const overlay = M.openOverlay({ className: "modal", label: "Install plugin", html, dismissable: true });
    overlay.modal.addEventListener("click", async (event) => {
      const btn = event.target.closest("button");
      if (!btn) return;
      if (btn.hasAttribute("data-close")) { overlay.close(false); return; }
      if (!btn.hasAttribute("data-imp-go")) return;
      const urlOrPath = (overlay.modal.querySelector("#imp-source")?.value || "").trim();
      const fileInput = overlay.modal.querySelector("#imp-file");
      const file = fileInput && fileInput.files && fileInput.files[0];
      try {
        let res;
        if (file) {
          const text = await file.text();
          res = await api("/api/templates", { method: "POST", body: { source: text, overwrite: true } });
        } else if (urlOrPath) {
          res = await api("/api/templates/install", { method: "POST", body: { source: urlOrPath, overwrite: true } });
        } else {
          toast("Enter a path/URL or choose a file.", "info");
          return;
        }
        await M.refreshTemplates();
        loadBlueprintIntoDraft(res.blueprint);
        mode = "visual";
        overlay.close(false);
        render();
        toast(`Installed "${res.blueprint.name}"`, "success", { timeout: 3000 });
      } catch (err) {
        toastError(err);
      }
    });
  }

  function onClick(event) {
    const target = event.target.closest("button");
    if (!target) return;

    if (target.hasAttribute("data-ed-snapshot")) {
      M.openFolderPicker(state.system?.paths?.projectsDirectory || "", async (dir) => {
        try {
          toast("Capturing folder structure…", "info", { timeout: 1800 });
          const res = await api("/api/templates/snapshot", { method: "POST", body: { dir, save: false } });
          editingExistingId = null;
          editingSource = "new";
          loadBlueprintIntoDraft(res.blueprint);
          editingExistingId = null;
          editingSource = "new";
          draft.idTouched = false;
          mode = "visual";
          status = { ok: true, message: `Captured ${res.fileCount} files from ${dir} — review and click Save blueprint.` };
          render();
        } catch (err) {
          toastError(err);
        }
      });
      return;
    }

    if (target.hasAttribute("data-ed-import")) {
      openImportModal();
      return;
    }

    const loadId = target.getAttribute("data-ed-load");
    if (loadId) {
      loadTemplate(loadId);
      return;
    }
    if (target.hasAttribute("data-ed-new")) {
      editingExistingId = null;
      editingSource = "new";
      draft = freshDraft();
      selectedKind = "file";
    selectedDirIndex = 0;
    selectedFileIndex = 0;
      mode = "visual";
      status = null;
      render();
      return;
    }
    const filter = target.getAttribute("data-ed-filter");
    if (filter) {
      listFilter = filter;
      render();
      return;
    }
    const nextMode = target.getAttribute("data-ed-mode");
    if (nextMode) {
      switchMode(nextMode);
      return;
    }
    const toolId = target.getAttribute("data-ed-tool");
    if (toolId) {
      if (draft.requires.includes(toolId)) draft.requires = draft.requires.filter((t) => t !== toolId);
      else draft.requires = [...draft.requires, toolId];
      render();
      return;
    }
    const fileIdx = target.getAttribute("data-ed-file");
    if (fileIdx !== null) {
      selectedFileIndex = Number(fileIdx);
      render();
      return;
    }
    const fmKind = target.getAttribute("data-fm-kind");
    if (fmKind) {
      selectedKind = fmKind;
      if (fmKind === "dir") selectedDirIndex = Number(target.getAttribute("data-fm-idx"));
      else selectedFileIndex = Number(target.getAttribute("data-fm-idx"));
      render();
      return;
    }
    if (target.hasAttribute("data-ed-add-dir")) {
      const base =
        selectedKind === "dir" && draft.directories[selectedDirIndex]?.path.trim()
          ? `${draft.directories[selectedDirIndex].path.trim().replace(/\/+$/, "")}/`
          : "";
      draft.directories.push({ path: `${base}folder-${draft.directories.length + 1}`, summary: "", when: "" });
      selectedKind = "dir";
      selectedDirIndex = draft.directories.length - 1;
      render();
      return;
    }
    const delDir = target.getAttribute("data-ed-del-dir");
    if (delDir !== null) {
      draft.directories.splice(Number(delDir), 1);
      selectedKind = "file";
      selectedKind = "file";
    selectedDirIndex = 0;
    selectedFileIndex = 0;
      render();
      return;
    }
    const insertTok = target.getAttribute("data-insert-token");
    if (insertTok && draft.files[selectedFileIndex]) {
      const area = $("#vb-file-content");
      if (area) {
        const start = area.selectionStart ?? area.value.length;
        const end = area.selectionEnd ?? start;
        const next = area.value.slice(0, start) + insertTok + area.value.slice(end);
        area.value = next;
        draft.files[selectedFileIndex].content = next;
        area.focus();
        area.setSelectionRange(start + insertTok.length, start + insertTok.length);
      }
      return;
    }
    if (target.hasAttribute("data-ed-add-file")) {
      const base =
        selectedKind === "dir" && draft.directories[selectedDirIndex]?.path.trim()
          ? `${draft.directories[selectedDirIndex].path.trim().replace(/\/+$/, "")}/`
          : "";
      draft.files.push({ path: `${base}file-${draft.files.length + 1}.txt`, summary: "", when: "", content: "" });
      selectedKind = "file";
      selectedFileIndex = draft.files.length - 1;
      render();
      return;
    }
    const delFile = target.getAttribute("data-ed-del-file");
    if (delFile !== null && draft.files.length > 1) {
      draft.files.splice(Number(delFile), 1);
      selectedFileIndex = Math.max(0, Math.min(selectedFileIndex, draft.files.length - 1));
      render();
      return;
    }
    const addPreset = target.getAttribute("data-add-var-preset");
    if (addPreset) {
      const preset = VAR_PRESETS.find((p) => p.id === addPreset);
      if (preset) {
        const base = preset.var.key;
        let key = base;
        let n = 2;
        while (draft.vars.some((v) => v.key === key)) { key = `${base}${n++}`; }
        draft.vars.push({ ...preset.var, key });
        render();
      }
      return;
    }
    const copyTok = target.getAttribute("data-copy-token");
    if (copyTok) {
      M.copyWithToast(copyTok, `Copied ${copyTok}`);
      return;
    }
    const varUp = target.getAttribute("data-ed-var-up");
    if (varUp !== null) {
      const idx = Number(varUp);
      if (idx > 0 && idx < draft.vars.length) {
        const item = draft.vars[idx];
        draft.vars.splice(idx, 1);
        draft.vars.splice(idx - 1, 0, item);
        render();
      }
      return;
    }
    const varDup = target.getAttribute("data-ed-var-dup");
    if (varDup !== null) {
      const idx = Number(varDup);
      const src = draft.vars[idx];
      if (src) {
        let key = `${src.key || "option"}_copy`;
        let n = 2;
        while (draft.vars.some((v) => v.key === key)) key = `${src.key || "option"}_${n++}`;
        draft.vars.splice(idx + 1, 0, { ...src, key, label: `${src.label || src.key} (copy)`, keyTouched: true });
        render();
      }
      return;
    }
    if (target.hasAttribute("data-ed-add-var")) {
      draft.vars.push({ key: `option_${draft.vars.length + 1}`, label: "", type: "string", default: "", description: "", placeholder: "", required: false, optionsText: "", keyTouched: false });
      render();
      return;
    }
    const delVar = target.getAttribute("data-ed-del-var");
    if (delVar !== null) {
      draft.vars.splice(Number(delVar), 1);
      render();
      return;
    }
    if (target.hasAttribute("data-ed-add-after")) {
      draft.after.push({ run: "", label: "", when: "", auto: true });
      render();
      return;
    }
    const delAfter = target.getAttribute("data-ed-del-after");
    if (delAfter !== null) {
      draft.after.splice(Number(delAfter), 1);
      render();
      return;
    }
    if (target.hasAttribute("data-ed-validate")) {
      validateNow();
      return;
    }
    if (target.hasAttribute("data-ed-save")) {
      saveNow();
      return;
    }
    if (target.hasAttribute("data-ed-delete")) {
      deleteNow();
    }
  }

  function onInput(event) {
    const t = event.target;
    if (t.id === "ed-search") {
      listSearch = t.value;
      const list = rootEl.querySelector(".vb-list");
      if (list) {
        const items = filteredList()
          .map((tpl) => {
            const active = editingExistingId === tpl.id;
            return (
              `<button type="button" class="bp-card${active ? " is-active" : ""}" data-ed-load="${esc(tpl.id)}">` +
              `<span class="bp-card-top"><span class="bp-name">${esc(tpl.name)}</span>` +
              `${tpl.source === "custom" ? `<span class="pill pill-teal">Custom</span>` : ""}</span>` +
              `<span class="bp-meta">${esc(tpl.language)} · ${tpl.fileCount} files</span>` +
              `</button>`
            );
          })
          .join("");
        list.innerHTML = items || `<div class="dim" style="padding:12px">No blueprints found.</div>`;
      }
      return;
    }
    if (t.id === "vb-name") {
      draft.name = t.value;
      if (!draft.idTouched) {
        draft.id = slugify(t.value);
        const idEl = $("#vb-id");
        if (idEl) idEl.value = draft.id;
      }
      return;
    }
    if (t.id === "vb-id") {
      draft.idTouched = true;
      draft.id = t.value;
      return;
    }
    if (t.id === "vb-cat") { draft.category = t.value; return; }
    if (t.id === "vb-lang") { draft.language = t.value; return; }
    if (t.id === "vb-runtime") { draft.runtime = t.value; return; }
    if (t.id === "vb-tags") { draft.tags = t.value; return; }
    if (t.id === "vb-desc") { draft.description = t.value; return; }
    if (t.id === "vb-file-path" && draft.files[selectedFileIndex]) {
      draft.files[selectedFileIndex].path = t.value;
      const item = rootEl.querySelector(`[data-fm-kind="file"][data-fm-idx="${selectedFileIndex}"] .fm-name`);
      if (item) item.textContent = t.value || "(unnamed)";
      return;
    }
    if (t.id === "vb-file-summary" && draft.files[selectedFileIndex]) { draft.files[selectedFileIndex].summary = t.value; return; }
    if (t.id === "vb-file-when" && draft.files[selectedFileIndex]) { draft.files[selectedFileIndex].when = t.value; return; }
    if (t.id === "vb-file-content" && draft.files[selectedFileIndex]) { draft.files[selectedFileIndex].content = t.value; return; }
    if (t.id === "vb-yaml-area") { yamlText = t.value; return; }

    const dField = t.getAttribute("data-d-field");
    if (dField) {
      const idx = Number(t.getAttribute("data-d-idx"));
      if (draft.directories[idx]) {
        draft.directories[idx][dField] = t.value;
        if (dField === "path") {
          const row = rootEl.querySelector(`[data-fm-kind="dir"][data-fm-idx="${idx}"] .fm-name`);
          if (row) row.textContent = t.value || "(unnamed)";
        }
      }
      return;
    }
    const vField = t.getAttribute("data-v-field");
    if (vField) {
      const idx = Number(t.getAttribute("data-v-idx"));
      const item = draft.vars[idx];
      if (item) {
        if (vField === "key") {
          item.keyTouched = true;
          item.key = t.value;
        } else if (vField === "label") {
          item.label = t.value;
          if (!item.keyTouched) {
            const nextKey = camelKey(t.value);
            if (nextKey) {
              item.key = nextKey;
              const keyInput = rootEl.querySelector(`[data-v-field="key"][data-v-idx="${idx}"]`);
              if (keyInput) keyInput.value = nextKey;
            }
          }
        } else if (vField === "required") {
          item.required = Boolean(t.checked);
        } else if (vField === "default" && item.type === "boolean") {
          item.default = t.value === "true";
        } else {
          item[vField] = t.value;
        }
        const tokBtn = rootEl.querySelector(`[data-var-idx="${idx}"] [data-copy-token]`);
        if (tokBtn && (vField === "key" || vField === "label")) {
          const shownKey = String(item.key || "").trim() || "var";
          tokBtn.textContent = `{{${shownKey}}}`;
          tokBtn.setAttribute("data-copy-token", `{{${shownKey}}}`);
        }
        const card = rootEl.querySelector(`[data-var-idx="${idx}"]`);
        if (card && (vField === "key" || vField === "label")) {
          const issue = varKeyIssue(item, idx);
          card.classList.toggle("has-issue", Boolean(issue));
          let errEl = card.querySelector(".vb-var-err");
          if (issue) {
            if (!errEl) {
              errEl = document.createElement("span");
              errEl.className = "vb-var-err";
              card.querySelector(".vb-var-badges")?.appendChild(errEl);
            }
            errEl.textContent = issue;
          } else if (errEl) {
            errEl.remove();
          }
        }
        if (vField === "optionsText" && item.type === "select") {
          const sel = rootEl.querySelector(`select[data-v-field="default"][data-v-idx="${idx}"]`);
          if (sel) {
            const opts = parseSelectOpts(t.value);
            const list = opts.length ? opts : ["default"];
            sel.innerHTML = list.map((o) => `<option value="${esc(o)}"${String(item.default) === o ? " selected" : ""}>${esc(o)}</option>`).join("");
            if (!list.includes(String(item.default))) item.default = list[0];
          }
        }
      }
      return;
    }
    const aField = t.getAttribute("data-a-field");
    if (aField) {
      const idx = Number(t.getAttribute("data-a-idx"));
      if (draft.after[idx]) {
        draft.after[idx][aField] = aField === "auto" ? t.checked : t.value;
      }
    }
  }

  function onChange(event) {
    const t = event.target;
    const vField = t.getAttribute("data-v-field");
    if (vField === "type") {
      const idx = Number(t.getAttribute("data-v-idx"));
      if (draft.vars[idx]) {
        draft.vars[idx].type = t.value;
        draft.vars[idx].default = t.value === "boolean" ? false : t.value === "select" ? parseSelectOpts(draft.vars[idx].optionsText)[0] || "default" : "";
        render();
      }
      return;
    }
    if (vField === "required") {
      const idx = Number(t.getAttribute("data-v-idx"));
      if (draft.vars[idx]) draft.vars[idx].required = Boolean(t.checked);
      return;
    }
    const aField = t.getAttribute("data-a-field");
    if (aField === "auto") {
      const idx = Number(t.getAttribute("data-a-idx"));
      if (draft.after[idx]) draft.after[idx].auto = t.checked;
    }
  }

  async function mount(root, ctx) {
    rootEl = root;
    root.addEventListener("click", onClick, { signal: ctx.signal });
    root.addEventListener("input", onInput, { signal: ctx.signal });
    root.addEventListener("change", onChange, { signal: ctx.signal });
    render();
  }

  M.resetEditor = function () {
    status = null;
  };
  M.startNewBlueprint = function () {
    editingExistingId = null;
    editingSource = "new";
    draft = freshDraft();
    selectedKind = "file";
    selectedDirIndex = 0;
    selectedFileIndex = 0;
    mode = "visual";
    status = null;
    if (window.location.hash !== "#/blueprints") {
      window.location.hash = "#/blueprints";
    } else {
      render();
    }
  };
  M.focusEditorSearch = function () {
    const input = $("#ed-search");
    if (input) input.focus();
  };
  M.views.blueprints = { mount };
})();
