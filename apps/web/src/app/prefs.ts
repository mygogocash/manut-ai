// Web adapter for non-secret mobile UI preferences on `/app/` (item 335c).
//
// In Practice mode (`mode: "fake"` or `"practice"`), returns a pure in-memory store that never touches localStorage or
// sessionStorage. In live mode, reads one allowlisted localStorage key lazily without ever writing on initial mount or
// read, so default sessions keep `localStorage.length === 0` until a person explicitly changes a preference.
import type { ApiMode } from "../api";
import {
  createMemoryPrefsStore,
  createMobilePrefsStore,
  parseMobilePrefs,
  serializeMobilePrefs,
  type MobilePrefsBacking,
  type MobilePrefsStore,
  type MobilePrefsStoreOptions,
} from "./prefsSchema";

export * from "./prefsSchema";

/** Single allowlisted localStorage key written only on explicit live-mode preference mutations. */
export const WEB_PREFS_STORAGE_KEY = "manut.mobile.prefs.v1";

export type WebPrefsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultBrowserStorage(): WebPrefsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Lazy-write localStorage backing under `WEB_PREFS_STORAGE_KEY`. Reads never write back; writes always re-serialize
 *  canonically through the allowlisted schema so unknown keys or oversized payloads cannot be stored. */
export function localStoragePrefsBacking(storage?: WebPrefsStorage | null): MobilePrefsBacking | null {
  const target = storage === undefined ? defaultBrowserStorage() : storage;
  if (!target) return null;
  return {
    readSync: () => target.getItem(WEB_PREFS_STORAGE_KEY),
    read: async () => target.getItem(WEB_PREFS_STORAGE_KEY),
    write: async (document: string) => {
      target.setItem(WEB_PREFS_STORAGE_KEY, serializeMobilePrefs(parseMobilePrefs(document)));
    },
    remove: async () => {
      target.removeItem(WEB_PREFS_STORAGE_KEY);
    },
  };
}

export interface WebPrefsStoreOptions extends MobilePrefsStoreOptions {
  /** Practice (`"fake"` or `"practice"`) stays strictly in memory; only `"live"` reads and lazily writes localStorage. */
  readonly mode?: ApiMode | "practice" | undefined;
  /** Custom Storage stand-in for tests; omitted uses `window.localStorage` when available. */
  readonly storage?: WebPrefsStorage | null | undefined;
}

/** Creates the `/app/` mobile preferences store for the active mode. */
export function createWebPrefsStore(options: WebPrefsStoreOptions = {}): MobilePrefsStore {
  const mode = options.mode ?? "live";
  if (mode !== "live") {
    return createMemoryPrefsStore();
  }
  const backing = localStoragePrefsBacking(options.storage);
  return createMobilePrefsStore(backing, options.onError ? { onError: options.onError } : undefined);
}
