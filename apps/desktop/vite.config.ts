import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { dictionariesAsOneModule } from "./src/i18n/oneModule";
import { stripBrowserMocks } from "./src/sessions/stripBrowserMocks";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

// Tauri CLI 2.12.6 passes its --config merge to beforeBuildCommand in TAURI_CONFIG. The nightly workflow already
// sets the version to <next patch>-nightly.<date>, so both halves can use that marker without another release flag.
const buildVersion = JSON.parse(process.env.TAURI_CONFIG || "{}").version ?? tauriConfig.version;
// A Paradev workspace's own port (.paradev/ports.sh), so two workspaces can show the front end at once. `tauri dev`
// always gets 5207, the address its devUrl and its dev CSP name (tauri.conf.json), which Tauri says by setting
// TAURI_ENV_PLATFORM for the dev command it starts.
// The alpha channel's public key (item 111f), which the release and nightly workflows give the build as
// NIGHTLY_UPDATER_PUBKEY. Only whether the build holds one reaches the page, as a boolean; the shell bakes in the key
// itself (update_channel.rs) and applies the same rule: no value, an empty one, or the stable key means no Alpha.
const alphaKey = (process.env.NIGHTLY_UPDATER_PUBKEY ?? "").trim();
const holdsAlphaKey = alphaKey !== "" && alphaKey !== tauriConfig.plugins.updater.pubkey.trim();
const port = process.env.TAURI_ENV_PLATFORM ? 5207 : Number(process.env.MANUT_DESKTOP_PORT) || 5207;

export default defineConfig(({ command }) => {
  // Browser-only session mocks (`sessions/host.mock.ts`, `mockAcpRegistry.json`, `code/mockMoved.ts`) run in dev,
  // Playwright (`vite`) and Vitest (all three invoke Vite with `command === "serve"`), never inside the shipped Tauri
  // shell (`command === "build"`). Opt in for a browser preview build with `MANUT_INCLUDE_MOCKS=1`.
  const includeMocks = command === "serve" || process.env.MANUT_INCLUDE_MOCKS === "1";
  return {
    // The dev server sends each language's dictionary as one module, not one per area file (src/i18n/oneModule.ts says
    // why). The unit tests read the area files as they are.
    plugins: [
      react(),
      ...(process.env.VITEST ? [] : [dictionariesAsOneModule()]),
      ...(includeMocks ? [] : [stripBrowserMocks()]),
    ],
    clearScreen: false,
    server: { port, strictPort: true },
    // Several Playwright workers' dev servers keep their pre-bundled dependencies in a folder each (playwright.config.ts),
    // so servers started side by side never replace each other's files. Unset, it is Vite's default.
    cacheDir: process.env.MANUT_VITE_CACHE_DIR || undefined,
    // The Mac App Store edition (docs/app-store.md) is built with MANUT_APP_STORE=1, which the shell's build.rs reads too.
    // Only booleans reach the page from here (src/appStore.ts, src/sidebar/updateChannel.ts); no variable of the environment
    // itself does.
    define: {
      __MANUT_APP_STORE__: JSON.stringify(process.env.MANUT_APP_STORE === "1"),
      __MANUT_NIGHTLY__: JSON.stringify(/^\d+\.\d+\.\d+-nightly(?:\.|$)/.test(buildVersion)),
      __MANUT_ALPHA_KEY__: JSON.stringify(holdsAlphaKey),
      // Whether browser-only session host mocks (`sessions/host.mock.ts`) are bundled into this build (perf refactor #5).
      __MANUT_MOCKS__: JSON.stringify(includeMocks),
      // The API address the build carries (item 305; src/runtime/setting.ts, `builtInOrigin`), from MANUT_API_ORIGIN, which
      // the release and nightly workflows set from a repository variable. An address is public by nature; the page checks it
      // again as any typed address is checked, and an empty or unreadable one is no address, so the build behaves as before.
      __MANUT_API_ORIGIN__: JSON.stringify((process.env.MANUT_API_ORIGIN ?? "").trim()),
    },
    // The unit tests read every dictionary at once; the app loads only the active one (src/i18n/dictionaries.ts).
    resolve: process.env.VITEST ? { alias: [{ find: /^\.\/dictionaries$/, replacement: fileURLToPath(new URL("./src/i18n/dictionaries.eager.ts", import.meta.url)) }] } : undefined,
    test: { environment: "node", setupFiles: ["src/testSetup.ts"], include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
  } as never;
});
