/* Memar Studio — Tools page: compilers/runtimes and integrity-verified generator cache. */
(function () {
  "use strict";

  const M = window.Memar;
  const { esc, icon, api, toast, toastError, fmtBytes, spinner } = M;

  let rootEl = null;
  let toolchains = null;
  let generators = null;
  let cacheStats = null;
  let installingId = null;
  let syncingId = null;
  let bulkBusy = false;

  function healthBadge(gen) {
    if (gen.health === "fresh") {
      const age = gen.ageDays !== null ? ` · ${gen.ageDays}d` : "";
      return `<span class="pill pill-teal">${icon("check")} Fresh · ${gen.cached?.fileCount ?? 0} files${age}</span>`;
    }
    if (gen.health === "outdated") {
      const why = gen.staleReason === "tool-updated" ? "tool updated" : "expired";
      return `<span class="pill pill-gold">${icon("alert")} Outdated (${why})</span>`;
    }
    if (gen.health === "corrupted") {
      return `<span class="pill pill-terra">${icon("alert")} Corrupted (${esc(gen.staleReason || "checksum")})</span>`;
    }
    if (gen.toolInstalled) return `<span class="pill pill-ghost">Ready to sync</span>`;
    return `<span class="pill pill-gold">Needs ${esc(gen.toolchainId)}</span>`;
  }

  function render() {
    if (!rootEl || !rootEl.isConnected) return;

    const genHtml = !generators
      ? `<div class="peek-placeholder">${spinner("spin-xs")}<span>Loading generators…</span></div>`
      : `<div class="row-list">${generators
          .map((gen) => {
            const busy = syncingId === gen.id;
            const shaTip = gen.cached?.sha256 ? `SHA-256: ${gen.cached.sha256.slice(0, 12)}… · ${fmtBytes(gen.cached.bytes || 0)}` : gen.commandPreview;
            return (
              `<div class="row-item">` +
              `<div class="row-main">` +
              `<div class="row-title">${esc(gen.name)} ${healthBadge(gen)}</div>` +
              `<div class="row-sub mono" title="${esc(shaTip)}">${esc(gen.commandPreview)}${gen.cached?.toolVersion ? ` · synced v${esc(gen.cached.toolVersion)}` : ""}</div>` +
              `</div>` +
              `<div class="row-actions">` +
              (gen.cached
                ? `<button type="button" class="btn-icon" data-gen-clear="${esc(gen.id)}" title="Remove cached snapshot"${bulkBusy || syncingId ? " disabled" : ""}>${icon("trash")}</button>`
                : "") +
              `<button type="button" class="btn btn-outline btn-sm" data-gen-sync="${esc(gen.id)}"${!gen.toolInstalled || syncingId || bulkBusy ? " disabled" : ""}>` +
              `${busy ? spinner("spin-xs") : icon("refresh")}<span>${busy ? "Syncing…" : gen.health === "fresh" ? "Refresh" : gen.cached ? "Re-sync" : "Sync & cache"}</span>` +
              `</button></div></div>`
            );
          })
          .join("")}</div>`;

    const tcInstalled = toolchains ? toolchains.filter((t) => t.installed).length : 0;
    const tcTotal = toolchains ? toolchains.length : 0;
    const tcPct = tcTotal ? Math.round((tcInstalled / tcTotal) * 100) : 0;
    const genCached = generators ? generators.filter((g) => g.cached && g.health === "fresh").length : 0;
    const genTotal = generators ? generators.length : 0;
    const genPct = genTotal ? Math.round((genCached / genTotal) * 100) : 0;

    const summaryHtml =
      `<div class="summary-strip">` +
      `<div class="summary-card"><div class="summary-top"><span class="summary-label">Compilers &amp; runtimes</span><span class="summary-value">${toolchains ? `${tcInstalled}/${tcTotal}` : "—"}</span></div>` +
      `<div class="progress-track"><div class="progress-fill" style="width:${tcPct}%"></div></div></div>` +
      `<div class="summary-card"><div class="summary-top"><span class="summary-label">Healthy cached generators${cacheStats ? ` · ${fmtBytes(cacheStats.totalBytes)}` : ""}</span><span class="summary-value">${generators ? `${genCached}/${genTotal}` : "—"}</span></div>` +
      `<div class="progress-track"><div class="progress-fill" style="width:${genPct}%"></div></div></div>` +
      `</div>`;

    const tcHtml = !toolchains
      ? `<div class="peek-placeholder">${spinner("spin-xs")}<span>Scanning compilers and runtimes…</span></div>`
      : `<div class="row-list">${toolchains
          .map((tool) => {
            const busy = installingId === tool.id;
            const status = tool.installed
              ? `<span class="pill pill-teal">${icon("check")} ${esc(tool.version || "Installed")}</span>`
              : `<span class="pill pill-gold">Missing</span>`;
            let action = "";
            if (!tool.installed) {
              action = tool.canAutoInstall && tool.installMethod
                ? `<button type="button" class="btn btn-teal btn-sm" data-tool-install="${esc(tool.id)}"${installingId ? " disabled" : ""}>${busy ? spinner("spin-xs") : icon("download")}<span>${busy ? "Installing…" : "Install"}</span></button>`
                : `<a class="btn btn-outline btn-sm" href="${esc(tool.officialUrl)}" target="_blank" rel="noreferrer noopener">Official site ↗</a>`;
            }
            return (
              `<div class="row-item">` +
              `<div class="row-main">` +
              `<div class="row-title">${esc(tool.name)} ${status}</div>` +
              `<div class="row-sub">${esc(tool.installed ? tool.path || "" : tool.canAutoInstall && tool.installMethod ? tool.installMethod.source : tool.manualNote || tool.officialUrl)}</div>` +
              `</div>` +
              `<div class="row-actions">${action}</div>` +
              `</div>`
            );
          })
          .join("")}</div>`;

    rootEl.innerHTML =
      `<div class="page">` +
      `<header class="page-head">` +
      `<div><div class="eyebrow">Tools</div><h1 class="page-title">Compilers &amp; generator cache</h1>` +
      `<p class="page-sub">Verify installed toolchains, install missing ones from official sources, and manage SHA-256 verified upstream template caches.</p></div>` +
      `<div class="page-actions"><button type="button" class="btn btn-outline btn-sm" data-tools-refresh>${icon("refresh")}<span>Rescan</span></button></div>` +
      `</header>` +

      summaryHtml +

      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">Official live generators</div>` +
      `<div class="card-sub">Schema v${cacheStats?.schemaVersion ?? 2} · TTL ${cacheStats?.ttlDays ?? 14} days · atomic writes with SHA-256 verification</div></div>` +
      `<div class="row-actions">` +
      (cacheStats && cacheStats.corrupted > 0
        ? `<button type="button" class="btn btn-outline btn-sm" data-gen-prune${bulkBusy ? " disabled" : ""}>Prune corrupted</button>`
        : "") +
      `<button type="button" class="btn btn-teal btn-sm" data-gen-sync-all${bulkBusy || syncingId ? " disabled" : ""}>${bulkBusy ? spinner("spin-xs") : icon("refresh")}<span>${bulkBusy ? "Syncing…" : "Sync all ready"}</span></button>` +
      `</div></div>` +
      genHtml +
      `</section>` +

      `<section class="card">` +
      `<div class="card-head"><div><div class="card-title">Language compilers &amp; runtimes</div><div class="card-sub">${toolchains ? `${tcInstalled} of ${tcTotal} installed on this machine` : "Checking PATH…"}</div></div></div>` +
      tcHtml +
      `</section>` +
      `</div>`;
  }

  async function loadAll() {
    try {
      const [tc, gn] = await Promise.all([api("/api/toolchains"), api("/api/generators")]);
      toolchains = tc.toolchains || [];
      generators = gn.generators || [];
      cacheStats = gn.stats || null;
    } catch (err) {
      toastError(err);
    }
    render();
  }

  async function syncGen(id) {
    if (syncingId || bulkBusy) return;
    syncingId = id;
    render();
    try {
      const res = await api("/api/generators/sync", { method: "POST", body: { id } });
      toast(`Cached ${res.fileCount} files (SHA-256 verified)`, "success", { timeout: 3200 });
      await Promise.all([M.refreshTemplates(), loadAll()]);
    } catch (err) {
      toastError(err);
    } finally {
      syncingId = null;
      render();
    }
  }

  async function syncAll() {
    if (bulkBusy || syncingId) return;
    bulkBusy = true;
    render();
    try {
      const res = await api("/api/generators/sync-all", { method: "POST", body: {} });
      toast(`Synced ${res.synced.length} generator(s)${res.failed.length ? ` · ${res.failed.length} failed` : ""}`, res.failed.length ? "info" : "success", { timeout: 3600 });
      await Promise.all([M.refreshTemplates(), loadAll()]);
    } catch (err) {
      toastError(err);
    } finally {
      bulkBusy = false;
      render();
    }
  }

  async function pruneCache() {
    try {
      const res = await api("/api/generators/prune", { method: "POST", body: {} });
      toast(`Pruned ${res.pruned.length} entries (${fmtBytes(res.freedBytes)} freed)`, "success");
      await Promise.all([M.refreshTemplates(), loadAll()]);
    } catch (err) {
      toastError(err);
    }
  }

  async function clearCache(id) {
    try {
      const res = await api(`/api/generators/cache/${encodeURIComponent(id)}?removeFile=true`, { method: "DELETE" });
      toast(`Cleared cache (${fmtBytes(res.freedBytes)} freed)`, "info");
      await Promise.all([M.refreshTemplates(), loadAll()]);
    } catch (err) {
      toastError(err);
    }
  }

  async function installTool(id) {
    const tool = (toolchains || []).find((t) => t.id === id);
    if (!tool || !tool.installMethod || installingId) return;
    const ok = await M.confirmDialog({
      title: `Install ${tool.name}?`,
      message: `Source: ${tool.installMethod.source}\n\nCommand:\n${tool.installMethod.command}`,
      confirmLabel: "Install now",
      cancelLabel: "Cancel",
      icon: "download",
    });
    if (!ok) return;
    installingId = id;
    render();
    try {
      const res = await api("/api/toolchains/install", { method: "POST", body: { id, confirm: true } });
      const installed = res.installed ?? res.result?.ok ?? res.ok;
      toast(installed ? `${tool.name} installed` : `Installer exited (${res.result?.exitCode})`, installed ? "success" : "info");
      await loadAll();
    } catch (err) {
      toastError(err);
    } finally {
      installingId = null;
      render();
    }
  }

  function onClick(event) {
    const btn = event.target.closest("button");
    if (!btn) return;
    if (btn.hasAttribute("data-tools-refresh")) { loadAll(); return; }
    if (btn.hasAttribute("data-gen-sync-all")) { syncAll(); return; }
    if (btn.hasAttribute("data-gen-prune")) { pruneCache(); return; }
    const clearId = btn.getAttribute("data-gen-clear");
    if (clearId) { clearCache(clearId); return; }
    const genId = btn.getAttribute("data-gen-sync");
    if (genId) { syncGen(genId); return; }
    const toolId = btn.getAttribute("data-tool-install");
    if (toolId) { installTool(toolId); }
  }

  let pendingSyncAll = false;

  async function mount(root, ctx) {
    rootEl = root;
    root.addEventListener("click", onClick, { signal: ctx.signal });
    render();
    await loadAll();
    if (pendingSyncAll && !ctx.signal.aborted) {
      pendingSyncAll = false;
      syncAll();
    }
  }

  M.syncAllGenerators = function () {
    if (window.location.hash !== "#/tools") {
      pendingSyncAll = true;
      window.location.hash = "#/tools";
    } else {
      syncAll();
    }
  };
  M.views.tools = { mount };
})();
