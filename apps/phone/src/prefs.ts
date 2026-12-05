// Phone app adapter for non-secret mobile UI preferences (item 335c).
//
// `apps/phone/src-tauri/tauri.conf.json` keeps `"incognito": true` so WebView storage clears on exit, and `manut-vault`
// gates paired Macs behind Face ID. This module stores strictly allowlisted UI preferences in iOS UserDefaults through
// the `manut-prefs` Tauri plugin (`plugin:manut-prefs|read`, `write`, `remove`), which never prompts for Face ID, and
// falls back cleanly to an in-memory store in Practice mode, browser previews, and jsdom tests.
import {
  createMemoryPrefsStore,
  createMobilePrefsStore,
  parseMobilePrefs,
  serializeMobilePrefs,
  type MobilePrefsBacking,
  type MobilePrefsStore,
  type MobilePrefsStoreOptions,
} from "../../web/src/app/prefsSchema";

export * from "../../web/src/app/prefsSchema";

export const PREFS_PLUGIN_NAME = "manut-prefs";

/** Tauri's `invoke`, or a test stand-in. */
export type PrefsPluginCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Whether this page is running inside the Tauri iOS shell rather than a browser preview or jsdom. */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Persistence backing over `plugin:manut-prefs|read`, `write`, and `remove`, allowed by
 *  `apps/phone/src-tauri/capabilities/default.json`. Re-serializes canonically before crossing the native bridge so
 *  only allowlisted keys are ever sent to UserDefaults. */
export function nativePrefsBacking(call?: PrefsPluginCall): MobilePrefsBacking {
  const invokeCommand = async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
    const full = `plugin:${PREFS_PLUGIN_NAME}|${command}`;
    if (call) return call(full, args);
    if (!isTauriRuntime()) throw new Error("The native preferences plugin is unavailable outside the Tauri shell.");
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke(full, args);
  };
  return {
    read: async () => {
      const answer = await invokeCommand("read");
      if (answer !== null && typeof answer === "object" && "document" in answer) {
        const doc = (answer as { document?: unknown }).document;
        return typeof doc === "string" ? doc : null;
      }
      return null;
    },
    write: async (document: string) => {
      const canonical = serializeMobilePrefs(parseMobilePrefs(document));
      await invokeCommand("write", { document: canonical });
    },
    remove: async () => {
      await invokeCommand("remove");
    },
  };
}

export interface PhonePrefsStoreOptions extends MobilePrefsStoreOptions {
  /** Practice mode stays strictly in memory and never touches native UserDefaults. */
  readonly practice?: boolean | undefined;
  /** Explicit backing override for tests. */
  readonly backing?: MobilePrefsBacking | null | undefined;
  /** Custom Tauri `invoke` stand-in for tests. */
  readonly call?: PrefsPluginCall | undefined;
}

/** Creates the phone app's preferences store: native `manut-prefs` inside Tauri, pure in-memory in Practice mode or
 *  non-Tauri environments (browser preview and jsdom). Never touches localStorage or Keychain. */
export function createPhonePrefsStore(options: PhonePrefsStoreOptions = {}): MobilePrefsStore {
  if (options.practice === true) {
    return createMemoryPrefsStore();
  }
  const backing: MobilePrefsBacking | null =
    options.backing !== undefined
      ? options.backing
      : options.call !== undefined
        ? nativePrefsBacking(options.call)
        : isTauriRuntime()
          ? nativePrefsBacking()
          : null;
  return createMobilePrefsStore(backing, options.onError ? { onError: options.onError } : undefined);
}
