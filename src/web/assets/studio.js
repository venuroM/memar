/* Memar Studio — Single-purpose 3-step Create wizard.
 * Step 1: Choose blueprint   Step 2: Configure   Step 3: Preview & Create
 */
(function () {
  "use strict";

  const M = window.Memar;
  const { $, esc, icon, api, toast, toastError, state, fmtBytes, plural, renderTree, pickDefaultFile, spinner } = M;

  let rootEl = null;
  let step = 1; // 1 | 2 | 3
  let search = "";
  let filter = "all";
  let selectedId = null;
  let blueprint = null;
  let preview = null;
  let selectedFile = null;
  let collapsed = new Set();
  let toolchains = [];
  let creating = false;
  let form = { name: "", parentDir: "", overrides: {}, into: false, force: false };

  function defaultInfo() {
    return state.system?.state?.defaultInfo || null;
  }

  function initDefaults() {
    const info = defaultInfo();
    const list = state.templates || [];
    if (!selectedId || !list.some((t) => t.id === selectedId)) {
      selectedId = (info && list.some((t) => t.id === info.blueprintId) ? info.blueprintId : list[0]?.id) || null;
    }
    if (!form.parentDir) {
      form.parentDir = state.system?.paths?.projectsDirectory || state.system?.paths?.home || "";
    }
  }

  function filteredTemplates() {
    const q = search.trim().toLowerCase();
    return (state.templates || []).filter((t) => {
      if (filter === "builtin" && t.source !== "builtin") return false;
      if (filter === "custom" && t.source !== "custom") return false;
      if (filter.startsWith("lang:") && t.language !== filter.slice(5)) return false;
      if (!q) return true;
      return [t.id, t.name, t.language, t.runtime || "", t.category, t.description].join(" ").toLowerCase().includes(q);
    });
  }

  function stepperHtml() {
    const items = [
      [1, "Choose blueprint"],
      [2, "Configure"],
      [3, "Preview & create"],
    ];
    return (
      `<div class="stepper" role="navigation" aria-label="Steps">` +
      items
        .map(([n, label], i) => {
          const cls = n === step ? "is-active" : n < step ? "is-done" : "";
          const sep = i < items.length - 1 ? `<span class="step-sep"></span>` : "";
          return (
            `<button type="button" class="step-pill ${cls}" data-goto-step="${n}"${n > 1 && !selectedId ? " disabled" : ""}>` +
            `<span class="step-num">${n < step ? "✓" : n}</span><span>${esc(label)}</span></button>${sep}`
          );
        })
        .join("") +
      `</div>`
    );
  }

  /* -------------------------------- Step 1 -------------------------------- */

  function step1Html() {
    const info = defaultInfo();
    const items = filteredTemplates();
    const tiles = items
      .map((t) => {
        const isSel = t.id === selectedId;
        const isDef = info && info.blueprintId === t.id;
        return (
          `<button type="button" class="bp-tile${isSel ? " is-selected" : ""}" data-pick-bp="${esc(t.id)}">` +
          `<div class="bp-tile-top">` +
          `<span class="bp-tile-name">${esc(t.name)}</span>` +
          (isDef
            ? `<span class="pill pill-teal">${info.source === "pinned" ? "★ Default" : "★ Usual"}</span>`
            : t.source === "custom"
              ? `<span class="pill pill-ghost">Custom</span>`
              : "") +
          `</div>` +
          `<div class="bp-tile-desc">${esc(t.description)}</div>` +
          `<div class="bp-tile-meta">` +
          `<span class="pill pill-ghost">${esc(t.language)}</span>` +
          (t.runtime ? `<span>${esc(t.runtime)}</span>` : "") +
          `<span>${t.fileCount} files</span>` +
          `</div></button>`
        );
      })
      .join("");

    const def = info ? (state.templates || []).find((t) => t.id === info.blueprintId) : null;
    const quickBar = def
      ? `<div class="quickstart-bar">` +
        `<div class="quickstart-meta"><span class="quickstart-icon">${icon("sparkle")}</span>` +
        `<div><div class="quickstart-title">Quick start: ${esc(def.name)}</div>` +
        `<div class="quickstart-sub">${info.source === "pinned" ? "Your pinned default blueprint" : `Your most-used blueprint (${info.count} builds)`}</div></div></div>` +
        `<button type="button" class="btn btn-teal btn-sm" data-quickstart="${esc(def.id)}">Use ${esc(def.name)} →</button>` +
        `</div>`
      : "";

    const langs = [...new Set((state.templates || []).map((t) => t.language).filter(Boolean))].slice(0, 6);
    const langChips = langs
      .map((lang) => `<button type="button" class="chip${filter === `lang:${lang}` ? " is-active" : ""}" data-filter="lang:${esc(lang)}">${esc(lang)}</button>`)
      .join("");

    const recent = (state.system?.state?.recentProjects || []).slice(0, 4);
    const recentHtml = recent.length
      ? `<section class="recent-strip">` +
        `<div class="recent-head">Recent projects</div>` +
        `<div class="recent-grid">` +
        recent
          .map(
            (proj) =>
              `<div class="recent-item">` +
              `<div class="recent-main"><div class="recent-name">${esc(proj.name)}</div><div class="recent-path mono" title="${esc(proj.targetDir)}">${esc(proj.targetDir)}</div></div>` +
              `<div class="recent-actions">` +
              `<button type="button" class="btn-icon" data-recent-folder="${esc(proj.targetDir)}" title="Open folder">${icon("folder")}</button>` +
              `<button type="button" class="btn-icon" data-recent-editor="${esc(proj.targetDir)}" title="Open in editor">${icon("external")}</button>` +
              `</div></div>`,
          )
          .join("") +
        `</div></section>`
      : "";

    return (
      quickBar +
      `<div class="studio-toolbar">` +
      `<div class="search-bar">${icon("search")}<input id="st-search" class="input" type="search" value="${esc(search)}" placeholder="Search blueprints (React, Rust, Flutter…)"></div>` +
      `<div class="filter-row">` +
      `<button type="button" class="chip${filter === "all" ? " is-active" : ""}" data-filter="all">All</button>` +
      `<button type="button" class="chip${filter === "custom" ? " is-active" : ""}" data-filter="custom">Custom</button>` +
      langChips +
      `<a class="btn btn-outline btn-sm" href="#/blueprints">${icon("plus")}<span>New</span></a>` +
      `</div></div>` +
      `<div class="bp-grid">${tiles || `<div class="dim">No blueprints match your search.</div>`}</div>` +
      recentHtml
    );
  }

  /* -------------------------------- Step 2 -------------------------------- */

  function step2Html() {
    if (!blueprint) return `<div class="peek-placeholder">${spinner()}<span>Loading blueprint…</span></div>`;
    const toolPills = toolchains
      .map((tool) =>
        tool.installed
          ? `<span class="pill pill-teal">${icon("check")} ${esc(tool.name)}${tool.version ? ` ${esc(tool.version)}` : ""}</span>`
          : `<span class="pill pill-gold">${icon("alert")} ${esc(tool.name)} missing</span>`,
      )
      .join("");

    const varsHtml = (blueprint.vars || [])
      .map((v) => {
        const val = Object.prototype.hasOwnProperty.call(form.overrides, v.key) ? form.overrides[v.key] : v.default;
        if (v.type === "boolean") {
          return `<label class="check-row"><input type="checkbox" data-var="${esc(v.key)}" data-vtype="boolean"${val ? " checked" : ""}><span>${esc(v.label)}${v.description ? ` — <span class="dim">${esc(v.description)}</span>` : ""}</span></label>`;
        }
        if (v.type === "select") {
          const opts = (v.options || [])
            .map((o) => `<option value="${esc(o.value)}"${String(val) === o.value ? " selected" : ""}>${esc(o.label)}</option>`)
            .join("");
          return `<div class="field"><label class="field-label">${esc(v.label)}${v.required ? " *" : ""}</label><select class="select" data-var="${esc(v.key)}" data-vtype="select">${opts}</select>${v.description ? `<div class="field-help">${esc(v.description)}</div>` : ""}</div>`;
        }
        if (v.type === "text") {
          return (
            `<div class="field"><label class="field-label">${esc(v.label)}${v.required ? " *" : ""}</label>` +
            `<textarea class="textarea textarea-sm" data-var="${esc(v.key)}" data-vtype="string" placeholder="${esc(v.placeholder || "")}">${esc(String(val ?? ""))}</textarea>` +
            (v.description ? `<div class="field-help">${esc(v.description)}</div>` : "") +
            `</div>`
          );
        }
        return (
          `<div class="field"><label class="field-label">${esc(v.label)}${v.required ? " *" : ""}</label>` +
          `<input class="input" data-var="${esc(v.key)}" data-vtype="string" value="${esc(String(val ?? ""))}" placeholder="${esc(v.placeholder || "")}">` +
          (v.description ? `<div class="field-help">${esc(v.description)}</div>` : "") +
          `</div>`
        );
      })
      .join("");

    return (
      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">${esc(blueprint.name)}</div><div class="card-sub">${esc(blueprint.description)}</div></div>` +
      `<div class="filter-row">${toolPills}</div></div>` +
      `<div class="card-body">` +
      `<div class="grid-2">` +
      `<div class="field"><label class="field-label" for="st-name">Project name</label>` +
      `<input id="st-name" class="input" value="${esc(form.name)}" placeholder="my-awesome-app" autofocus>` +
      `<div class="field-help">Used for the folder name and template variables.</div></div>` +
      `<div class="field"><label class="field-label" for="st-parent">Location</label>` +
      `<div class="input-row"><input id="st-parent" class="input mono" value="${esc(form.parentDir)}">` +
      `<button type="button" class="btn btn-outline" data-browse>Browse</button></div>` +
      `<div class="field-help">Where the new project folder will be created.</div></div>` +
      `</div>` +
      `<div class="path-preview"><span class="path-preview-label">Target</span>` +
      `<code id="st-target-preview">${esc(M.joinDisplay(form.parentDir, form.name.trim() || "my-app"))}</code></div>` +
      (varsHtml ? `<div class="card-title" style="margin-top:6px">Options</div>${varsHtml}` : "") +
      `<label class="check-row"><input type="checkbox" id="st-into"${form.into ? " checked" : ""}><span>Allow creating into an existing folder (skip existing files)</span></label>` +
      `</div></section>` +
      `<div class="wizard-footer">` +
      `<button type="button" class="btn btn-outline" data-goto-step="1">Back</button>` +
      `<button type="button" class="btn btn-teal btn-lg" data-next-step="3"${!form.name.trim() ? " disabled" : ""}><span>Preview project</span></button>` +
      `</div>`
    );
  }

  /* -------------------------------- Step 3 -------------------------------- */

  function step3Html() {
    if (!preview) return `<div class="peek-placeholder">${spinner()}<span>Preparing preview…</span></div>`;
    const file = preview.plan.files.find((f) => f.path === selectedFile) || preview.plan.files[0];
    const allLines = file ? file.content.split("\n") : [];
    const maxLines = 300;
    const shownLines = allLines.slice(0, maxLines);
    const codeLines = shownLines
      .map((line, i) => `<div class="code-line"><span class="code-ln">${i + 1}</span><span class="code-txt">${esc(line)}</span></div>`)
      .join("");
    const truncNote =
      allLines.length > maxLines
        ? `<div class="code-trunc">Showing first ${maxLines} of ${allLines.length} lines — copy or create the project to view the full file.</div>`
        : "";

    return (
      `<div class="notice is-ok">${icon("check")}<div>Creating <strong>${esc(preview.name)}</strong> inside <code>${esc(form.parentDir)}</code> — ${preview.plan.files.length} files, ${preview.plan.directories.length} folders (${fmtBytes(preview.plan.totalBytes)}).</div></div>` +
      `<div class="preview-split">` +
      `<section class="card"><div class="card-head"><span class="card-title">Files</span></div><div class="tree-box">${renderTree(preview.tree, { selected: file?.path, collapsed })}</div></section>` +
      `<section class="card"><div class="card-head"><span class="card-title mono">${esc(file?.path || "—")}</span>` +
      `<div style="display:flex;align-items:center;gap:8px"><span class="pill pill-ghost">${file ? fmtBytes(file.bytes) : ""}</span>` +
      `<button type="button" class="btn btn-ghost btn-sm" data-copy-file>${icon("copy")}<span>Copy</span></button></div></div>` +
      `<div class="code-view">${codeLines}${truncNote}</div></section>` +
      `</div>` +
      `<div class="wizard-footer">` +
      `<button type="button" class="btn btn-outline" data-goto-step="2">Back</button>` +
      `<button type="button" class="btn btn-teal btn-lg" data-create${creating ? " disabled" : ""}>${creating ? spinner("spin-xs") : icon("check")}<span>${creating ? "Creating…" : "Create project"}</span></button>` +
      `</div>`
    );
  }

  function render() {
    if (!rootEl || !rootEl.isConnected) return;
    const body = step === 1 ? step1Html() : step === 2 ? step2Html() : step3Html();
    rootEl.innerHTML =
      `<div class="page page-wide">` +
      `<header class="page-head">` +
      `<div><div class="eyebrow">Create</div><h1 class="page-title">${step === 1 ? "Choose a blueprint" : step === 2 ? "Configure your project" : "Review & create"}</h1></div>` +
      stepperHtml() +
      `</header>` +
      body +
      `</div>`;
  }

  /* -------------------------------- Actions ------------------------------- */

  let bpLoadSeq = 0;
  let previewLoadSeq = 0;
  let pendingOpenStep2 = false;

  function selectBlueprint(id) {
    if (selectedId !== id) {
      selectedId = id;
      blueprint = null;
      toolchains = [];
      preview = null;
      form.overrides = {};
    }
  }

  async function loadBlueprintData(id) {
    const seq = ++bpLoadSeq;
    try {
      const [detail, tc] = await Promise.all([
        api(`/api/templates/${encodeURIComponent(id)}`),
        api(`/api/toolchains/check?blueprint=${encodeURIComponent(id)}`),
      ]);
      if (seq !== bpLoadSeq) return;
      blueprint = detail.blueprint;
      toolchains = tc.toolchains || [];
    } catch (err) {
      if (seq !== bpLoadSeq) return;
      toastError(err);
    }
  }

  async function loadPreview() {
    const seq = ++previewLoadSeq;
    try {
      const res = await api("/api/preview", {
        method: "POST",
        body: { blueprint: selectedId, name: form.name.trim(), overrides: form.overrides },
      });
      if (seq !== previewLoadSeq) return;
      preview = res;
      selectedFile = pickDefaultFile(preview.plan.files);
    } catch (err) {
      if (seq !== previewLoadSeq) return;
      toastError(err);
      step = 2;
    }
  }

  async function goToStep(next) {
    if (next === 2 && selectedId) {
      step = 2;
      render();
      await loadBlueprintData(selectedId);
      render();
      return;
    }
    if (next === 3) {
      if (!form.name.trim()) { toast("Enter a project name first.", "info"); return; }
      step = 3;
      preview = null;
      render();
      await loadPreview();
      render();
      return;
    }
    step = next;
    render();
  }

  async function createNow() {
    if (creating) return;
    creating = true;
    render();
    try {
      const data = await api("/api/create", {
        method: "POST",
        body: {
          blueprint: selectedId,
          parentDir: form.parentDir,
          name: form.name.trim(),
          overrides: form.overrides,
          into: form.into,
          force: form.force,
        },
      });
      await M.refreshSystem();
      openResultModal(data);
    } catch (err) {
      toastError(err);
    } finally {
      creating = false;
      render();
    }
  }

  function openResultModal(data) {
    const project = data.project;
    const result = data.result;
    const detectedEditors = (state.system?.editors?.detected || []).filter((e) => !e.terminal);
    const selectedEditorId = state.system?.editors?.selected?.id;
    const primaryEditor = detectedEditors.find((e) => e.id === selectedEditorId) || detectedEditors[0] || null;
    const otherEditors = detectedEditors.filter((e) => !primaryEditor || e.id !== primaryEditor.id).slice(0, 2);
    const agent = data.suggestedAgent;
    const afterSteps = data.afterSteps || [];
    const autoCommands = afterSteps.filter((s) => s.auto).map((s) => s.command);

    const missingTools = (data.toolchains || []).filter((t) => !t.installed);
    const skippedCount = (result.skipped || []).length;

    const primaryActionHtml = primaryEditor
      ? `<button type="button" class="btn btn-teal btn-sm" data-open-editor="${esc(primaryEditor.id)}">${icon("external")}<span>Open in ${esc(primaryEditor.name)}</span></button>`
      : agent
        ? `<button type="button" class="btn btn-teal btn-sm" data-launch-agent="${esc(agent.id)}">${icon("terminal")}<span>Launch ${esc(agent.name)}</span></button>`
        : `<button type="button" class="btn btn-teal btn-sm" data-open-folder>${icon("folder")}<span>Open folder</span></button>`;

    const secondaryActionsHtml =
      otherEditors
        .map((e) => `<button type="button" class="btn btn-outline btn-sm" data-open-editor="${esc(e.id)}" title="Open in ${esc(e.name)}">${esc(e.name)}</button>`)
        .join("") +
      (agent && primaryEditor
        ? `<button type="button" class="btn btn-outline btn-sm" data-launch-agent="${esc(agent.id)}">${icon("terminal")}<span>${esc(agent.name)}</span></button>`
        : "") +
      (primaryEditor || agent
        ? `<button type="button" class="btn btn-ghost btn-sm" data-open-folder>${icon("folder")}<span>Folder</span></button>`
        : "");

    const html =
      `<button type="button" class="modal-close" data-close aria-label="Close">${icon("x")}</button>` +
      `<div class="result-hero">` +
      `<div class="result-check">${icon("check")}</div>` +
      `<div class="result-head-copy">` +
      `<div class="result-eyebrow-row"><span class="eyebrow">Project ready</span>${project.blueprint?.name ? `<span class="pill pill-ghost">${esc(project.blueprint.name)}</span>` : ""}</div>` +
      `<h2 class="result-title">${esc(project.name)}</h2>` +
      `<button type="button" class="result-path-btn" data-copy-path title="Copy full path"><span class="mono">${esc(project.displayPath)}</span>${icon("copy")}</button>` +
      `</div></div>` +
      `<div class="stat-grid">` +
      `<div class="stat"><span class="stat-num">${result.created.length}</span><span class="stat-label">${skippedCount ? `Files (${skippedCount} kept)` : "Files created"}</span></div>` +
      `<div class="stat"><span class="stat-num">${result.directories.length}</span><span class="stat-label">Folders</span></div>` +
      `<div class="stat"><span class="stat-num">${fmtBytes(result.bytes)}</span><span class="stat-label">Total size</span></div>` +
      `<div class="stat"><span class="stat-num">${result.durationMs} ms</span><span class="stat-label">Elapsed</span></div>` +
      `</div>` +
      (missingTools.length
        ? `<div class="notice is-warn">${icon("alert")}<div class="grow">Missing toolchain${missingTools.length > 1 ? "s" : ""}: <strong>${missingTools.map((t) => esc(t.name)).join(", ")}</strong>. Open <strong>Tools</strong> to install from official sources.</div></div>`
        : "") +
      (data.usage?.shouldSuggestDefault
        ? `<div class="notice is-ok">${icon("sparkle")}<div class="grow">You've built ${data.usage.count} projects with <strong>${esc(project.blueprint.name)}</strong>. Pin it as your default?</div>` +
          `<button type="button" class="btn btn-teal btn-sm" data-pin-default="${esc(project.blueprint.id)}">Set default</button></div>`
        : "") +
      (afterSteps.length
        ? `<div class="result-section"><div class="result-section-head"><span class="field-label">Next steps</span>` +
          (autoCommands.length ? `<button type="button" class="btn btn-soft btn-sm" data-run-all>${icon("play")}<span>Run setup (${autoCommands.length})</span></button>` : "") +
          `</div><div class="after-list">` +
          afterSteps
            .map((s) => {
              const badge = s.longRunning
                ? `<span class="pill pill-ghost">dev server</span>`
                : !s.available
                  ? `<span class="pill pill-gold">tool missing</span>`
                  : "";
              const runBtn = s.longRunning
                ? ""
                : `<button type="button" class="after-act" data-run-cmd="${esc(s.command)}" title="Run command">${icon("play")}<span>Run</span></button>`;
              return `<div class="after-row"><span class="after-prompt" aria-hidden="true">$</span><code title="${esc(s.command)}">${esc(s.command)}</code>${badge}<div class="after-btns"><button type="button" class="after-act is-icon" data-copy-cmd="${esc(s.command)}" title="Copy command">${icon("copy")}</button>${runBtn}</div></div>`;
            })
            .join("") +
          `</div><div id="res-cmd-out" class="cmd-output" hidden></div></div>`
        : "") +
      `<div class="result-actions">` +
      `<div class="result-open-group">${primaryActionHtml}${secondaryActionsHtml}</div>` +
      `<button type="button" class="btn btn-soft btn-sm" data-close>${icon("plus")}<span>New project</span></button>` +
      `</div>`;

    const overlay = M.openOverlay({
      className: "modal-result",
      label: "Project created",
      html,
      dismissable: true,
      onClose: () => {
        form.name = "";
        form.overrides = {};
        step = 1;
        render();
      },
    });

    let cmdBusy = false;
    const setCmdButtonsDisabled = (disabled) => {
      overlay.modal.querySelectorAll("[data-run-all], [data-run-cmd]").forEach((el) => {
        el.disabled = disabled;
      });
    };

    const runInModal = async (cmds) => {
      if (cmdBusy || !cmds.length) return;
      cmdBusy = true;
      setCmdButtonsDisabled(true);
      const out = overlay.modal.querySelector("#res-cmd-out");
      if (out) { out.hidden = false; out.innerHTML = `<div class="peek-placeholder">${spinner("spin-xs")}<span>Running…</span></div>`; }
      try {
        const res = await api("/api/run-commands", { method: "POST", body: { dir: project.targetDir, commands: cmds, stopOnError: true } });
        if (out) {
          out.innerHTML = (res.results || [])
            .map((r) => `<div class="cmd-out-item is-${r.ok ? "ok" : "err"}"><div class="cmd-out-head"><code>${esc(r.command)}</code><span>${r.ok ? `✓ ${r.durationMs}ms` : `✗ exit ${r.exitCode}`}</span></div>${(r.stdout || r.stderr) ? `<pre class="cmd-out-pre">${esc((r.stdout + r.stderr).trim().slice(0, 3000))}</pre>` : ""}</div>`)
            .join("");
        }
      } catch (err) {
        if (out) out.innerHTML = `<div class="cmd-out-item is-err"><div class="cmd-out-head"><code>Error</code><span>failed</span></div><pre class="cmd-out-pre">${esc(err.message || String(err))}</pre></div>`;
        toastError(err);
      } finally {
        cmdBusy = false;
        setCmdButtonsDisabled(false);
      }
    };

    overlay.modal.addEventListener("click", async (event) => {
      const btn = event.target.closest("button");
      if (!btn) return;
      if (btn.hasAttribute("data-close")) { overlay.close(false); return; }
      if (btn.hasAttribute("data-copy-path")) { M.copyWithToast(project.targetDir, "Copied project path"); return; }
      const copyCmd = btn.getAttribute("data-copy-cmd");
      if (copyCmd) { M.copyWithToast(copyCmd, "Copied command"); return; }
      if (btn.hasAttribute("data-open-folder")) { api("/api/open-folder", { method: "POST", body: { dir: project.targetDir } }).catch(toastError); return; }
      const edId = btn.getAttribute("data-open-editor");
      if (edId) {
        api("/api/editors/open", { method: "POST", body: { dir: project.targetDir, editor: edId } })
          .then((r) => toast(`Opening in ${r.editor.name}`, "success"))
          .catch(toastError);
        return;
      }
      const agId = btn.getAttribute("data-launch-agent");
      if (agId) {
        api("/api/agents/launch", { method: "POST", body: { dir: project.targetDir, agent: agId } })
          .then((r) => toast(`Launching ${r.agent.name}`, "success"))
          .catch(toastError);
        return;
      }
      const cmd = btn.getAttribute("data-run-cmd");
      if (cmd) { runInModal([cmd]); return; }
      if (btn.hasAttribute("data-run-all")) { runInModal(autoCommands); return; }
      const pinId = btn.getAttribute("data-pin-default");
      if (pinId) {
        api("/api/state/default", { method: "POST", body: { action: "set", blueprintId: pinId } })
          .then(() => M.refreshSystem())
          .then(() => { toast("Default blueprint saved", "success"); btn.closest(".notice")?.remove(); })
          .catch(toastError);
      }
    });
  }

  /* -------------------------------- Events -------------------------------- */

  function onClick(event) {
    const btn = event.target.closest("button");
    if (!btn) return;
    const recentFolder = btn.getAttribute("data-recent-folder");
    if (recentFolder) {
      api("/api/open-folder", { method: "POST", body: { dir: recentFolder } }).catch(toastError);
      return;
    }
    const recentEditor = btn.getAttribute("data-recent-editor");
    if (recentEditor) {
      api("/api/editors/open", { method: "POST", body: { dir: recentEditor } })
        .then((r) => toast(`Opening in ${r.editor.name}`, "success"))
        .catch(toastError);
      return;
    }
    const qs = btn.getAttribute("data-quickstart");
    if (qs) { selectBlueprint(qs); goToStep(2); return; }
    if (btn.hasAttribute("data-copy-file") && preview) {
      const file = preview.plan.files.find((f) => f.path === selectedFile) || preview.plan.files[0];
      if (file) M.copyWithToast(file.content, `Copied ${file.path}`);
      return;
    }
    const pick = btn.getAttribute("data-pick-bp");
    if (pick) { selectBlueprint(pick); goToStep(2); return; }
    const flt = btn.getAttribute("data-filter");
    if (flt) { filter = flt; render(); return; }
    const next = btn.getAttribute("data-next-step");
    if (next) { goToStep(Number(next)); return; }
    const go = btn.getAttribute("data-goto-step");
    if (go) { goToStep(Number(go)); return; }
    if (btn.hasAttribute("data-browse")) {
      M.openFolderPicker(form.parentDir, (dir) => { form.parentDir = dir; render(); });
      return;
    }
    const dir = btn.getAttribute("data-tree-dir");
    if (dir !== null) {
      if (collapsed.has(dir)) collapsed.delete(dir);
      else collapsed.add(dir);
      render();
      return;
    }
    const file = btn.getAttribute("data-tree-file");
    if (file !== null) { selectedFile = file; render(); return; }
    if (btn.hasAttribute("data-create")) { createNow(); }
  }

  function onInput(event) {
    const t = event.target;
    if (t.id === "st-search") {
      search = t.value;
      const grid = rootEl.querySelector(".bp-grid");
      if (grid) {
        const info = defaultInfo();
        grid.innerHTML = filteredTemplates()
          .map((bp) => {
            const isSel = bp.id === selectedId;
            const isDef = info && info.blueprintId === bp.id;
            return (
              `<button type="button" class="bp-tile${isSel ? " is-selected" : ""}" data-pick-bp="${esc(bp.id)}">` +
              `<div class="bp-tile-top"><span class="bp-tile-name">${esc(bp.name)}</span>` +
              (isDef ? `<span class="pill pill-teal">${info.source === "pinned" ? "★ Default" : "★ Usual"}</span>` : bp.source === "custom" ? `<span class="pill pill-ghost">Custom</span>` : "") +
              `</div><div class="bp-tile-desc">${esc(bp.description)}</div>` +
              `<div class="bp-tile-meta"><span class="pill pill-ghost">${esc(bp.language)}</span>${bp.runtime ? `<span>${esc(bp.runtime)}</span>` : ""}<span>${bp.fileCount} files</span></div></button>`
            );
          })
          .join("") || `<div class="dim">No blueprints match your search.</div>`;
      }
      return;
    }
    if (t.id === "st-name") {
      form.name = t.value;
      const nextBtn = rootEl.querySelector("[data-next-step='3']");
      if (nextBtn) nextBtn.disabled = !form.name.trim();
      const targetEl = rootEl.querySelector("#st-target-preview");
      if (targetEl) targetEl.textContent = M.joinDisplay(form.parentDir, form.name.trim() || "my-app");
      return;
    }
    if (t.id === "st-parent") {
      form.parentDir = t.value;
      const targetEl = rootEl.querySelector("#st-target-preview");
      if (targetEl) targetEl.textContent = M.joinDisplay(form.parentDir, form.name.trim() || "my-app");
      return;
    }
    const varKey = t.getAttribute("data-var");
    if (varKey && t.getAttribute("data-vtype") === "string") {
      form.overrides[varKey] = t.value;
    }
  }

  function onChange(event) {
    const t = event.target;
    if (t.id === "st-into") { form.into = t.checked; return; }
    const varKey = t.getAttribute("data-var");
    if (!varKey) return;
    const type = t.getAttribute("data-vtype");
    if (type === "boolean") form.overrides[varKey] = t.checked;
    else if (type === "select") form.overrides[varKey] = t.value;
  }

  function onKeydown(event) {
    if (event.key === "Enter" && step === 2 && event.target && (event.target.id === "st-name" || event.target.id === "st-parent")) {
      event.preventDefault();
      goToStep(3);
    }
  }

  async function mount(root, ctx) {
    rootEl = root;
    root.addEventListener("click", onClick, { signal: ctx.signal });
    root.addEventListener("input", onInput, { signal: ctx.signal });
    root.addEventListener("change", onChange, { signal: ctx.signal });
    root.addEventListener("keydown", onKeydown, { signal: ctx.signal });
    initDefaults();
    if (pendingOpenStep2 && selectedId) {
      pendingOpenStep2 = false;
      await goToStep(2);
    } else {
      render();
    }
  }

  M.initStudioDefaults = initDefaults;
  M.focusStudioSearch = () => { const el = $("#st-search"); if (el) el.focus(); };
  M.openStudioBlueprint = (id) => {
    if (!id) return;
    selectBlueprint(id);
    if (window.location.hash !== "#/studio") {
      pendingOpenStep2 = true;
      window.location.hash = "#/studio";
    } else {
      goToStep(2);
    }
  };
  M.views.studio = { mount };
})();
