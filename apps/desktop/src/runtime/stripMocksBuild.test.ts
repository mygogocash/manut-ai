// Verifies perf refactor #5: production desktop builds strip browser-only session mocks (`sessions/host.mock.ts`,
// `settings/agents/mockAcpRegistry.json`, `code/mockMoved.ts`) behind `__MANUT_MOCKS__`, and keep Desktop Practice
// mode (`runtime/mock/*`) off the main first-load chunk in its own lazy chunk so Connected starts never parse it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, normalizePath } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripBrowserMocks } from "../sessions/stripBrowserMocks";

const root = fileURLToPath(new URL("../..", import.meta.url));

type ViteConfigFn = (env: { command: "build" | "serve"; mode: string }) => {
  define: Record<string, string>;
  plugins: Array<{ name?: string } | false | null | undefined>;
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("desktop mock build gating", () => {
  it("sets __MANUT_MOCKS__ false on production build, true on dev/test serve, and true on opt-in build", async () => {
    vi.stubEnv("MANUT_INCLUDE_MOCKS", "");
    vi.resetModules();
    const cfg = (await import("../../vite.config")).default as unknown as ViteConfigFn;

    const prod = cfg({ command: "build", mode: "production" });
    expect(prod.define.__MANUT_MOCKS__).toBe("false");
    expect(prod.plugins.some((p) => p && typeof p === "object" && p.name === "manut:strip-browser-mocks")).toBe(true);

    const serve = cfg({ command: "serve", mode: "development" });
    expect(serve.define.__MANUT_MOCKS__).toBe("true");
    expect(serve.plugins.some((p) => p && typeof p === "object" && p.name === "manut:strip-browser-mocks")).toBe(false);

    vi.stubEnv("MANUT_INCLUDE_MOCKS", "1");
    vi.resetModules();
    const optInCfg = (await import("../../vite.config")).default as unknown as ViteConfigFn;
    const optIn = optInCfg({ command: "build", mode: "production" });
    expect(optIn.define.__MANUT_MOCKS__).toBe("true");
    expect(optIn.plugins.some((p) => p && typeof p === "object" && p.name === "manut:strip-browser-mocks")).toBe(false);
  });

  it("allows host.ts to resolve ./host.mock to a pure stub and rejects direct production imports of browser-only mocks", async () => {
    const plugin = stripBrowserMocks();
    const configResolved = plugin.configResolved as (config: { root: string }) => void;
    configResolved({ root });

    const resolveId = plugin.resolveId as (
      this: { resolve: (s: string, i?: string) => Promise<{ id: string } | null>; error: (msg: string) => never },
      source: string,
      importer?: string,
    ) => Promise<unknown>;

    const hostFile = normalizePath(join(root, "src", "sessions", "host.ts"));
    const hostMockFile = normalizePath(join(root, "src", "sessions", "host.mock.ts"));
    const registryFile = normalizePath(join(root, "src", "settings", "agents", "mockAcpRegistry.json"));
    const movedFile = normalizePath(join(root, "src", "code", "mockMoved.ts"));
    const otherFile = normalizePath(join(root, "src", "pages", "Other.ts"));

    const ctx = (target: string) => ({
      resolve: async () => ({ id: target }),
      error: (msg: string): never => {
        throw new Error(msg);
      },
    });

    // `sessions/host.ts` receives a side-effect-free virtual stub so Rolldown drops unused `MockHost` re-exports.
    const stubbed = await resolveId.call(ctx(hostMockFile), "./host.mock", hostFile);
    expect(stubbed).toEqual({ id: "\0manut-stripped-host-mock", moduleSideEffects: false });

    const load = plugin.load as (id: string) => { code: string } | null;
    const loaded = load("\0manut-stripped-host-mock");
    expect(loaded?.code).toContain("MockHost");

    // Any other module importing browser-only mocks fails the production build loudly.
    await expect(resolveId.call(ctx(hostMockFile), "../sessions/host.mock", otherFile)).rejects.toThrow("Browser-only mock module");
    await expect(resolveId.call(ctx(registryFile), "../settings/agents/mockAcpRegistry.json", otherFile)).rejects.toThrow("Browser-only mock module");
    await expect(resolveId.call(ctx(movedFile), "../code/mockMoved", otherFile)).rejects.toThrow("Browser-only mock module");
  });

  it("strips browser-only mocks from production dist and splits Practice mode out of the main first-load chunk", async () => {
    vi.stubEnv("MANUT_INCLUDE_MOCKS", "");
    const result = await build({
      root,
      configFile: `${root}/vite.config.ts`,
      logLevel: "error",
      build: { write: false, sourcemap: false },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const chunks = outputs.flatMap((out) => ("output" in out ? out.output.filter((item) => item.type === "chunk") : []));
    expect(chunks.length).toBeGreaterThan(1);

    // No browser-only mock chunk or marker may appear anywhere in the shipped bundle.
    expect(chunks.some((c) => c.fileName.includes("mockAcpRegistry"))).toBe(false);
    const bannedMarkers = ["__manutMockAgents", "__manutSessionCalls", "MOCK_MOVED_ROOT", "MockTurnFiles", "mockAcpRegistry"];
    for (const chunk of chunks) {
      for (const marker of bannedMarkers) {
        expect(chunk.code, `${chunk.fileName} must not contain ${marker}`).not.toContain(marker);
      }
    }

    // Practice mode stays available in its own lazy chunk and stays out of `main-*.js` (Connected first load).
    const mainChunk = chunks.find((c) => /^assets\/main-.*\.js$/.test(c.fileName));
    expect(mainChunk, "expected assets/main-*.js chunk").toBeDefined();
    for (const practiceMarker of ["PRAC-71CE", "Noi Photography", "practice:ran-pa-noi"]) {
      expect(mainChunk!.code, `main chunk must not contain Practice marker ${practiceMarker}`).not.toContain(practiceMarker);
    }

    const lazyPracticeChunk = chunks.find((c) => /^assets\/mock-.*\.js$/.test(c.fileName));
    expect(lazyPracticeChunk, "expected lazy assets/mock-*.js chunk for Practice mode").toBeDefined();
    expect(lazyPracticeChunk!.code).toContain("PRAC-71CE");
    expect(lazyPracticeChunk!.code).toContain("Noi Photography");
  }, 120_000);

  it("compiles getHost() to always return TauriHost in production builds without bundling MockHost", async () => {
    vi.stubEnv("MANUT_INCLUDE_MOCKS", "");
    const dir = mkdtempSync(join(tmpdir(), "manut-rf5-host-"));
    try {
      const result = await build({
        root,
        configFile: `${root}/vite.config.ts`,
        logLevel: "silent",
        build: {
          outDir: dir,
          emptyOutDir: true,
          minify: false,
          lib: { entry: fileURLToPath(new URL("../sessions/host.ts", import.meta.url)), formats: ["es"], fileName: "host" },
          rolldownOptions: { external: [/^@tauri-apps\//] },
        },
      });
      const bundle = Array.isArray(result) ? result[0] : result;
      if (!("output" in bundle)) throw new Error("Expected a build bundle");
      const chunks = bundle.output.filter((o) => o.type === "chunk");
      const entry = chunks.find((c) => c.isEntry);
      if (!entry) throw new Error("Expected an entry JavaScript chunk");

      for (const chunk of chunks) {
        expect(chunk.code).not.toContain("__manutMockAgents");
        expect(chunk.code).not.toContain("__manutSessionCalls");
      }

      // Run outside Tauri and outside Vitest: getHost() must still return TauriHost, never MockHost.
      writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }), "utf8");
      const answer = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const mod = await import(${JSON.stringify(pathToFileURL(join(dir, entry.fileName)).href)}); process.stdout.write(JSON.stringify({ kind: mod.getHost().kind }));`,
        ],
        { encoding: "utf8" },
      );
      expect(JSON.parse(answer)).toEqual({ kind: "tauri" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
