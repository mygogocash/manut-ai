import { inTauri } from "./lib/tauri";
import { bootstrapDesktop } from "./windows/bootstrap";

// The one entry of every window. What a window runs is decided in `windows/bootstrap.ts`, after the shell has said which
// window it is; the start-up this file used to hold, which only the owner window may run, is `windows/main.tsx`. An error
// of that start-up is left unhandled, as it was when it ran at the top of this module, so the console and the page's own
// error report (`report/errors.ts`) still see it.
//
// A page with no shell, which only a dev server or a test has (a built app is always in its shell), has nothing to ask and is
// main. It starts the way it did when this file imported the app: before the load event, because the browser specs reach the
// stores through `window.__manutSessions` the moment `page.goto` returns, and `import()` does not hold the load event back. A
// script element does, until it has run, so the owner's entry is added as one. The build leaves this branch out.
if (import.meta.env?.DEV && typeof document !== "undefined" && !inTauri()) {
  const start = document.createElement("script");
  start.type = "module";
  start.src = "/src/windows/browserStart.ts";
  document.head.append(start);
} else {
  void bootstrapDesktop();
}
