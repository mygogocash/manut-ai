// Web adapter for non-secret mobile UI preferences on `/app/` (item 335c).
//
// In Practice mode (`mode: "fake"` or `"practice"`), returns a pure in-memory store that never touches localStorage or
// sessionStorage. In live mode, reads one allowlisted localStorage key lazily without ever writing on initial mount or
// read, so default sessions keep `localStorage.length === 0` until a person explicitly changes a preference.
import type { ApiMode } from "../api";
import {
  createMemoryPrefsStore,
  createMobilePrefsStore,
  MAX_MOBILE_PREFS_BYTES,
  serializeMobilePrefs,
  validateMobilePrefsStrict,
  type MobilePrefsBacking,
  type MobilePrefsStore,
  type MobilePrefsStoreOptions,
} from "@manut/mobile-ui/prefs";

export * from "@manut/mobile-ui/prefs";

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

/** Lazy-write localStorage backing under `WEB_PREFS_STORAGE_KEY`. Reads never write back. A write is rejected, and
 *  storage is left untouched, when the document is oversized, is not JSON, or fails the strict validator (unknown keys,
 *  bad values); a valid document is stored in canonical form. */
export function localStoragePrefsBacking(storage?: WebPrefsStorage | null): MobilePrefsBacking | null {
  const target = storage === undefined ? defaultBrowserStorage() : storage;
  if (!target) return null;
  return {
    readSync: () => target.getItem(WEB_PREFS_STORAGE_KEY),
    read: async () => target.getItem(WEB_PREFS_STORAGE_KEY),
    write: async (document: string) => {
      if (new TextEncoder().encode(document).length > MAX_MOBILE_PREFS_BYTES) {
        throw new Error("prefs write rejected: payload too large");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(document);
      } catch {
        throw new Error("prefs write rejected: not JSON");
      }
      const result = validateMobilePrefsStrict(parsed);
      if (!result.ok) throw new Error(`prefs write rejected: ${result.reason}`);
      target.setItem(WEB_PREFS_STORAGE_KEY, serializeMobilePrefs(result.prefs));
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
