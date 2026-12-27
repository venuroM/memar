/* Memar Studio — app shell, boot, hash router and global keyboard shortcuts. */
(function () {
  "use strict";

  const M = window.Memar;
  const { $, esc, icon, api, state, toast, toastError } = M;

  const ROUTES = ["studio", "blueprints", "tools", "docs", "setup"];
  let routeAbort = null;
  let currentRoute = null;
  let booted = false;

  const LOGO_SVG =
    `<svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">` +
    `<path d="M8.5 24.5V15a7.5 7.5 0 0 1 15 0v9.5" fill="none" stroke="#f3efe6" stroke-width="2.3" stroke-linecap="round"/>` +
    `<path d="M13 24.5v-7.3a3 3 0 0 1 6 0v7.3" fill="none" stroke="#27b3a8" stroke-width="2" stroke-linecap="round"/>` +
    `<path d="M16 5.2l2.3 2.3-2.3 2.3-2.3-2.3z" fill="#e6a83c"/>` +
    `</svg>`;

  function shellHtml() {
    return (
      `<header class="topbar">` +
      `<a class="brand" href="#/studio" aria-label="Memar Studio — home">` +
      `<span class="brand-mark">${LOGO_SVG}</span>` +
      `<span class="brand-word">memar <span lang="fa" dir="rtl">معمار</span></span>` +
      `</a>` +
      `<nav class="topnav" aria-label="Studio sections">` +
      `<a class="nav-tab" id="nav-studio" href="#/studio" data-route="studio">${icon("sparkle")}<span>Create</span></a>` +
      `<a class="nav-tab" id="nav-blueprints" href="#/blueprints" data-route="blueprints">${icon("book")}<span>Blueprints</span><span class="nav-count" id="nav-count-bp"></span></a>` +
      `<a class="nav-tab" id="nav-tools" href="#/tools" data-route="tools">${icon("zap")}<span>Tools</span></a>` +
      `<a class="nav-tab" id="nav-docs" href="#/docs" data-route="docs">${icon("file")}<span>Docs</span></a>` +
      `<a class="nav-tab" id="nav-setup" href="#/setup" data-route="setup">${icon("sliders")}<span>Settings</span></a>` +
      `</nav>` +
      `<span class="topbar-spacer" aria-hidden="true"></span>` +
      `</header>` +
      `<div class="view-root" id="view-root"></div>`
    );
  }

  /* ------------------------------ chrome / state ----------------------------- */

  function syncChrome() {
    const bpCount = $("#nav-count-bp");
    if (bpCount) {
      const total = state.counts.total || (state.templates || []).length;
      bpCount.textContent = total ? String(total) : "";
      bpCount.hidden = !total;
    }
    for (const r of ROUTES) {
      const tab = document.getElementById(`nav-${r}`);
      if (tab) {
        const active = r === currentRoute;
        tab.classList.toggle("is-active", active);
        if (active) tab.setAttribute("aria-current", "page");
        else tab.removeAttribute("aria-current");
      }
    }
  }

  async function refreshSystem() {
    const data = await api("/api/system");
    state.system = data;
    state.config = data.config;
    syncChrome();
    return data;
  }

  async function refreshTemplates() {
    const data = await api("/api/templates");
    state.templates = data.templates || [];
    state.issues = data.issues || [];
    state.counts = data.counts || { total: 0, builtin: 0, custom: 0 };
    state.templatesDirectory = data.templatesDirectory || "";
    syncChrome();
    return data;
  }

  /* --------------------------------- routing -------------------------------- */

  function parseRoute() {
    const hashRaw = window.location.hash.replace(/^#\/?/, "");
    const hashName = hashRaw.split("?")[0].split("/")[0].toLowerCase();
    if (hashName) {
      const mapped = hashName === "settings" ? "setup" : hashName;
      return ROUTES.includes(mapped) ? mapped : "studio";
    }
    const pathName = window.location.pathname.replace(/^\/+/, "").split("/")[0].toLowerCase();
    const mappedPath = pathName === "settings" ? "setup" : pathName;
    return ROUTES.includes(mappedPath) ? mappedPath : "studio";
  }

  async function renderRoute() {
    const route = parseRoute();
    if (!booted) return;
    currentRoute = route;
    state.route = route;
    syncChrome();

    if (routeAbort) routeAbort.abort();
    const controller = new AbortController();
    routeAbort = controller;

    // Leave any open dialogs from the previous page behind.
    if (M.hasOpenOverlay()) M.closeAllOverlays();
    if (route !== "studio" && M.closeStudioResult) M.closeStudioResult();

    const root = $("#view-root");
    if (!root) return;
    root.innerHTML = "";

    if (route === "studio" && M.initStudioDefaults) M.initStudioDefaults();
    if (route === "blueprints" && M.resetEditor) M.resetEditor();

    const view = M.views[route];
    if (!view || typeof view.mount !== "function") {
      root.innerHTML = `<div class="page"><div class="empty-page"><h2>This section didn't load</h2><p>Reload the page to try again.</p></div></div>`;
      return;
    }
    try {
      await view.mount(root, { signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) return;
      root.innerHTML =
        `<div class="page"><div class="empty-page"><div class="ed-empty-ico">${icon("alert")}</div>` +
        `<h2>Something went wrong</h2><p>${esc(err && err.message ? err.message : String(err))}</p>` +
        `<button type="button" class="btn btn-teal" data-action="reload-route">${icon("refresh")}<span>Try again</span></button></div></div>`;
      root.addEventListener(
        "click",
        (event) => {
          if (event.target.closest("[data-action='reload-route']")) renderRoute();
        },
        { signal: controller.signal },
      );
    }
    window.scrollTo({ top: 0 });
    const page = root.querySelector(".page, .studio-grid");
    if (page && page.scrollTop) page.scrollTop = 0;
  }

  /* ---------------------------- command palette ----------------------------- */

  let cmdOpen = false;

  function buildPaletteItems() {
    const items = [
      { group: "Pages", icon: "sparkle", title: "Create project", sub: "3-step scaffolding wizard", hint: "Alt+1", run: () => { window.location.hash = "#/studio"; } },
      { group: "Pages", icon: "book", title: "Blueprints", sub: "Visual builder, plugins & YAML editor", hint: "Alt+2", run: () => { window.location.hash = "#/blueprints"; } },
      { group: "Pages", icon: "zap", title: "Tools & Cache", sub: "Compilers, runtimes & official generator cache", hint: "Alt+3", run: () => { window.location.hash = "#/tools"; } },
      { group: "Pages", icon: "file", title: "Docs", sub: "Guides, blueprints, MCP setup & CLI reference", hint: "Alt+4", run: () => { window.location.hash = "#/docs"; } },
      { group: "Pages", icon: "sliders", title: "Settings", sub: "Defaults, startup mode, editor & coding agent", hint: "Alt+5", run: () => { window.location.hash = "#/setup"; } },
      { group: "Actions", icon: "plus", title: "New custom blueprint", sub: "Open the visual blueprint builder", hint: "", run: () => { if (M.startNewBlueprint) M.startNewBlueprint(); else window.location.hash = "#/blueprints"; } },
      { group: "Actions", icon: "refresh", title: "Sync all ready generators", sub: "Cache official CLI templates locally", hint: "", run: () => { if (M.syncAllGenerators) M.syncAllGenerators(); else window.location.hash = "#/tools"; } },
      { group: "Actions", icon: "refresh", title: "Rescan system & blueprints", sub: "Refresh detected editors, agents & templates", hint: "", run: async () => { await Promise.all([refreshSystem(), refreshTemplates()]); toast("Rescanned system & blueprints", "success", { timeout: 2200 }); } },
    ];
    for (const bp of state.templates || []) {
      items.push({
        group: "Blueprints",
        icon: bp.source === "custom" ? "sparkle" : "file",
        title: bp.name,
        sub: `${bp.language}${bp.runtime ? ` · ${bp.runtime}` : ""} — ${bp.description || bp.id}`,
        hint: bp.source === "custom" ? "Custom" : bp.category || "",
        keywords: `${bp.id} ${bp.language} ${bp.runtime || ""} ${bp.category || ""} ${(bp.tags || []).join(" ")}`,
        run: () => {
          if (M.openStudioBlueprint) M.openStudioBlueprint(bp.id);
          else window.location.hash = "#/studio";
        },
      });
    }
    return items;
  }

  function openCommandPalette() {
    if (cmdOpen) return;
    cmdOpen = true;
    const allItems = buildPaletteItems();
    let query = "";
    let filtered = allItems;
    let activeIdx = 0;

    const overlay = M.openOverlay({
      className: "cmd-modal",
      label: "Command palette",
      dismissable: true,
      html:
        `<div class="cmd-head">${icon("search")}` +
        `<input type="text" class="cmd-input" id="cmd-input" placeholder="Search blueprints, pages, or actions…" autocomplete="off" spellcheck="false" />` +
        `</div>` +
        `<div class="cmd-list" id="cmd-list" role="listbox"></div>` +
        `<div class="cmd-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div>`,
      onClose: () => { cmdOpen = false; },
    });

    const input = overlay.modal.querySelector("#cmd-input");
    const list = overlay.modal.querySelector("#cmd-list");

    function renderList() {
      const q = query.trim().toLowerCase();
      filtered = !q
        ? allItems
        : allItems.filter((item) =>
            `${item.title} ${item.sub} ${item.group} ${item.keywords || ""}`.toLowerCase().includes(q),
          );
      if (activeIdx >= filtered.length) activeIdx = Math.max(0, filtered.length - 1);
      if (filtered.length === 0) {
        list.innerHTML = `<div class="cmd-empty">No matches for “${esc(query)}”.</div>`;
        return;
      }
      let lastGroup = "";
      list.innerHTML = filtered
        .map((item, i) => {
          const head = item.group !== lastGroup ? `<div class="cmd-group">${esc(item.group)}</div>` : "";
          lastGroup = item.group;
          return (
            head +
            `<button type="button" class="cmd-item${i === activeIdx ? " is-active" : ""}" data-cmd-idx="${i}" role="option" aria-selected="${i === activeIdx}">` +
            icon(item.icon) +
            `<span class="cmd-item-main"><span class="cmd-item-title">${esc(item.title)}</span><span class="cmd-item-sub">${esc(item.sub)}</span></span>` +
            (item.hint ? `<span class="cmd-item-hint">${esc(item.hint)}</span>` : "") +
            `</button>`
          );
        })
        .join("");
      const activeEl = list.querySelector(".cmd-item.is-active");
      if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
    }

    function runIndex(idx) {
      const item = filtered[idx];
      if (!item) return;
      overlay.close(false);
      item.run();
    }

    input.addEventListener("input", () => {
      query = input.value;
      activeIdx = 0;
      renderList();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (filtered.length) { activeIdx = (activeIdx + 1) % filtered.length; renderList(); }
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (filtered.length) { activeIdx = (activeIdx - 1 + filtered.length) % filtered.length; renderList(); }
      } else if (event.key === "Enter") {
        event.preventDefault();
        runIndex(activeIdx);
      }
    });
    list.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-cmd-idx]");
      if (!btn) return;
      runIndex(Number(btn.getAttribute("data-cmd-idx")));
    });

    renderList();
    requestAnimationFrame(() => input.focus());
  }

  function isEditable(target) {
    if (!target || !(target instanceof Element)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function onKeydown(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (cmdOpen) M.dismissTopOverlay();
      else openCommandPalette();
      return;
    }
    if (event.key === "Escape") {
      if (M.hasOpenOverlay()) {
        event.preventDefault();
        M.dismissTopOverlay();
        return;
      }
      if (isEditable(event.target)) {
        const target = event.target.closest("#st-search, #ed-search");
        if (target && target.value) {
          event.preventDefault();
          target.value = "";
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.blur();
        }
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const digit = event.key;
        if (digit === "1") {
          event.preventDefault();
          window.location.hash = "#/studio";
        } else if (digit === "2") {
          event.preventDefault();
          window.location.hash = "#/blueprints";
        } else if (digit === "3") {
          event.preventDefault();
          window.location.hash = "#/tools";
        } else if (digit === "4") {
          event.preventDefault();
          window.location.hash = "#/docs";
        } else if (digit === "5") {
          event.preventDefault();
          window.location.hash = "#/setup";
        }
      }
      return;
    }
    if (event.key === "/" && !M.hasOpenOverlay() && !isEditable(event.target)) {
      if (currentRoute === "studio" && M.focusStudioSearch) {
        event.preventDefault();
        M.focusStudioSearch();
      } else if (currentRoute === "blueprints" && M.focusEditorSearch) {
        event.preventDefault();
        M.focusEditorSearch();
      }
    }
  }

  /* ---------------------------------- boot ---------------------------------- */

  function dismissSplash() {
    const splash = document.getElementById("boot-splash");
    if (!splash) return;
    splash.classList.add("is-done");
    setTimeout(() => splash.remove(), 420);
  }

  function showBootError(err) {
    const root = $("#view-root");
    if (!root) return;
    root.innerHTML =
      `<div class="page"><div class="boot-error">` +
      `<div class="ed-empty-ico" style="margin:0 auto 12px">${icon("alert")}</div>` +
      `<h1>The studio server isn't answering</h1>` +
      `<p>${esc(err && err.message ? err.message : String(err))}${err && err.hint ? ` ${esc(err.hint)}` : ""}</p>` +
      `<button type="button" class="btn btn-teal" id="boot-retry">${icon("refresh")}<span>Try again</span></button>` +
      `</div></div>`;
    const retry = $("#boot-retry");
    if (retry) retry.addEventListener("click", () => boot());
    dismissSplash();
  }

  async function boot() {
    const app = $("#app");
    if (!app) return;
    app.className = "shell";
    app.innerHTML = shellHtml();
    try {
      await Promise.all([refreshSystem(), refreshTemplates()]);
    } catch (err) {
      showBootError(err);
      return;
    }
    booted = true;

    const initialRoute = parseRoute();
    if (!window.location.hash) {
      try {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/${initialRoute}`);
      } catch {
        window.location.hash = `#/${initialRoute}`;
      }
    }
    currentRoute = initialRoute;
    await renderRoute();
    dismissSplash();
  }

  window.addEventListener("hashchange", () => {
    if (!booted) return;
    renderRoute();
  });
  document.addEventListener("keydown", onKeydown);

  M.syncChrome = syncChrome;
  M.refreshSystem = refreshSystem;
  M.refreshTemplates = refreshTemplates;
  M.renderRoute = renderRoute;

  // Pick up the hash the server was opened with (#/blueprints, #/setup, …).
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
