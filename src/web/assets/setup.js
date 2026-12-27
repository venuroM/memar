/* Memar Studio — Settings page: clean preferences, editors, coding agents & PATH. */
(function () {
  "use strict";

  const M = window.Memar;
  const { $, esc, icon, api, toast, toastError, state, spinner } = M;

  let rootEl = null;
  let busy = false;

  function sys() { return state.system || {}; }

  function render() {
    if (!rootEl || !rootEl.isConnected) return;
    const s = sys();
    const cfg = s.config || {};
    const editors = s.editors || { detected: [], known: [], configured: "auto" };
    const agents = s.agents || { detected: [], known: [], configured: "auto" };
    const ps = s.pathStatus || {};

    const bpOptions = [`<option value=""${!cfg.defaultBlueprint ? " selected" : ""}>Auto (suggest after 3 builds)</option>`]
      .concat((state.templates || []).map((t) => `<option value="${esc(t.id)}"${cfg.defaultBlueprint === t.id ? " selected" : ""}>${esc(t.name)}</option>`))
      .join("");

    const detectedEditors = editors.detected || [];
    const detectedAgents = agents.detected || [];

    const editorOptions = [`<option value="auto"${(editors.configured || "auto") === "auto" ? " selected" : ""}>Auto (first detected GUI editor)</option>`]
      .concat((editors.known || []).map((e) => {
        const found = detectedEditors.some((d) => d.id === e.id);
        return `<option value="${esc(e.id)}"${editors.configured === e.id ? " selected" : ""}>${esc(e.name)}${found ? " · installed" : " · not installed"}</option>`;
      }))
      .join("");

    const agentOptions = [`<option value="auto"${(agents.configured || "auto") === "auto" ? " selected" : ""}>Auto (first detected agent)</option>`]
      .concat((agents.known || []).map((a) => {
        const found = detectedAgents.some((d) => d.id === a.id);
        return `<option value="${esc(a.id)}"${agents.configured === a.id ? " selected" : ""}>${esc(a.name)}${found ? " · installed" : " · not installed"}</option>`;
      }))
      .join("");

    const plural = (n, singular, pluralWord) => `${n} ${n === 1 ? singular : pluralWord}`;

    const configuredAgent = agents.configured || "auto";
    const configuredAgentMeta = (agents.known || []).find((a) => a.id === configuredAgent);
    const configuredAgentInstalled = configuredAgent === "auto" || detectedAgents.some((a) => a.id === configuredAgent);
    const agentHelp = !configuredAgentInstalled && configuredAgentMeta
      ? `${esc(configuredAgentMeta.name)} is not installed on this system.`
      : detectedAgents.length > 0
        ? `Available: ${detectedAgents.map((a) => esc(a.name)).join(", ")}`
        : `None detected on PATH (${(agents.known || []).length} supported).`;

    const configuredEditor = editors.configured || "auto";
    const configuredEditorMeta = (editors.known || []).find((e) => e.id === configuredEditor);
    const configuredEditorInstalled = configuredEditor === "auto" || detectedEditors.some((e) => e.id === configuredEditor);
    const editorHelp = !configuredEditorInstalled && configuredEditorMeta
      ? `${esc(configuredEditorMeta.name)} is not installed on this system.`
      : detectedEditors.length > 0
        ? `Available: ${detectedEditors.map((e) => esc(e.name)).join(", ")}`
        : "No supported editors detected on PATH.";

    const editorRowsHtml = detectedEditors.length
      ? detectedEditors
          .map(
            (e) =>
              `<div class="env-row"><span class="env-dot is-ok"></span><div class="env-main"><strong>${esc(e.name)}</strong><code class="mono" title="${esc(e.path)}">${esc(e.path)}</code></div><span class="pill pill-ghost">${e.terminal ? "Terminal" : "Editor"}</span></div>`,
          )
          .join("")
      : `<div class="env-empty">No code editors detected on PATH.</div>`;

    const agentRowsHtml = detectedAgents.length
      ? detectedAgents
          .map(
            (a) =>
              `<div class="env-row"><span class="env-dot is-ok"></span><div class="env-main"><strong>${esc(a.name)}</strong><code class="mono" title="${esc(a.path)}">${esc(a.path)}</code></div><span class="pill pill-teal">CLI</span></div>`,
          )
          .join("")
      : `<div class="env-empty">No CLI coding agents found on PATH. Install a terminal agent such as Claude Code, Codex CLI, or OpenCode to launch it directly after scaffolding.</div>`;

    rootEl.innerHTML =
      `<div class="page">` +
      `<header class="page-head">` +
      `<div><div class="eyebrow">Settings${s.version ? ` · Memar v${esc(s.version)}` : ""}</div><h1 class="page-title">Preferences</h1>` +
      `<p class="page-sub">Configure defaults, preferred code editor, coding agent, and CLI installation.</p></div>` +
      `<button type="button" class="btn btn-outline btn-sm" data-rescan>${icon("refresh")}<span>Rescan</span></button>` +
      `</header>` +

      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">Defaults</div><div class="card-sub">Saved in <code>${esc(s.display?.config || "~/.memar/config.json")}</code></div></div></div>` +
      `<div class="card-body">` +
      `<div class="grid-2">` +
      `<div class="field"><label class="field-label" for="cfg-author">Author name</label><input id="cfg-author" class="input" value="${esc(cfg.author || "")}"></div>` +
      `<div class="field"><label class="field-label" for="cfg-port">Web Studio port</label><input id="cfg-port" class="input" type="number" min="1" max="65535" value="${esc(String(cfg.webPort || 4310))}"></div>` +
      `</div>` +
      `<div class="field"><label class="field-label" for="cfg-dir">Default projects folder</label>` +
      `<div class="input-row"><input id="cfg-dir" class="input mono" value="${esc(cfg.defaultDirectory || "")}" placeholder="Leave empty for home folder">` +
      `<button type="button" class="btn btn-outline" data-pick-dir>Browse</button></div></div>` +
      `<div class="grid-2">` +
      `<div class="field"><label class="field-label" for="cfg-mode">Startup mode (<code>memar</code>)</label>` +
      `<select id="cfg-mode" class="select">` +
      `<option value="ask"${(cfg.defaultMode || "ask") === "ask" ? " selected" : ""}>Ask every time (↑/↓ Web or TUI)</option>` +
      `<option value="tui"${cfg.defaultMode === "tui" ? " selected" : ""}>Terminal Studio (TUI)</option>` +
      `<option value="web"${cfg.defaultMode === "web" ? " selected" : ""}>Web Studio (Browser)</option>` +
      `</select></div>` +
      `<div class="field"><label class="field-label" for="cfg-default-bp">Default blueprint</label>` +
      `<select id="cfg-default-bp" class="select">${bpOptions}</select></div>` +
      `</div>` +
      `</div>` +
      `<div class="card-foot">` +
      `<button type="button" class="btn btn-teal btn-sm" data-save-prefs${busy ? " disabled" : ""}>${busy ? spinner("spin-xs") : icon("save")}<span>Save defaults</span></button>` +
      `</div></section>` +

      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">Editors &amp; Coding Agents</div><div class="card-sub">${plural(detectedEditors.length, "editor", "editors")} &middot; ${plural(detectedAgents.length, "CLI agent", "CLI agents")} detected</div></div></div>` +
      `<div class="card-body">` +
      `<div class="grid-2">` +
      `<div class="field"><label class="field-label" for="cfg-editor">Preferred code editor</label><select id="cfg-editor" class="select">${editorOptions}</select>` +
      `<div class="field-help${!configuredEditorInstalled ? " is-warn" : ""}">${editorHelp}</div></div>` +
      `<div class="field"><label class="field-label" for="cfg-agent">Preferred coding agent</label><select id="cfg-agent" class="select">${agentOptions}</select>` +
      `<div class="field-help${!configuredAgentInstalled ? " is-warn" : ""}">${agentHelp}</div></div>` +
      `</div>` +
      `<div class="env-grid">` +
      `<div class="env-group"><div class="env-group-head"><span>Detected Editors</span><span class="pill pill-ghost">${detectedEditors.length}</span></div><div class="env-list">${editorRowsHtml}</div></div>` +
      `<div class="env-group"><div class="env-group-head"><span>Detected CLI Agents</span><span class="pill ${detectedAgents.length ? "pill-teal" : "pill-ghost"}">${detectedAgents.length}</span></div><div class="env-list">${agentRowsHtml}</div></div>` +
      `</div>` +
      `<label class="check-row"><input type="checkbox" id="cfg-launch"${cfg.launchAgent ? " checked" : ""}><span>Offer to launch coding agent after creating a project</span></label>` +
      `</div></section>` +

      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">CLI &amp; PATH</div><div class="card-sub">Run <code>memar</code> from any directory</div></div></div>` +
      `<div class="card-body">` +
      `<div class="row-title">Status ` +
      (ps.installed && ps.inUserPath
        ? `<span class="pill pill-teal">${icon("check")} Installed on PATH</span>`
        : s.compiled
          ? `<span class="pill pill-gold">Ready to install</span>`
          : `<span class="pill pill-ghost">Running from source (Bun ${esc(s.runtime?.bun || "")})</span>`) +
      `</div>` +
      `<div class="field-help">${s.compiled ? `Install path: <code>${esc(ps.installedPath || "")}</code>` : `Compile first with <code>bun run build</code>, then run <code>dist/memar install</code>.`}</div>` +
      `</div>` +
      (s.compiled
        ? `<div class="card-foot"><button type="button" class="btn btn-outline btn-sm" data-install-bin>${icon("download")}<span>${ps.installed ? "Reinstall binary" : "Install to PATH"}</span></button></div>`
        : "") +
      `</section>` +
      `</div>`;
  }

  async function savePrefs() {
    const values = {
      author: ($("#cfg-author")?.value || "").trim(),
      webPort: String($("#cfg-port")?.value || "4310"),
      defaultDirectory: ($("#cfg-dir")?.value || "").trim(),
      defaultMode: $("#cfg-mode")?.value || "ask",
      defaultBlueprint: $("#cfg-default-bp")?.value || "",
    };
    busy = true;
    render();
    try {
      await api("/api/config", { method: "POST", body: { values } });
      await M.refreshSystem();
      toast("Settings saved", "success", { timeout: 2400 });
    } catch (err) {
      toastError(err);
    } finally {
      busy = false;
      render();
    }
  }

  async function setSingle(key, value) {
    try {
      await api("/api/config", { method: "POST", body: { key, value } });
      await M.refreshSystem();
      render();
      toast("Updated", "success", { timeout: 1800 });
    } catch (err) {
      toastError(err);
    }
  }

  function onClick(event) {
    const btn = event.target.closest("button");
    if (!btn) return;
    if (btn.hasAttribute("data-rescan")) {
      Promise.all([M.refreshSystem(), M.refreshTemplates()])
        .then(() => { toast("Rescanned editors, agents & blueprints", "success", { timeout: 2200 }); render(); })
        .catch(toastError);
      return;
    }
    if (btn.hasAttribute("data-save-prefs")) { savePrefs(); return; }
    if (btn.hasAttribute("data-pick-dir")) {
      const current = $("#cfg-dir")?.value || sys().paths?.projectsDirectory || "";
      M.openFolderPicker(current, (dir) => {
        const input = $("#cfg-dir");
        if (input) input.value = dir;
      });
      return;
    }
    if (btn.hasAttribute("data-install-bin")) {
      api("/api/setup/install", { method: "POST", body: { addPath: true } })
        .then(() => M.refreshSystem())
        .then(() => { toast("Installed to PATH", "success"); render(); })
        .catch(toastError);
    }
  }

  function onChange(event) {
    const t = event.target;
    if (t.id === "cfg-editor") setSingle("editor", t.value);
    else if (t.id === "cfg-agent") setSingle("agent", t.value);
    else if (t.id === "cfg-launch") setSingle("launchAgent", t.checked ? "true" : "false");
  }

  async function mount(root, ctx) {
    rootEl = root;
    root.addEventListener("click", onClick, { signal: ctx.signal });
    root.addEventListener("change", onChange, { signal: ctx.signal });
    await Promise.all([M.refreshSystem(), M.refreshTemplates()]);
    if (!ctx.signal.aborted) render();
  }

  M.views.setup = { mount };
})();
