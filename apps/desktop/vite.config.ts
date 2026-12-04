import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { dictionariesAsOneModule } from "./src/i18n/oneModule";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

// Tauri CLI 2.12.6 passes its --config merge to beforeBuildCommand in TAURI_CONFIG. The nightly workflow already
// sets the version to <next patch>-nightly.<date>, so both halves can use that marker without another release flag.
const buildVersion = JSON.parse(process.env.TAURI_CONFIG || "{}").version ?? tauriConfig.version;
// A Paradev workspace's own port (.paradev/ports.sh), so two workspaces can show the front end at once. `tauri dev`
// always gets 5207, the address its devUrl and its dev CSP name (tauri.conf.json), which Tauri says by setting
// TAURI_ENV_PLATFORM for the dev command it starts.
const port = process.env.TAURI_ENV_PLATFORM ? 5207 : Number(process.env.MANUT_DESKTOP_PORT) || 5207;
export default defineConfig({
  // The dev server sends each language's dictionary as one module, not one per area file (src/i18n/oneModule.ts says
  // why). The unit tests read the area files as they are.
  plugins: [react(), ...(process.env.VITEST ? [] : [dictionariesAsOneModule()])],
  clearScreen: false,
  server: { port, strictPort: true },
  // Several Playwright workers' dev servers keep their pre-bundled dependencies in a folder each (playwright.config.ts),
  // so servers started side by side never replace each other's files. Unset, it is Vite's default.
  cacheDir: process.env.MANUT_VITE_CACHE_DIR || undefined,
  // The Mac App Store edition (docs/app-store.md) is built with MANUT_APP_STORE=1, which the shell's build.rs reads too.
  // Only this one value reaches the page (src/appStore.ts); no other variable of the environment does.
  define: {
    __MANUT_APP_STORE__: JSON.stringify(process.env.MANUT_APP_STORE === "1"),
    __MANUT_NIGHTLY__: JSON.stringify(/^\d+\.\d+\.\d+-nightly(?:\.|$)/.test(buildVersion)),
  },
  test: { environment: "node", setupFiles: ["src/testSetup.ts"], include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
} as never);
