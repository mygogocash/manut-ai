// Production desktop builds ship inside the Tauri shell (`inTauri()` is always true), so browser-only host mocks
// (`sessions/host.mock.ts`, `settings/agents/mockAcpRegistry.json`, `code/mockMoved.ts`) never run in the packaged app.
//
// `sessions/host.ts` gates `getHost()` behind the build-time constant `__MANUT_MOCKS__`, and re-exports `MockHost` for
// dev, Playwright and Vitest. Because `host.mock.ts` evaluates module-level state (`Date.now()`, default tables), a plain
// re-export would keep Rolldown from dropping it during a production build. Replacing `./host.mock` with a side-effect-free
// stub for `host.ts` lets Rolldown drop it to zero bytes, while failing the build if any other production module imports
// a browser-only mock directly.
import { join } from "node:path";
import { normalizePath, type Plugin } from "vite";

const VIRTUAL_ID = "\0manut-stripped-host-mock";

const STUB_CODE = [
  "export class MockHost {",
  '  constructor() { throw new Error("MockHost is not included in production builds"); }',
  "}",
  "",
].join("\n");

/** Build-only Vite plugin that strips browser-only session mocks from production desktop bundles. */
export function stripBrowserMocks(): Plugin {
  let hostFile = "";
  let hostMockFile = "";
  let blockedFiles = new Set<string>();

  return {
    name: "manut:strip-browser-mocks",
    enforce: "pre",
    apply: "build",
    configResolved(config) {
      hostFile = normalizePath(join(config.root, "src", "sessions", "host.ts"));
      hostMockFile = normalizePath(join(config.root, "src", "sessions", "host.mock.ts"));
      blockedFiles = new Set([
        hostMockFile,
        normalizePath(join(config.root, "src", "settings", "agents", "mockAcpRegistry.json")),
        normalizePath(join(config.root, "src", "code", "mockMoved.ts")),
      ]);
    },
    async resolveId(source, importer) {
      if (source === VIRTUAL_ID) return { id: VIRTUAL_ID, moduleSideEffects: false };
      if (!importer || source.startsWith("\0")) return null;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved) return null;
      const target = normalizePath(resolved.id.split("?", 1)[0]);
      if (!blockedFiles.has(target)) return null;
      const from = normalizePath(importer.split("?", 1)[0]);
      if (target === hostMockFile && from === hostFile) {
        return { id: VIRTUAL_ID, moduleSideEffects: false };
      }
      this.error(`Browser-only mock module ${target} cannot be bundled in production desktop builds (imported by ${from})`);
    },
    load(id) {
      if (id === VIRTUAL_ID) return { code: STUB_CODE, map: null };
      return null;
    },
  };
}
