import { inTauri } from "../lib/tauri";
import { shellBridge } from "./bridge";

let started: Promise<void> | undefined;

/** The shell chooses the role before either entry's module graph can be evaluated. */
export function bootstrapDesktop(): Promise<void> {
  return started ??= (async () => {
    // The existing browser stand-in has no shell and remains the ordinary single-window app.
    const role = inTauri() ? await shellBridge.bootstrap() : null;
    if (!role || role.role === "main") {
      const { startMain } = await import("./main");
      startMain();
    } else {
      const { startSecondary } = await import("./secondary");
      await startSecondary(role);
    }
  })();
}
