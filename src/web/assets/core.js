/* Memar Studio — shared client core (no dependencies, plain ES2020). */
(function () {
  "use strict";

  const state = {
    route: null,
    system: null,
    config: null,
    templates: [],
    issues: [],
    counts: { total: 0, builtin: 0, custom: 0 },
    templatesDirectory: "",
    studio: {
      filter: "all",
      search: "",
      selectedId: null,
      blueprint: null,
      bpLoading: false,
      bpSeq: 0,
      growthSeq: 0,
      overrides: {},
      touched: new Set(),
      preview: null,
      previewLoading: false,
      previewError: null,
      previewSeq: 0,
      previewTimer: null,
      selectedFile: null,
      collapsed: new Set(),
      targetInfo: null,
      targetSeq: 0,
      targetTimer: null,
      form: {
        parentDir: "",
        name: "",
        into: false,
        force: false,
        launchAgent: true,
        agentChoice: "",
      },
      creating: false,
      createError: null,
      lastCreated: null,
      launch: { status: "idle", agent: null, error: null, dir: null },
      needReload: false,
      picker: null,
    },
    editor: {
      mode: "view",
      id: null,
      source: "",
      savedSource: "",
      blueprint: null,
      loading: false,
      loadingSeq: 0,
      validation: null,
      validating: false,
      validateSeq: 0,
      validateTimer: null,
      saving: false,
      error: null,
      renderedFiles: new Map(),
      deleteBusy: false,
      dragActive: false,
    },
    setup: { busy: null },
  };

  /* ------------------------------- DOM helpers ------------------------------ */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
  }

  function fmtBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    if (n < 1024) return `${Math.round(n)} B`;
    const units = ["KB", "MB", "GB"];
    let value = n / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
  }

  function plural(count, singular, pluralForm) {
    return count === 1 ? singular : pluralForm || `${singular}s`;
  }

  function joinDisplay(parent, name) {
    const raw = String(parent ?? "").trim();
    const n = String(name ?? "");
    if (!raw) return n || "…";
    const isWin = state.system?.runtime?.platform === "win32";
    let sep;
    if (raw.includes("\\")) sep = "\\";
    else if (raw.includes("/") && raw !== "/") sep = "/";
    else sep = isWin ? "\\" : "/";
    const base = raw === "/" ? "/" : raw.replace(/[\\/]+$/, "");
    if (base === "/") return `/${n || "…"}`;
    return `${base}${sep}${n || "…"}`;
  }

  /* ---------------------------------- Icons --------------------------------- */

  const stroke = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
  const ICON = {
    search: `<circle cx="8.6" cy="8.6" r="5.1" ${stroke}/><path d="M12.5 12.5l4 4" ${stroke}/>`,
    folder: `<path d="M2.6 6.4A1.8 1.8 0 0 1 4.4 4.6h3l1.7 1.9h6.5a1.8 1.8 0 0 1 1.8 1.8v5.9a1.8 1.8 0 0 1-1.8 1.8H4.4a1.8 1.8 0 0 1-1.8-1.8V6.4Z" ${stroke}/>`,
    file: `<path d="M5.6 2.8h5l4 4v10.4H5.6z" ${stroke}/><path d="M10.4 2.8v4.2h4.2" ${stroke}/>`,
    sparkle: `<path d="M10 2.6l1.55 4.2 4.2 1.55-4.2 1.55L10 14.1 8.45 9.9 4.25 8.35l4.2-1.55L10 2.6Z" ${stroke}/><path d="M15.6 13.2l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6Z" ${stroke}/>`,
    chevron: `<path d="M7.6 5.2L12.4 10l-4.8 4.8" ${stroke}/>`,
    copy: `<rect x="7" y="7" width="9" height="9.2" rx="2" ${stroke}/><path d="M4.4 12.8V5.2A1.8 1.8 0 0 1 6.2 3.4h6.4" ${stroke}/>`,
    check: `<path d="M4 10.6l3.9 3.9L16.2 6" ${stroke}/>`,
    x: `<path d="M5.2 5.2l9.6 9.6M14.8 5.2L5.2 14.8" ${stroke}/>`,
    plus: `<path d="M10 4.4v11.2M4.4 10h11.2" ${stroke}/>`,
    trash: `<path d="M4 6h12M8 6V4.4h4V6M6 6l.7 10.2h6.6L14 6M8.5 9v4.4M11.5 9v4.4" ${stroke}/>`,
    download: `<path d="M10 3.4v9M6.3 8.8L10 12.5l3.7-3.7M4 16.2h12" ${stroke}/>`,
    upload: `<path d="M10 12.6v-9M6.3 7L10 3.3 13.7 7M4 16.2h12" ${stroke}/>`,
    terminal: `<path d="M3.2 5.6L7.6 10l-4.4 4.4M9.6 14.4h7.2" ${stroke}/>`,
    external: `<path d="M11 4h5v5M16 4l-7.2 7.2M7.8 5.6H5.4A1.6 1.6 0 0 0 3.8 7.2v7.4a1.6 1.6 0 0 0 1.6 1.6h7.4a1.6 1.6 0 0 0 1.6-1.6V12.2" ${stroke}/>`,
    arrowRight: `<path d="M3.8 10h12.4M11.6 5.4L16.2 10l-4.6 4.6" ${stroke}/>`,
    arrowUp: `<path d="M10 16.2V3.8M5.4 8.4L10 3.8l4.6 4.6" ${stroke}/>`,
    refresh: `<path d="M16.2 10a6.2 6.2 0 1 1-1.9-4.5M16.4 4.2v3.6h-3.6" ${stroke}/>`,
    info: `<circle cx="10" cy="10" r="7.2" ${stroke}/><path d="M10 9.2v4.2" ${stroke}/><circle cx="10" cy="6.6" r=".9" fill="currentColor"/>`,
    alert: `<path d="M10 3.2l7.4 12.8H2.6L10 3.2Z" ${stroke}/><path d="M10 8.2v3.2" ${stroke}/><circle cx="10" cy="13.6" r=".85" fill="currentColor"/>`,
    home: `<path d="M3.4 9.4L10 3.8l6.6 5.6M5.2 8.4v7.4h9.6V8.4" ${stroke}/><path d="M8.6 15.8v-3.6h2.8v3.6" ${stroke}/>`,
    play: `<path d="M6.6 4.4l8.4 5.6-8.4 5.6z" ${stroke}/>`,
    save: `<path d="M4.2 4.2h8.4l3.2 3.2v8.4H4.2z" ${stroke}/><path d="M7 4.2v4h5v-4M6.6 15.8v-4.4h6.8v4.4" ${stroke}/>`,
    sliders: `<path d="M4 6.2h6.4M14.2 6.2h1.8M4 13.8h1.8M9.6 13.8H16" ${stroke}/><circle cx="12.3" cy="6.2" r="1.9" ${stroke}/><circle cx="7.7" cy="13.8" r="1.9" ${stroke}/>`,
    eye: `<path d="M2.6 10s2.8-5 7.4-5 7.4 5 7.4 5-2.8 5-7.4 5-7.4-5-7.4-5Z" ${stroke}/><circle cx="10" cy="10" r="2.3" ${stroke}/>`,
    edit: `<path d="M4 16l.8-3.7L13.4 3.7l2.9 2.9L7.7 15.2 4 16Z" ${stroke}/><path d="M11.6 5.5l2.9 2.9" ${stroke}/>`,
    globe: `<circle cx="10" cy="10" r="7.2" ${stroke}/><path d="M2.8 10h14.4M10 2.8c2 2 3 4.4 3 7.2s-1 5.2-3 7.2c-2-2-3-4.4-3-7.2s1-5.2 3-7.2Z" ${stroke}/>`,
    zap: `<path d="M11 2.8L4.4 11h4.4l-1 6.2L14.6 9h-4.4l.8-6.2Z" ${stroke}/>`,
    key: `<circle cx="6.6" cy="12.4" r="2.8" ${stroke}/><path d="M8.8 10.4l7-7M13.6 5.6l2 2M11.2 8l1.8 1.8" ${stroke}/>`,
    book: `<path d="M3.4 4.2c2.2-.5 4.4-.2 6.6 1 2.2-1.2 4.4-1.5 6.6-1v10.6c-2.2-.5-4.4-.2-6.6 1-2.2-1.2-4.4-1.5-6.6-1V4.2Z" ${stroke}/><path d="M10 5.2v10.6" ${stroke}/>`,
  };

  function icon(name, cls) {
    const body = ICON[name];
    if (!body) return "";
    return `<svg class="ico${cls ? ` ${cls}` : ""}" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  /* ----------------------------------- API ---------------------------------- */

  class ApiError extends Error {
    constructor(message, code, hint, field, status) {
      super(message);
      this.name = "ApiError";
      this.code = code || "INTERNAL";
      this.hint = hint || "";
      this.field = field || null;
      this.status = status || 0;
    }
  }

  async function api(path, options) {
    const opts = options || {};
    const init = { method: opts.method || "GET", headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (cause) {
      throw new ApiError("Cannot reach the Memar server. Is it still running?", "NETWORK");
    }
    let data = null;
    try {
      data = await res.json();
    } catch (cause) {
      data = null;
    }
    if (!res.ok || !data || data.ok === false) {
      const e = data && data.error ? data.error : {};
      throw new ApiError(e.message || `Request failed (HTTP ${res.status}).`, e.code, e.hint, e.field, res.status);
    }
    return data;
  }

  /* --------------------------------- Toasts --------------------------------- */

  function toast(message, kind, opts) {
    const options = opts || {};
    const stack = document.getElementById("toasts");
    if (!stack) return;
    while (stack.children.length >= 4) stack.firstElementChild.remove();
    const tone = kind || "info";
    const el = document.createElement("div");
    el.className = `toast toast-${tone}`;
    el.innerHTML =
      `<span class="toast-ico">${icon(tone === "success" ? "check" : tone === "error" ? "alert" : "info")}</span>` +
      `<div class="toast-body"><div class="toast-msg"></div><div class="toast-hint" hidden></div></div>` +
      `<button type="button" class="toast-close" aria-label="Dismiss">${icon("x")}</button>`;
    el.querySelector(".toast-msg").textContent = String(message);
    if (options.hint) {
      const hint = el.querySelector(".toast-hint");
      hint.textContent = String(options.hint);
      hint.hidden = false;
    }
    const remove = () => {
      if (el.classList.contains("is-leaving")) return;
      el.classList.add("is-leaving");
      setTimeout(() => el.remove(), 200);
    };
    el.querySelector(".toast-close").addEventListener("click", remove);
    stack.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-in"));
    setTimeout(remove, options.timeout || (tone === "error" ? 6500 : 4200));
  }

  function toastError(err) {
    toast(err && err.message ? err.message : String(err), "error", { hint: err && err.hint ? err.hint : "" });
  }

  /* ------------------------------ Clipboard / files ------------------------- */

  async function copyText(text) {
    const value = String(text ?? "");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (cause) {
      /* fall through to legacy path */
    }
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (cause) {
      return false;
    }
  }

  async function copyWithToast(text, label) {
    const ok = await copyText(text);
    if (ok) toast(label || "Copied to clipboard", "success", { timeout: 2200 });
    else toast("Could not copy automatically — select the text and copy it manually.", "error");
    return ok;
  }

  function downloadText(filename, text) {
    try {
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return true;
    } catch (cause) {
      toast("Could not start the download in this browser.", "error");
      return false;
    }
  }

  /* -------------------------------- Overlays -------------------------------- */

  const overlays = [];

  function openOverlay(opts) {
    const options = opts || {};
    const el = document.createElement("div");
    el.className = "overlay";
    const modal = document.createElement("div");
    modal.className = `modal ${options.className || ""}`.trim();
    modal.setAttribute("role", options.role || "dialog");
    modal.setAttribute("aria-modal", "true");
    if (options.label) modal.setAttribute("aria-label", options.label);
    modal.innerHTML = options.html || "";
    el.appendChild(modal);

    const entry = {
      el,
      modal,
      dismissable: options.dismissable !== false,
      onClose: options.onClose || null,
      onDismiss: options.onDismiss || null,
      closed: false,
    };
    entry.close = function close(fromDismiss) {
      if (entry.closed) return;
      entry.closed = true;
      const index = overlays.indexOf(entry);
      if (index >= 0) overlays.splice(index, 1);
      el.classList.remove("is-open");
      el.classList.add("is-leaving");
      setTimeout(() => el.remove(), 170);
      if (entry.onClose) entry.onClose(Boolean(fromDismiss));
      if (fromDismiss && entry.onDismiss) entry.onDismiss();
    };

    el.addEventListener("mousedown", (event) => {
      if (event.target === el && entry.dismissable) entry.close(true);
    });

    const root = document.getElementById("overlay-root");
    if (!root) return entry;
    root.appendChild(el);
    overlays.push(entry);
    requestAnimationFrame(() => {
      if (!entry.closed) el.classList.add("is-open");
    });
    return entry;
  }

  /** Close the topmost dismissable overlay. Returns true when an overlay handled the key. */
  function dismissTopOverlay() {
    const top = overlays[overlays.length - 1];
    if (!top) return false;
    if (!top.dismissable) return true;
    top.close(true);
    return true;
  }

  function closeAllOverlays() {
    for (const entry of overlays.slice().reverse()) entry.close(false);
  }

  function hasOpenOverlay() {
    return overlays.length > 0;
  }

  function confirmDialog(opts) {
    const options = opts || {};
    const title = options.title || "Are you sure?";
    const bodyHtml = options.body
      ? String(options.body)
      : options.message
        ? esc(String(options.message)).replace(/\n/g, "<br>")
        : "";
    const confirmLabel = options.confirmLabel || "Confirm";
    const cancelLabel = options.cancelLabel || "Cancel";
    const danger = Boolean(options.danger);
    const iconName = options.icon || (danger ? "alert" : "info");
    return new Promise((resolve) => {
      let settled = false;
      let handle = null;
      const finish = (value, viaDismiss) => {
        if (settled) return;
        settled = true;
        resolve(value);
        if (handle) handle.close(Boolean(viaDismiss));
      };
      handle = openOverlay({
        className: "modal-confirm",
        label: title,
        html:
          `<div class="confirm-body">` +
          `<div class="confirm-ico ${danger ? "is-danger" : ""}">${icon(iconName)}</div>` +
          `<div class="confirm-copy"><h2 class="modal-title">${esc(title)}</h2><div class="confirm-text">${bodyHtml}</div></div>` +
          `</div>` +
          `<div class="modal-foot confirm-foot">` +
          `<button type="button" class="btn btn-ghost" data-confirm-no>${esc(cancelLabel)}</button>` +
          `<button type="button" class="btn ${danger ? "btn-danger" : "btn-teal"}" data-confirm-yes>${esc(confirmLabel)}</button>` +
          `</div>`,
        dismissable: true,
        onDismiss: () => finish(false, false),
      });
      handle.modal.addEventListener("click", (event) => {
        if (event.target.closest("[data-confirm-yes]")) finish(true, false);
        else if (event.target.closest("[data-confirm-no]")) finish(false, true);
      });
      setTimeout(() => {
        const target = handle.modal.querySelector(danger ? "[data-confirm-no]" : "[data-confirm-yes]");
        if (target) target.focus();
      }, 40);
    });
  }

  /* --------------------------------- Code UI -------------------------------- */

  function renderCodeLines(content) {
    const text = String(content ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    const lines = text.split("\n");
    const width = Math.max(2, String(lines.length).length);
    const rows = lines
      .map(
        (line, index) =>
          `<div class="code-line"><span class="ln">${index + 1}</span><span class="lc">${line === "" ? " " : esc(line)}</span></div>`,
      )
      .join("");
    return `<div class="code-lines" style="--ln-w:${width}ch">${rows}</div>`;
  }

  function kindLabel(kind) {
    if (kind === "agents") return "agent guide";
    if (kind === "manifest") return "manifest";
    return "source";
  }

  function codePeek(opts) {
    const options = opts || {};
    const content = String(options.content ?? "");
    const lines = content.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length;
    const handle = openOverlay({
      className: "modal-peek",
      label: options.title || "File preview",
      html:
        `<header class="peek-modal-head">` +
        `<div class="peek-modal-title"><span class="peek-dot"></span><code class="mono">${esc(options.title || "")}</code>` +
        (options.kind ? `<span class="pill pill-ghost">${esc(options.kind)}</span>` : "") +
        `</div>` +
        `<div class="peek-modal-actions">` +
        `<span class="peek-meta mono">${lines} ${plural(lines, "line")} · ${fmtBytes(content.length)}</span>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-peek-copy>${icon("copy")}<span>Copy</span></button>` +
        `<button type="button" class="btn btn-ghost btn-sm btn-icon-only" data-peek-close aria-label="Close">${icon("x")}</button>` +
        `</div>` +
        `</header>` +
        (options.subtitle ? `<div class="peek-modal-sub">${esc(options.subtitle)}</div>` : "") +
        `<div class="code-wrap peek-modal-code">${renderCodeLines(content)}</div>`,
    });
    handle.modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-peek-copy]")) copyWithToast(content, "File content copied");
      else if (event.target.closest("[data-peek-close]")) handle.close(false);
    });
  }

  /* ---------------------------------- Tree ---------------------------------- */

  function renderTree(nodes, opts) {
    const options = opts || {};
    const selected = options.selected || null;
    const collapsed = options.collapsed || new Set();
    const interactive = options.interactive !== false;

    const level = (list) =>
      `<ul class="tree-list">` +
      list
        .map((node) => {
          if (node.type === "dir") {
            const isCollapsed = collapsed.has(node.path);
            const tip = node.summary ? ` title="${esc(node.summary)}"` : ` title="${esc(node.path)}"`;
            return (
              `<li class="tree-item tree-dir${isCollapsed ? " is-collapsed" : ""}">` +
              `<button type="button" class="tree-row dir-row" data-tree-dir="${esc(node.path)}" aria-expanded="${!isCollapsed}"${interactive ? "" : ' tabindex="-1"'}${tip}>` +
              `<span class="twisty">${icon("chevron")}</span>` +
              `<span class="tree-ico dir">${icon("folder")}</span>` +
              `<span class="tree-name">${esc(node.name)}</span>` +
              `</button>` +
              (isCollapsed ? "" : level(node.children || [])) +
              `</li>`
            );
          }
          const active = selected === node.path;
          const special = node.path === "AGENTS.md" ? " is-agents" : node.path === ".memar/manifest.json" ? " is-manifest" : "";
          const tip = node.summary ? ` title="${esc(`${node.path} — ${node.summary}`)}"` : ` title="${esc(node.path)}"`;
          return (
            `<li class="tree-item">` +
            `<button type="button" class="tree-row file-row${active ? " is-active" : ""}${special}" data-tree-file="${esc(node.path)}"${active ? ' aria-current="true"' : ""}${tip}>` +
            `<span class="tree-spacer" aria-hidden="true"></span>` +
            `<span class="tree-ico file">${node.path === "AGENTS.md" ? icon("sparkle") : icon("file")}</span>` +
            `<span class="tree-name">${esc(node.name)}</span>` +
            `</button>` +
            `</li>`
          );
        })
        .join("") +
      `</ul>`;
    if (!nodes || nodes.length === 0) return `<div class="list-empty">No files to show yet.</div>`;
    return level(nodes);
  }

  function collectDirPaths(nodes, withChildrenOnly) {
    const paths = [];
    const walk = (list) => {
      for (const node of list || []) {
        if (node.type === "dir") {
          if (!withChildrenOnly || (node.children && node.children.length > 0)) paths.push(node.path);
          walk(node.children);
        }
      }
    };
    walk(nodes);
    return paths;
  }

  function pickDefaultFile(files) {
    if (!files || files.length === 0) return null;
    const readme = files.find((file) => /^readme(\.|$)/i.test(file.path.split("/").pop() || ""));
    if (readme) return readme.path;
    const source = files.find((file) => file.kind === "source");
    if (source) return source.path;
    return files[0].path;
  }

  function varsPillsHtml(vars) {
    const keys = Object.keys(vars || {});
    if (keys.length === 0) return "";
    return (
      `<div class="var-pills">` +
      keys
        .map((key) => {
          const value = vars[key];
          const shown = typeof value === "boolean" ? (value ? "true" : "false") : value === "" ? "(empty)" : String(value);
          return `<span class="var-pill"><i>${esc(key)}</i>${esc(shown)}</span>`;
        })
        .join("") +
      `</div>`
    );
  }

  function spinner(cls) {
    return `<span class="spin${cls ? ` ${cls}` : ""}" aria-hidden="true"></span>`;
  }

  window.Memar = {
    state,
    $,
    $$,
    esc,
    fmtBytes,
    plural,
    joinDisplay,
    icon,
    ICON,
    ApiError,
    api,
    toast,
    toastError,
    copyText,
    copyWithToast,
    downloadText,
    openOverlay,
    dismissTopOverlay,
    closeAllOverlays,
    hasOpenOverlay,
    confirmDialog,
    renderCodeLines,
    kindLabel,
    codePeek,
    renderTree,
    collectDirPaths,
    pickDefaultFile,
    varsPillsHtml,
    spinner,
    views: {},
  };
})();
