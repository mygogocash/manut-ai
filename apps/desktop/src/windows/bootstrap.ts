import { inTauri } from "../lib/tauri";
import { shellBridge, type Registration } from "./bridge";

let started: Promise<void> | undefined;

/** Asks the shell which window this is, and only then loads the entry that window may run. Until the shell has answered, no
 *  module that builds the store, the sessions, a runtime or a service has been imported, so a window that is not main can
 *  never run main's start-up by accident. The answer comes from the shell's own record of the calling webview
 *  (`windows_bootstrap`): a hash or a query string in the address is never read, since anyone who builds an address could
 *  write either. Main's question is also the start of an owner (item 163m): a page of main that asks after an earlier one moves the
 *  owner epoch on and ends the second window that page made, so it is asked once per page load, here, and nowhere else. */
export function bootstrapDesktop(): Promise<void> {
  return (started ??= (async () => {
    // A page with no shell (the web build, the browser stand-in the tests drive) is the ordinary single window: main.
    let role: Registration | null = null;
    if (inTauri()) {
      try {
        role = await shellBridge.bootstrap();
      } catch {
        // The shell did not name this window, so it is not main, and nothing may start: a blank window is the safe
        // failure. The reason is not printed, since a rejection's text can carry runtime details.
        console.error("Window bootstrap failed");
        return;
      }
    }
    // The chosen language's dictionary is in place before any window renders, so no first frame is in English.
    // Imported alongside the chosen window entry only after the shell has named this window, so neither entry
    // waits serially on the other and a non-main window still never imports main's modules.
    const i18nReady = () => import("../i18n").then((m) => m.ready);
    if (!role || role.role === "main") {
      // In a Vite dev server (never a built app or Vitest), once the shell has confirmed this window is main, start
      // main via a module script element just as `src/main.tsx` does for a page with no shell so the window load event
      // waits for the unbundled module graph to finish loading before navigation resolves.
      if (
        import.meta.env?.DEV &&
        import.meta.env?.MODE !== "test" &&
        role &&
        typeof document !== "undefined" &&
        typeof document.createElement === "function" &&
        document.head
      ) {
        await new Promise<void>((resolve) => {
          const start = document.createElement("script");
          start.type = "module";
          start.src = "/src/windows/browserStart.ts";
          start.addEventListener("load", () => resolve(), { once: true });
          start.addEventListener("error", () => resolve(), { once: true });
          document.head.append(start);
        });
        return;
      }
      const [, { startMain }] = await Promise.all([i18nReady(), import("./main")]);
      startMain();
    } else {
      const [, { startSecondary }] = await Promise.all([i18nReady(), import("./secondary")]);
      await startSecondary(role);
    }
  })());
}
