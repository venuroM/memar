/* Memar Studio — Built-in Markdown Docs viewer (zero dependencies, XSS-safe). */
(function () {
  "use strict";

  const M = window.Memar;
  const { esc, icon, api, spinner } = M;

  let rootEl = null;
  let docs = [];
  let activeSlug = "getting-started";
  let activeDoc = null;
  let loading = false;

  function safeUrl(raw) {
    const s = String(raw || "").trim();
    if (/^https?:\/\//i.test(s) || s.startsWith("#") || s.startsWith("/")) return s;
    return "#";
  }

  function renderInline(raw) {
    let out = esc(raw);
    const codeTokens = [];
    out = out.replace(/`([^`]+)`/g, (_m, code) => {
      const idx = codeTokens.push(`<code>${code}</code>`) - 1;
      return `\u0000CODE${idx}\u0000`;
    });
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
      const unescapedHref = href.replace(/&amp;/g, "&");
      const url = safeUrl(unescapedHref);
      const ext = /^https?:\/\//i.test(url) ? ' target="_blank" rel="noreferrer noopener"' : "";
      return `<a href="${esc(url)}"${ext}>${label}</a>`;
    });
    return out.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeTokens[Number(i)]);
  }

  function renderMarkdown(md) {
    const lines = String(md || "").split(/\r?\n/);
    const html = [];
    let i = 0;
    let codeBlockIdx = 0;

    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(/^```(\w*)/);
      if (fence) {
        const lang = fence[1] || "";
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++;
        const rawCode = buf.join("\n");
        const id = `doc-code-${codeBlockIdx++}`;
        html.push(
          `<div class="md-code">` +
          `<div class="md-code-head"><span>${esc(lang || "text")}</span>` +
          `<button type="button" class="md-copy-btn" data-md-copy="${id}">${icon("copy")}<span>Copy</span></button></div>` +
          `<pre id="${id}"><code>${esc(rawCode)}</code></pre>` +
          `</div>`,
        );
        continue;
      }

      if (line.trim() === "") { i++; continue; }

      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        i++;
        continue;
      }

      if (/^\|.*\|$/.test(line.trim()) && i + 1 < lines.length && /^\|[\s-:|]+\|$/.test(lines[i + 1].trim())) {
        const parseRow = (row) => row.trim().slice(1, -1).split("|").map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
          bodyRows.push(parseRow(lines[i]));
          i++;
        }
        html.push(
          `<div class="md-table-wrap"><table class="md-table">` +
          `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>` +
          `<tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`).join("")}</tbody>` +
          `</table></div>`,
        );
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quote = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quote.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        html.push(`<blockquote>${renderInline(quote.join(" "))}</blockquote>`);
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^(#{1,3}\s|```|\s*[-*]\s|\s*\d+\.\s|>\s?|\|.*\|)/.test(lines[i])
      ) {
        para.push(lines[i]);
        i++;
      }
      if (para.length) html.push(`<p>${renderInline(para.join(" "))}</p>`);
      else i++;
    }

    return html.join("\n");
  }

  function render() {
    if (!rootEl || !rootEl.isConnected) return;
    const navHtml = docs
      .map(
        (d) =>
          `<button type="button" class="docs-nav-item${d.slug === activeSlug ? " is-active" : ""}" data-doc-slug="${esc(d.slug)}">` +
          `<span class="docs-nav-title">${esc(d.title)}</span>` +
          `<span class="docs-nav-sub">${esc(d.summary)}</span>` +
          `</button>`,
      )
      .join("");

    const articleHtml = loading || !activeDoc
      ? `<div class="peek-placeholder">${spinner("spin-xs")}<span>Loading guide…</span></div>`
      : `<article class="md-prose">${renderMarkdown(activeDoc.content)}</article>`;

    rootEl.innerHTML =
      `<div class="docs-shell">` +
      `<aside class="docs-sidebar">` +
      `<div class="docs-side-head"><div class="eyebrow">Documentation</div><div class="docs-side-sub">Rendered from <code>docs/*.md</code></div></div>` +
      `<nav class="docs-nav" aria-label="Documentation topics">${navHtml}</nav>` +
      `<div class="docs-side-foot">Also in terminal: <code>memar docs</code> · TUI: <kbd>?</kbd></div>` +
      `</aside>` +
      `<main class="docs-main">${articleHtml}</main>` +
      `</div>`;
  }

  async function selectDoc(slug) {
    activeSlug = slug;
    loading = true;
    render();
    try {
      const res = await api(`/api/docs/${encodeURIComponent(slug)}`);
      activeDoc = res.doc;
    } catch (err) {
      activeDoc = { title: "Error", content: `# Could not load guide\n\n${err && err.message ? err.message : String(err)}` };
    } finally {
      loading = false;
      render();
    }
  }

  function onClick(event) {
    const copyBtn = event.target.closest("[data-md-copy]");
    if (copyBtn) {
      const pre = rootEl.querySelector(`#${copyBtn.getAttribute("data-md-copy")}`);
      if (pre) M.copyWithToast(pre.textContent || "", "Copied snippet");
      return;
    }
    const navBtn = event.target.closest("[data-doc-slug]");
    if (navBtn) {
      selectDoc(navBtn.getAttribute("data-doc-slug"));
    }
  }

  async function mount(root, ctx) {
    rootEl = root;
    root.addEventListener("click", onClick, { signal: ctx.signal });
    if (docs.length === 0) {
      render();
      const res = await api("/api/docs");
      docs = res.docs || [];
    }
    if (!activeSlug && docs[0]) activeSlug = docs[0].slug;
    await selectDoc(activeSlug);
  }

  M.openDoc = (slug) => {
    if (slug) activeSlug = slug;
    if (window.location.hash !== "#/docs") window.location.hash = "#/docs";
    else selectDoc(activeSlug);
  };
  M.views.docs = { mount };
})();
