import type { Server } from "bun";
import appCss from "./assets/app.css" with { type: "text" };
import appJs from "./assets/app.js" with { type: "text" };
import coreJs from "./assets/core.js" with { type: "text" };
import docsJs from "./assets/docs.js" with { type: "text" };
import editorJs from "./assets/editor.js" with { type: "text" };
import faviconSvg from "./assets/favicon.svg" with { type: "text" };
import { indexHtml } from "./assets/page.ts";
import pickerJs from "./assets/picker.js" with { type: "text" };
import setupJs from "./assets/setup.js" with { type: "text" };
import studioJs from "./assets/studio.js" with { type: "text" };
import toolsJs from "./assets/tools.js" with { type: "text" };
import { loadConfig } from "../core/config.ts";
import { MemarError, errorMessage } from "../core/errors.ts";
import { errorResponse, handleApi } from "./api.ts";

const HTML_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const CSS_HEADERS: Record<string, string> = {
  "Content-Type": "text/css; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
};

const JS_HEADERS: Record<string, string> = {
  "Content-Type": "text/javascript; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
};

const SVG_HEADERS: Record<string, string> = {
  "Content-Type": "image/svg+xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600",
  "X-Content-Type-Options": "nosniff",
};

function isInUseError(error: unknown): boolean {
  const candidate = error as { code?: string; errno?: string; message?: string } | undefined;
  if (!candidate) return false;
  if (candidate.code === "EADDRINUSE" || candidate.errno === "EADDRINUSE") return true;
  const message = errorMessage(error);
  return /EADDRINUSE|address already in use|port .* in use/i.test(message);
}

export interface WebServerOptions {
  /** Preferred port. 0 asks the OS for a free port; a busy port rolls to the next one. */
  port?: number;
  /** Interface to bind. Defaults to 127.0.0.1. */
  host?: string;
  /** How many consecutive ports to try when the preferred one is busy. */
  maxPortAttempts?: number;
}

export interface RunningWebServer {
  server: Server<unknown>;
  port: number;
  host: string;
  url: string;
  /** Ports tried before the server bound (empty when the preferred port was free). */
  triedPorts: number[];
  stop: () => void;
}

function isAllowedHostname(hostname: string, boundHost: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "127.0.0.1" || lower === "localhost" || lower === "[::1]" || lower === "::1") return true;
  if (boundHost && boundHost !== "0.0.0.0" && boundHost !== "::" && lower === boundHost.toLowerCase()) return true;
  return false;
}

function isAllowedRequest(req: Request, url: URL, boundHost: string): boolean {
  if (!isAllowedHostname(url.hostname, boundHost)) return false;
  const fetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients (curl, CLI smoke tests)
  try {
    const parsed = new URL(origin);
    return parsed.host === url.host && isAllowedHostname(parsed.hostname, boundHost);
  } catch {
    return false;
  }
}

function createFetchHandler(boundHost: string): (req: Request) => Promise<Response> {
  return async function fetchHandler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const method = req.method.toUpperCase();

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (!isAllowedRequest(req, url, boundHost)) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "BAD_REQUEST", message: "Cross-origin or untrusted host requests are not allowed." } }),
          { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } },
        );
      }
      return handleApi(req, url);
    }

    if (url.pathname === "/healthz") {
      return new Response("ok\n", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }

    if (method !== "GET" && method !== "HEAD") {
      return new Response("Method Not Allowed\n", {
        status: 405,
        headers: { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" },
      });
    }

    const empty = method === "HEAD";
    switch (url.pathname) {
      case "/":
      case "/index.html":
      case "/studio":
      case "/blueprints":
      case "/tools":
      case "/docs":
      case "/setup":
      case "/settings":
        return new Response(empty ? null : indexHtml, { headers: HTML_HEADERS });
      case "/assets/app.css":
        return new Response(empty ? null : appCss, { headers: CSS_HEADERS });
      case "/assets/app.js":
        return new Response(empty ? null : appJs, { headers: JS_HEADERS });
      case "/assets/core.js":
        return new Response(empty ? null : coreJs, { headers: JS_HEADERS });
      case "/assets/picker.js":
        return new Response(empty ? null : pickerJs, { headers: JS_HEADERS });
      case "/assets/studio.js":
        return new Response(empty ? null : studioJs, { headers: JS_HEADERS });
      case "/assets/editor.js":
        return new Response(empty ? null : editorJs, { headers: JS_HEADERS });
      case "/assets/setup.js":
        return new Response(empty ? null : setupJs, { headers: JS_HEADERS });
      case "/assets/tools.js":
        return new Response(empty ? null : toolsJs, { headers: JS_HEADERS });
      case "/assets/docs.js":
        return new Response(empty ? null : docsJs, { headers: JS_HEADERS });
      case "/favicon.svg":
      case "/favicon.ico":
        return new Response(empty ? null : faviconSvg, { headers: SVG_HEADERS });
      default:
        break;
    }

    return new Response("Not Found\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  };
}

/**
 * Start the browser studio. Tries the preferred port (CLI option, else config webPort,
 * else 4310) and moves to the next free port when it is busy.
 */
export function startWebServer(options: WebServerOptions = {}): RunningWebServer {
  const host = options.host?.trim() || "127.0.0.1";
  const preferred = options.port ?? loadConfig().webPort ?? 4310;
  if (!Number.isInteger(preferred) || preferred < 0 || preferred > 65535) {
    throw new MemarError("USAGE", `Invalid port "${preferred}". Use a number between 1 and 65535.`);
  }
  const attempts = Math.max(1, options.maxPortAttempts ?? 20);
  const triedPorts: number[] = [];
  let server: Server<unknown> | undefined;
  let lastError: unknown;

  const candidates: number[] = [];
  if (preferred === 0) {
    candidates.push(0);
  } else {
    for (let offset = 0; offset < attempts; offset++) {
      const candidate = preferred + offset;
      if (candidate > 65535) break;
      candidates.push(candidate);
    }
    if (!candidates.includes(0)) candidates.push(0);
  }

  const fetchHandler = createFetchHandler(host);

  for (const port of candidates) {
    try {
      server = Bun.serve({
        port,
        hostname: host,
        development: false,
        fetch: fetchHandler,
        error(error) {
          return errorResponse(error);
        },
      });
      break;
    } catch (error) {
      lastError = error;
      if (isInUseError(error) && port !== 0) {
        triedPorts.push(port);
        continue;
      }
      throw new MemarError(
        "IO_ERROR",
        `Could not start the web studio on ${host}:${port}: ${errorMessage(error)}`,
        {
          hint: port === 0 ? "Check that the host address is valid." : `Try another port: memar web --port <number>`,
          cause: error,
        },
      );
    }
  }

  if (!server) {
    throw new MemarError(
      "IO_ERROR",
      `Could not find a free port near ${preferred}: ${errorMessage(lastError)}`,
      { hint: "Pass an explicit port with --port, for example: memar web --port 4320", cause: lastError },
    );
  }

  const boundPort = server.port ?? preferred;
  const displayHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const url = `http://${displayHost.includes(":") ? `[${displayHost}]` : displayHost}:${boundPort}`;

  return {
    server,
    port: boundPort,
    host,
    url,
    triedPorts,
    stop: () => {
      server!.stop(true);
    },
  };
}
