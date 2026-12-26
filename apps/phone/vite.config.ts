import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/// The iPhone and iPad app's page (item 240). It hosts the Your Mac pages as they are (packages/mobile-ui/src/mac/, which
/// the web app draws too; they lived in apps/web until item rfd2), so the pages, the phone channel and their tests stay one. The
/// workspace packages resolve from their source, as the web app's do (apps/web/vite.config.ts says why each is aliased).
function workspace(path: string): string {
  return decodeURIComponent(new URL(path, import.meta.url).pathname);
}

export default defineConfig({
  plugins: [react()],
  // The hosted pages import React from the web app's folder and this app's own files from this one. Both are the same
  // package in pnpm's store, and deduping makes sure the bundle holds one React, so hooks work across the two.
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@manut/approval-core": workspace("../../packages/approval-core/src/index.ts"),
      "@manut/character-agents": workspace("../../packages/character-agents/src/index.ts"),
      "@manut/chat-markdown/markdown.css": workspace("../../packages/chat-markdown/src/markdown.css"),
      "@manut/chat-markdown": workspace("../../packages/chat-markdown/src/index.ts"),
      // The Files page loads the code editor on its first file (packages/mobile-ui/src/mac/Files.tsx), as the web app does.
      "@manut/code-editor/highlight": workspace("../../packages/code-editor/src/highlight.ts"),
      "@manut/code-editor": workspace("../../packages/code-editor/src/index.tsx"),
      // The team's faces (item 322), for the phone's own screens to come (item 330). Its stylesheet is named before the
      // package, since a name is matched as the start of an import and the package's would take the stylesheet's too.
      "@manut/faces/faces.css": workspace("../../packages/faces/src/faces.css"),
      "@manut/faces": workspace("../../packages/faces/src/index.ts"),
      "@manut/format": workspace("../../packages/format/src/index.ts"),
      "@manut/mask-secrets": workspace("../../packages/mask-secrets/src/index.ts"),
      "@manut/machine-client": workspace("../../packages/machine-client/src/index.ts"),
      // The shared mobile views (item 335b): the frame first, since a name is matched as the start of an import.
      "@manut/mobile-ui/frame": workspace("../../packages/mobile-ui/src/frame/index.ts"),
      "@manut/mobile-ui/prefs": workspace("../../packages/mobile-ui/src/prefsSchema.ts"),
      "@manut/mobile-ui": workspace("../../packages/mobile-ui/src/index.ts"),
      "@manut/people-rules": workspace("../../packages/people-rules/src/index.ts"),
      "@manut/promptpay": workspace("../../packages/promptpay/src/index.ts"),
      "@manut/remote-channel": workspace("../../packages/remote-channel/src/index.ts"),
      "@manut/routine-rules": workspace("../../packages/routine-rules/src/index.ts"),
      "@manut/ui-kit": workspace("../../packages/ui-kit"),
      "@manut/voice": workspace("../../packages/voice/src/index.ts"),
    },
  },
  // The page is loaded from the app's own scheme (`tauri://localhost/` on iOS), so nothing is fetched from elsewhere: the
  // fonts are bundled (src/main.tsx) and the build inlines no remote address.
  build: { target: "safari17" },
  test: {
    environment: "jsdom",
    setupFiles: ["../web/test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    // Vitest leaves every stylesheet empty in tests unless told otherwise, `?raw` text included. A test reads the app's
    // own stylesheet and the web app's as text (test/PhoneApp.test.tsx, the iPad's column), so those reads keep their
    // text; stylesheets imported for the page stay empty, as before.
    css: { include: [/\.css\?raw$/] },
  },
});
