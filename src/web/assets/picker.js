/* Memar Studio — folder picker dialog. */
(function () {
  "use strict";

  const M = window.Memar;
  const { esc, icon, api, toast, toastError, state } = M;

  let session = null;

  function systemPaths() {
    return (state.system && state.system.paths) || {};
  }

  function render(overlay) {
    const s = session;
    if (!s || s.overlay !== overlay) return;
    const rootEl = overlay.modal.querySelector("#picker-root");
    if (!rootEl) return;
    const listing = s.listing;
    const displayPath = s.path || (listing && listing.path) || "";

    const quick = [];
    const seen = new Set();
    const addQuick = (label, path, iconName) => {
      if (!path || seen.has(path)) return;
      seen.add(path);
      quick.push({ label, path, icon: iconName });
    };
    if (s.home) addQuick("Home", s.home, "home");
    if (s.defaultDir) addQuick("Projects", s.defaultDir, "folder");
    for (const rootPath of (listing && listing.roots) || []) addQuick(rootPath, rootPath, "globe");

    let listHtml = "";
    if (s.loading) {
      listHtml = `<div class="picker-state">${M.spinner()}<span>Reading folder…</span></div>`;
    } else if (s.error) {
      listHtml =
        `<div class="picker-state is-error">${icon("alert")}<div><div>${esc(s.error.message || "Could not open this folder.")}</div>` +
        (s.error.hint ? `<div class="picker-state-hint">${esc(s.error.hint)}</div>` : "") +
        `</div></div>`;
    } else if (listing) {
      const rows = [];
      if (listing.parent) {
        rows.push(
          `<button type="button" class="picker-row picker-parent" data-picker-go-path="${esc(listing.parent)}">` +
            `${icon("arrowUp")}<span class="picker-row-name">..</span><span class="picker-row-meta">parent folder</span></button>`,
        );
      }
      for (const dir of listing.directories) {
        rows.push(
          `<button type="button" class="picker-row" data-picker-go-path="${esc(dir.path)}">` +
            `<span class="picker-row-ico">${icon("folder")}</span>` +
            `<span class="picker-row-name">${esc(dir.name)}</span>` +
            `${icon("chevron", "picker-row-chev")}</button>`,
        );
      }
      if (rows.length === 0) {
        rows.push(
          `<div class="picker-state">${icon("folder")}<div><div>No subfolders here.</div>` +
            `<div class="picker-state-hint">Use this folder, or create a new one.</div></div></div>`,
        );
      }
      listHtml = `<div class="picker-list" role="list">${rows.join("")}</div>`;
    } else {
      listHtml = `<div class="picker-state">${M.spinner()}<span>Loading…</span></div>`;
    }

    const newFolderHtml = s.newFolder
      ? `<div class="picker-new">` +
        `<input id="picker-new-input" class="input input-sm" type="text" placeholder="New folder name" value="${esc(s.newName)}" autocomplete="off" spellcheck="false" maxlength="80" aria-label="New folder name">` +
        `<button type="button" class="btn btn-teal btn-sm" data-picker-create${s.creating ? " disabled" : ""}>${s.creating ? "Creating…" : "Create"}</button>` +
        `<button type="button" class="btn btn-ghost btn-sm" data-picker-cancel-new>Cancel</button>` +
        `</div>`
      : "";

    const fileNote = listing
      ? `${listing.directories.length} ${M.plural(listing.directories.length, "folder")}` +
        (listing.files ? ` · ${listing.files} ${M.plural(listing.files, "file")}` : "")
      : "";

    rootEl.innerHTML =
      `<header class="picker-head">` +
      `<div><div class="eyebrow">Project location</div><h2 class="modal-title">Choose a folder</h2></div>` +
      `<button type="button" class="btn btn-ghost btn-sm btn-icon-only" data-picker-close aria-label="Close">${icon("x")}</button>` +
      `</header>` +
      `<div class="picker-quick">` +
      quick
        .map(
          (q) =>
            `<button type="button" class="picker-chip" data-picker-go-path="${esc(q.path)}">${icon(q.icon)}<span>${esc(q.label)}</span></button>`,
        )
        .join("") +
      `<span class="grow"></span>` +
      `<button type="button" class="btn btn-ghost btn-sm" data-picker-new${s.newFolder ? " disabled" : ""}>${icon("plus")}<span>New folder</span></button>` +
      `</div>` +
      `<div class="picker-pathbar">` +
      `<span class="picker-pathbar-ico">${icon("folder")}</span>` +
      `<input id="picker-path-input" class="input input-sm mono" type="text" value="${esc(displayPath)}" placeholder="Type a folder path…" spellcheck="false" autocomplete="off" aria-label="Folder path">` +
      `<button type="button" class="btn btn-soft btn-sm" data-picker-go>Go</button>` +
      `</div>` +
      newFolderHtml +
      `<div class="picker-current-meta">${
        s.loading || s.error
          ? ""
          : `<code class="mono">${esc((listing && listing.path) || "")}</code><span class="dim">· ${fileNote}</span>`
      }</div>` +
      `<div class="picker-body">${listHtml}</div>` +
      `<footer class="picker-foot">` +
      `<div class="picker-chosen"><span class="mini-label">Selected folder</span><code class="mono" title="${esc(
        (listing && listing.path) || s.path || "",
      )}">${esc((listing && listing.path) || s.path || "—")}</code></div>` +
      `<div class="picker-foot-actions">` +
      `<button type="button" class="btn btn-ghost" data-picker-close>Cancel</button>` +
      `<button type="button" class="btn btn-teal" data-picker-use${s.loading || s.error || !listing ? " disabled" : ""}>${icon("check")}<span>Use this folder</span></button>` +
      `</div>` +
      `</footer>`;

    if (s.newFolder && !s.creating) {
      const input = rootEl.querySelector("#picker-new-input");
      if (input && document.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  async function load(overlay, path) {
    const s = session;
    if (!s || s.overlay !== overlay) return;
    const seq = ++s.seq;
    s.path = path;
    s.loading = true;
    s.error = null;
    s.listing = null;
    s.newFolder = false;
    s.newName = "";
    render(overlay);
    try {
      const data = await api(`/api/fs?path=${encodeURIComponent(path)}`);
      if (!session || session.overlay !== overlay || seq !== s.seq) return;
      s.loading = false;
      s.listing = data;
      s.path = data.path;
      if (data.home) s.home = data.home;
      render(overlay);
    } catch (err) {
      if (!session || session.overlay !== overlay || seq !== s.seq) return;
      s.loading = false;
      s.error = err;
      s.listing = null;
      render(overlay);
    }
  }

  function goToTyped(overlay) {
    const s = session;
    if (!s) return;
    const input = overlay.modal.querySelector("#picker-path-input");
    const value = input ? input.value.trim() : "";
    if (!value) {
      toast("Type a folder path first.", "info");
      if (input) input.focus();
      return;
    }
    load(overlay, value);
  }

  async function createFolder(overlay) {
    const s = session;
    if (!s || !s.listing || s.creating) return;
    const input = overlay.modal.querySelector("#picker-new-input");
    const raw = input ? input.value : s.newName || "";
    const name = raw.trim();
    if (!name) {
      toast("Enter a folder name first.", "info");
      if (input) input.focus();
      return;
    }
    s.newName = raw;
    s.creating = true;
    render(overlay);
    try {
      const data = await api("/api/fs/mkdir", { method: "POST", body: { parent: s.listing.path, name } });
      if (!session || session.overlay !== overlay) return;
      s.creating = false;
      s.newFolder = false;
      s.newName = "";
      toast(`Created folder “${name}”`, "success", { timeout: 2200 });
      load(overlay, data.path);
    } catch (err) {
      if (!session || session.overlay !== overlay) return;
      s.creating = false;
      s.newFolder = true;
      render(overlay);
      toastError(err);
    }
  }

  function open(startPath, onChoose) {
    if (session) {
      const previous = session.overlay;
      session = null;
      previous.close(false);
    }
    const paths = systemPaths();
    const initial = startPath || state.studio.form.parentDir || paths.projectsDirectory || paths.home || "";
    const entry = { overlay: null, choose: onChoose, listing: null, home: paths.home || "", defaultDir: state.studio.form.parentDir || paths.projectsDirectory || "", path: initial, loading: false, error: null, seq: 0, newFolder: false, newName: "", creating: false };

    const overlay = M.openOverlay({
      className: "modal-picker",
      label: "Choose project location",
      html: `<div id="picker-root" class="picker-root"></div>`,
      dismissable: true,
      onClose: () => {
        if (session === entry) session = null;
      },
    });
    entry.overlay = overlay;
    session = entry;

    overlay.modal.addEventListener("click", (event) => {
      const s = session;
      if (!s || s.overlay !== overlay) return;
      const button = event.target.closest("button");
      if (!button) return;
      if (button.matches("[data-picker-close]")) {
        overlay.close(true);
        return;
      }
      if (button.matches("[data-picker-go]")) {
        goToTyped(overlay);
        return;
      }
      const nextPath = button.getAttribute("data-picker-go-path");
      if (nextPath !== null) {
        load(overlay, nextPath);
        return;
      }
      if (button.matches("[data-picker-new]")) {
        s.newFolder = true;
        s.newName = "";
        render(overlay);
        return;
      }
      if (button.matches("[data-picker-cancel-new]")) {
        s.newFolder = false;
        s.newName = "";
        render(overlay);
        return;
      }
      if (button.matches("[data-picker-create]")) {
        createFolder(overlay);
        return;
      }
      if (button.matches("[data-picker-use]")) {
        if (!s.listing) return;
        const chosen = s.listing.path;
        const callback = s.choose;
        overlay.close(false);
        if (callback) callback(chosen);
      }
    });

    overlay.modal.addEventListener("input", (event) => {
      const s = session;
      if (!s || s.overlay !== overlay) return;
      if (event.target && event.target.id === "picker-new-input") s.newName = event.target.value;
    });

    overlay.modal.addEventListener("keydown", (event) => {
      const s = session;
      if (!s || s.overlay !== overlay) return;
      const id = event.target && event.target.id;
      if (id === "picker-path-input" && event.key === "Enter") {
        event.preventDefault();
        goToTyped(overlay);
      } else if (id === "picker-new-input" && event.key === "Enter") {
        event.preventDefault();
        createFolder(overlay);
      } else if (id === "picker-new-input" && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        s.newFolder = false;
        s.newName = "";
        render(overlay);
      }
    });

    render(overlay);
    load(overlay, initial);
    requestAnimationFrame(() => {
      if (overlay.closed) return;
      overlay.modal.classList.add("is-ready");
    });
  }

  M.openFolderPicker = open;
})();
