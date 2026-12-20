// Runs this item's browser check (settings-focus.spec.mjs) against the desktop's own stand-ins, a mock bridge and a dev
// server, by taking the desktop's Playwright configuration whole and changing only where the specs are, where the servers
// start and where results go. It lives here, not in apps/desktop/e2e, so CI's end-to-end shards never run it (README.md,
// "The Settings window").
//
// From the repository's root, with the desktop's dependencies installed:
//   apps/desktop/node_modules/.bin/playwright test -c docs/ux/m0/1108/checks/playwright.config.mjs
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, "../../../../../apps/desktop");
const { default: base } = await import(pathToFileURL(join(desktop, "playwright.config.ts")).href);

export default {
  ...base,
  testDir: here,
  testMatch: "settings-focus.spec.mjs",
  // Results and traces go to the system's temporary folder, so a run leaves nothing in the repository.
  outputDir: process.env.UXR02_OUT || join(tmpdir(), "uxr02-settings-focus"),
  // The desktop's servers start from the desktop's folder: their commands name its own files (e2e/mock-bridge.mjs).
  webServer: base.webServer.map((server) => ({ ...server, cwd: desktop })),
};
