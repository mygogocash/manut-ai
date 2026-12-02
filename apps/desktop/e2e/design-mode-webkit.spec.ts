// Item 156, Design in the preview, walked in WebKit, the engine of the macOS webview the app is (the cases are in design-mode.ts;
// design-mode.spec.ts runs them in Chromium). The picker script, its overlay in a closed shadow root, the frame's name and the
// message between the frames are the engine's part of it, and are checked here on every Mac run; what the real webview adds (the
// app's own scheme, tauri://localhost, and Tauri's injection) is not.
import { existsSync } from "node:fs";
import { test, webkit } from "@playwright/test";
import { designModeCases } from "./design-mode";

test.use({ browserName: "webkit" });
// Only the macOS window is WebKit; CI's Playwright jobs run Chromium on Linux, where this file skips itself, as
// preview-frame-webkit.spec.ts does. A Mac without WebKit installed skips it too (`pnpm exec playwright install webkit`).
test.skip(
  process.platform !== "darwin" || (!process.env.CI && !existsSync(webkit.executablePath())),
  "WebKit is the macOS webview only; install it with `pnpm exec playwright install webkit` to run this locally",
);

designModeCases();
