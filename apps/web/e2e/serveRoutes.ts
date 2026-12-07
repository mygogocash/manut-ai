/// Pure HTTP route resolution for the pre-built E2E static server (e2e/serve.mjs).
///
/// The browser specs open both `/app/` (mobile shell off) and `/app/?shell=1` (mobile shell on) against one server,
/// alongside the main SPA (`/approve/*`, `/delete/*`, `/join/*`, `/ops`, `/open/*`, `/shared/*`), Vite-only phone
/// fixtures under `/e2e/*.html`, and the `/src/app/mac/vault.ts` IndexedDB check. Separating the routing rules into
/// this pure module keeps every path rule testable under Vitest without starting a server.

export type StaticAsset = {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly immutable: boolean;
};

export type E2eAssets = {
  readonly indexHtml: Uint8Array;
  readonly appHtml: Uint8Array;
  readonly appShellHtml: Uint8Array;
  readonly files: ReadonlyMap<string, StaticAsset>;
};

export type E2eResponse = {
  readonly status: number;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly body: Uint8Array;
  readonly allow?: string;
};

const TEXT_ENCODER = new TextEncoder();
const HTML_TYPE = "text/html; charset=utf-8";
const PLAIN_TYPE = "text/plain; charset=utf-8";
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const MISSING_ASSET_EXT = /\.(?:js|mjs|css|map|png|svg|ico|webp|jpg|jpeg|woff2?|json|webmanifest|wasm)$/i;
const STRICT_STATIC_PREFIXES = ["/assets/", "/assets-shell/", "/e2e/", "/src/"] as const;

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": HTML_TYPE,
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".txt": PLAIN_TYPE,
};

/// Returns the Content-Type header for a built file path. TypeScript paths such as `/src/app/mac/vault.ts` are served
/// as compiled ES modules for browsers that dynamically import them by source path.
export function contentTypeFor(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  const ext = filePath.slice(dot).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function htmlResponse(body: Uint8Array): E2eResponse {
  return { status: 200, contentType: HTML_TYPE, cacheControl: "no-store", body };
}

function notFound(): E2eResponse {
  return { status: 404, contentType: PLAIN_TYPE, cacheControl: "no-store", body: TEXT_ENCODER.encode("Not Found") };
}

/// Resolves one incoming HTTP request against the in-memory built E2E bundles. Because every static lookup is an exact
/// Map lookup rather than a filesystem read, path traversal cannot escape the built bundle set.
export function resolveE2eResponse(method: string | undefined, rawUrl: string | undefined, assets: E2eAssets): E2eResponse {
  if (method !== "GET" && method !== "HEAD") {
    return {
      status: 405,
      contentType: PLAIN_TYPE,
      cacheControl: "no-store",
      body: TEXT_ENCODER.encode("Method Not Allowed"),
      allow: "GET, HEAD",
    };
  }

  let url: URL;
  try {
    url = new URL(rawUrl ?? "/", "http://127.0.0.1");
  } catch {
    return { status: 400, contentType: PLAIN_TYPE, cacheControl: "no-store", body: TEXT_ENCODER.encode("Bad Request") };
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    // Malformed percent-encoding (such as `/approve/%E0%A4%A` in the router tests) falls through to the SPA so the
    // client router renders its not-found page instead of crashing the static server.
    pathname = url.pathname;
  }

  const wantsShell = url.searchParams.get("shell") === "1";

  if (pathname === "/app" || pathname === "/app/" || pathname === "/app/index.html") {
    return htmlResponse(wantsShell ? assets.appShellHtml : assets.appHtml);
  }

  const file = assets.files.get(pathname);
  if (file) {
    return {
      status: 200,
      contentType: file.contentType,
      cacheControl: file.immutable ? IMMUTABLE_CACHE : "no-cache",
      body: file.body,
    };
  }

  if (pathname.startsWith("/app/")) {
    if (MISSING_ASSET_EXT.test(pathname)) return notFound();
    return htmlResponse(wantsShell ? assets.appShellHtml : assets.appHtml);
  }

  if (STRICT_STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return notFound();
  }

  return htmlResponse(assets.indexHtml);
}
