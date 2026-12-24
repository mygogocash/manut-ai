// Pre-built static server for `apps/web/e2e` (launched by `playwright.config.ts`).
//
// Serving Playwright tests from Vite's dev server forced every fresh browser context to load 240 to 290 unbundled
// ES modules over HTTP (over 220,000 module requests per engine). Building the practice bundles once at server start
// into a private temporary directory, loading the output into memory and removing the temporary directory keeps every
// test context isolated while cutting each navigation to a handful of cached bundle files.
//
// Two `/app/` bundles are built side by side: the default build (`VITE_MOBILE_SHELL=""`) for `/app/` and a shell build
// (`VITE_MOBILE_SHELL="1"`, assets under `/assets-shell/`) for `/app/?shell=1`. That preserves `src/app/shellSwitch.ts`
// unchanged in production while letting both modes run on one port. Every `e2e/*.html` phone fixture is discovered
// automatically from disk so new fixtures never need manual registration here.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build, loadConfigFromFile } from "vite";
import { contentTypeFor, resolveE2eResponse } from "./serveRoutes.ts";

const E2E_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = dirname(E2E_DIR);
const DEFAULT_LATENCY_MS = "20";
const VAULT_ENTRY = "e2e-mac-vault";

/** Reads the `--port` CLI flag, falling back to `MANUT_WEB_PORT` or 5417. */
function readPort(argv) {
  const index = argv.indexOf("--port");
  const raw = index >= 0 ? argv[index + 1] : (process.env.MANUT_WEB_PORT ?? "5417");
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid E2E server port: ${String(raw)}`);
  }
  return port;
}

/** Discovers every `apps/web/e2e/*.html` fixture so new phone harnesses are bundled automatically. */
function discoverHarnessInputs() {
  const entries = {};
  for (const name of readdirSync(E2E_DIR).filter((file) => file.endsWith(".html")).sort()) {
    entries[`e2e-${name.slice(0, -".html".length)}`] = join(E2E_DIR, name);
  }
  return entries;
}

/** Loads fresh plugin instances and workspace aliases directly from `apps/web/vite.config.ts` so aliases never drift. */
async function loadBaseConfig() {
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, join(WEB_DIR, "vite.config.ts"), WEB_DIR);
  if (!loaded) throw new Error("Could not load apps/web/vite.config.ts");
  return loaded.config;
}

/** Recursively collects all built files from `rootDir` into `files` keyed by normalized leading-slash URL path. */
function collectFiles(rootDir, currentDir, files, skipPaths) {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, full, files, skipPaths);
      continue;
    }
    const rel = relative(rootDir, full).split(sep).join(posix.sep);
    const urlPath = `/${rel}`;
    if (skipPaths.has(urlPath)) continue;
    files.set(urlPath, {
      body: readFileSync(full),
      contentType: contentTypeFor(urlPath),
      immutable: urlPath.startsWith("/assets/") || urlPath.startsWith("/assets-shell/"),
    });
  }
}

/** Builds both practice variants (shell-off + harnesses + vault, and shell-on `/app/`) and loads them into memory. */
async function buildAssets() {
  const latencyMs = process.env.MANUT_E2E_LATENCY_MS ?? DEFAULT_LATENCY_MS;
  const workDir = mkdtempSync(join(tmpdir(), "manut-web-e2e-"));
  const siteDir = join(workDir, "site");
  const shellDir = join(workDir, "shell");

  const cleanup = () => rmSync(workDir, { recursive: true, force: true });
  const abortOnSignal = (code) => () => {
    cleanup();
    process.exit(code);
  };
  const onSigTerm = abortOnSignal(143);
  const onSigInt = abortOnSignal(130);
  process.once("SIGTERM", onSigTerm);
  process.once("SIGINT", onSigInt);

  try {
    const siteBase = await loadBaseConfig();
    await build({
      root: WEB_DIR,
      configFile: false,
      envFile: false,
      logLevel: "error",
      plugins: siteBase.plugins,
      resolve: siteBase.resolve,
      define: {
        "import.meta.env.VITE_API_ORIGIN": JSON.stringify(""),
        "import.meta.env.VITE_MOBILE_SHELL": JSON.stringify("0"),
        "import.meta.env.VITE_PRACTICE_LATENCY_MS": JSON.stringify(latencyMs),
      },
      build: {
        outDir: siteDir,
        emptyOutDir: true,
        sourcemap: false,
        reportCompressedSize: false,
        copyPublicDir: true,
        rolldownOptions: {
          // Keep `indexedDbVault` exported from `/src/app/mac/vault.ts` for `e2e/mac-vault.spec.ts`.
          preserveEntrySignatures: "exports-only",
          input: {
            main: join(WEB_DIR, "index.html"),
            app: join(WEB_DIR, "app/index.html"),
            ...discoverHarnessInputs(),
            [VAULT_ENTRY]: join(WEB_DIR, "src/app/mac/vault.ts"),
          },
          output: {
            entryFileNames: (chunk) =>
              chunk.name === VAULT_ENTRY ? "src/app/mac/vault.ts" : "assets/[name]-[hash].js",
          },
        },
      },
    });

    const shellBase = await loadBaseConfig();
    await build({
      root: WEB_DIR,
      configFile: false,
      envFile: false,
      logLevel: "error",
      plugins: shellBase.plugins,
      resolve: shellBase.resolve,
      define: {
        "import.meta.env.VITE_API_ORIGIN": JSON.stringify(""),
        "import.meta.env.VITE_MOBILE_SHELL": JSON.stringify("1"),
        "import.meta.env.VITE_PRACTICE_LATENCY_MS": JSON.stringify(latencyMs),
      },
      build: {
        outDir: shellDir,
        emptyOutDir: true,
        assetsDir: "assets-shell",
        sourcemap: false,
        reportCompressedSize: false,
        copyPublicDir: false,
        rolldownOptions: {
          input: {
            app: join(WEB_DIR, "app/index.html"),
          },
          output: {
            entryFileNames: "assets-shell/[name]-[hash].js",
          },
        },
      },
    });

    const files = new Map();
    collectFiles(siteDir, siteDir, files, new Set(["/index.html", "/app/index.html"]));
    collectFiles(shellDir, shellDir, files, new Set(["/app/index.html"]));
    return {
      indexHtml: readFileSync(join(siteDir, "index.html")),
      appHtml: readFileSync(join(siteDir, "app/index.html")),
      appShellHtml: readFileSync(join(shellDir, "app/index.html")),
      files,
    };
  } finally {
    process.off("SIGTERM", onSigTerm);
    process.off("SIGINT", onSigInt);
    cleanup();
  }
}

async function main() {
  const port = readPort(process.argv.slice(2));
  const assets = await buildAssets();

  const server = createServer((req, res) => {
    const reply = resolveE2eResponse(req.method, req.url, assets);
    const headers = {
      "Content-Type": reply.contentType,
      "Content-Length": String(reply.body.byteLength),
      "Cache-Control": reply.cacheControl,
      "X-Content-Type-Options": "nosniff",
    };
    if (reply.allow) headers.Allow = reply.allow;
    res.writeHead(reply.status, headers);
    res.end(req.method === "HEAD" ? undefined : reply.body);
  });

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
  };
  process.on("SIGTERM", close);
  process.on("SIGINT", close);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
