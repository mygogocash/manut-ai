import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/// Workspace packages resolve from their source. `@manut/promptpay` is not a declared dependency of this
/// app yet (the lead adds it with the next install), and `@manut/ui-kit` is declared but may not be linked
/// into node_modules until then, so both are aliased to their folders. `@manut/format` is not declared
/// either, because declaring it changes pnpm-lock.yaml, so it is aliased the same way, and so are `@manut/people-rules`,
/// which the practice-mode fake runs so that it answers the owner's people as the API does, `@manut/routine-rules`, whose
/// `describeTrigger` and `nextRun` it runs so that a routine's words and next run are the API's, and `@manut/approval-core`,
/// whose `mayDecide` the People page reads, so the page cannot say what the one rule does not, and `@manut/remote-channel`,
/// the channel the Your Mac tab speaks to the person's Mac (src/app/mac/), and `@manut/machine-client`, the client of the
/// person's machines the tab is built on, shared with the desktop app. The aliases keep
/// working after the install, because they point at the same files the links would.
function workspace(path: string): string {
  return decodeURIComponent(new URL(path, import.meta.url).pathname);
}

/// The owner's web app's service worker (src/app/sw.ts) is built as a script of its own at `/app/sw.js`, with no hash in
/// its name, so its address stays the one registered and a browser sees a new worker when its bytes change.
const SERVICE_WORKER = "app-sw";

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      // Two pages and the worker: every page but the app's (index.html), the owner's web app (app/index.html, served at
      // `/app/`), and the app's service worker.
      input: {
        main: workspace("./index.html"),
        app: workspace("./app/index.html"),
        [SERVICE_WORKER]: workspace("./src/app/sw.ts"),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === SERVICE_WORKER ? "app/sw.js" : "assets/[name]-[hash].js"),
        // Name the shared chunks explicitly instead of letting Rolldown lump everything into one `fonts-*.js` file.
        // Keep `/app/` modules (`src/app/`, `machine-client`, `remote-channel`, `mobile-ui`) out of `web-shared` so
        // standalone link pages on `/` never load `/app/` or `machine-client`, and keep `OwnerShell` / `OpsConsole` lazy.
        codeSplitting: {
          groups: [
            {
              name: "react-vendor",
              test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            {
              name: "machine-client",
              test: /[\\/]packages[\\/](?:machine-client|remote-channel)[\\/]/,
              priority: 30,
            },
            {
              name: "web-shared",
              test: /[\\/](?:apps[\\/]web[\\/]src[\\/](?:api|ui|signin|app\.css|fonts\.ts|format\.ts|router\.tsx)|packages[\\/](?:ui-kit|approval-core|format|member-grants|people-rules|routine-rules|shop-jobs|shop-memory)[\\/])/,
              minShareCount: 2,
              priority: 20,
            },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@manut/approval-core": workspace("../../packages/approval-core/src/index.ts"),
      "@manut/character-agents": workspace("../../packages/character-agents/src/index.ts"),
      "@manut/chat-markdown/markdown.css": workspace("../../packages/chat-markdown/src/markdown.css"),
      "@manut/chat-markdown": workspace("../../packages/chat-markdown/src/index.ts"),
      "@manut/code-editor/highlight": workspace("../../packages/code-editor/src/highlight.ts"),
      "@manut/code-editor": workspace("../../packages/code-editor/src/index.tsx"),
      "@manut/format": workspace("../../packages/format/src/index.ts"),
      "@manut/mask-secrets": workspace("../../packages/mask-secrets/src/index.ts"),
      // The client of the person's machines, shared with the desktop app (src/app/mac/, packages/machine-client).
      "@manut/machine-client": workspace("../../packages/machine-client/src/index.ts"),
      "@manut/member-grants": workspace("../../packages/member-grants/src/index.ts"),
      // The mobile shell (item 336), which `/app/` loads only with its switch on (src/app/shellSwitch.ts). Before the
      // package's main entry, whose name is the start of this one.
      "@manut/mobile-ui/shell": workspace("../../packages/mobile-ui/src/shell/index.ts"),
      "@manut/mobile-ui/prefs": workspace("../../packages/mobile-ui/src/prefsSchema.ts"),
      // The shared mobile views (item 335b): the Your Mac tab's ask cards, forms and words. Only `/app/` imports them. Their
      // Web Speech engine for `/app/` (item 346a) is an entry of its own, so a page that shows no microphone takes none of
      // it, named first, since a name is matched as the start of an import.
      "@manut/mobile-ui/voice": workspace("../../packages/mobile-ui/src/voice/index.ts"),
      "@manut/mobile-ui":workspace("../../packages/mobile-ui/src/index.ts"),
      "@manut/people-rules": workspace("../../packages/people-rules/src/index.ts"),
      "@manut/promptpay": workspace("../../packages/promptpay/src/index.ts"),
      // The channel to the person's Mac (src/app/mac/, docs/remote-access.md), shared with the desktop's side.
      "@manut/remote-channel": workspace("../../packages/remote-channel/src/index.ts"),
      "@manut/report-rules": workspace("../../packages/report-rules/src/index.ts"),
      "@manut/routine-rules": workspace("../../packages/routine-rules/src/index.ts"),
      "@manut/shop-jobs": workspace("../../packages/shop-jobs/src/index.ts"),
      "@manut/ui-kit": workspace("../../packages/ui-kit"),
      // Voice's rules and engines, shared with the desktop and the phone (item 346a).
      "@manut/voice": workspace("../../packages/voice/src/index.ts"),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
});
