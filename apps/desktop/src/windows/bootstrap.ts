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
    // Imported on the spot, not at the top, so the page's first script still reaches only the shell's commands.
    await (await import("../i18n")).ready;
    if (!role || role.role === "main") {
      const { startMain } = await import("./main");
      startMain();
    } else {
      const { startSecondary } = await import("./secondary");
      await startSecondary(role);
    }
  })());
}
