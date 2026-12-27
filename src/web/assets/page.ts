/** Static HTML shell for the Memar web studio (embedded into the binary at build time). */
export const indexHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="theme-color" content="#f8fafc" />
    <title>Memar — Architecture-first project scaffolding</title>
    <meta
      name="description"
      content="Memar is an architecture-first scaffolding studio: choose an idiomatic blueprint, shape it, and create your project with a dedicated coding agent."
    />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="stylesheet" href="/assets/app.css" />
  </head>
  <body>
    <div id="app" class="shell">
      <div class="boot-splash" id="boot-splash">
        <div class="boot-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="46" height="46">
            <rect width="32" height="32" rx="9" fill="#0f172a" />
            <path d="M9 24V15a7 7 0 0 1 14 0v9" fill="none" stroke="#f8fafc" stroke-width="2.2" stroke-linecap="round" />
            <path d="M13 24v-7a3 3 0 0 1 6 0v7" fill="none" stroke="#14b8a6" stroke-width="2" stroke-linecap="round" />
            <path d="M16 5.5l2.2 2.2L16 9.9l-2.2-2.2z" fill="#f59e0b" />
          </svg>
        </div>
        <div class="boot-word">memar <span lang="fa" dir="rtl">معمار</span></div>
        <div class="boot-note">Opening the studio…</div>
      </div>
    </div>
    <div id="overlay-root"></div>
    <div id="toasts" class="toasts" role="status" aria-live="polite" aria-atomic="false"></div>
    <noscript>
      <div class="noscript">Memar Studio needs JavaScript enabled. You can also use the CLI: <code>memar --help</code>.</div>
    </noscript>
    <script src="/assets/core.js" defer></script>
    <script src="/assets/picker.js" defer></script>
    <script src="/assets/studio.js" defer></script>
    <script src="/assets/editor.js" defer></script>
    <script src="/assets/tools.js" defer></script>
    <script src="/assets/docs.js" defer></script>
    <script src="/assets/setup.js" defer></script>
    <script src="/assets/app.js" defer></script>
  </body>
</html>
`;
