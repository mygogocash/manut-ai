// The workspace the person chose in Settings, kept across a reload of `/app/` (item 344c, #519).
//
// It is its own small store beside 335c's preferences, not a seventh key in them: that document is mirrored by the phone's Swift
// `PrefsCore`, whose strict decoder refuses a key it does not know, and the phone has no workspace chooser to write one. The
// value is one opaque workspace id (no name, no token), checked with the same pattern the pinned ids use, so nothing else can be
// stored under it. As with the preferences, Practice mode stays in memory, and the live app writes only when the person chooses
// (a default session keeps `localStorage.length === 0`) and never writes on a read.
import type { ApiMode } from "../api";
import { isPinnedId } from "@manut/mobile-ui/prefs";

/** The one localStorage key, written only when a person chooses a workspace in live mode. */
export const ACTIVE_WORKSPACE_STORAGE_KEY = "manut.web.workspace.v1";

export type ActiveWorkspaceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface ActiveWorkspaceStore {
  /** The saved workspace id, or null when none was saved or what was saved is not a valid id. Never writes. */
  get(): string | null;
  /** Saves a valid id, or forgets the saved one with null. An invalid id is ignored. Storage failures leave memory right. */
  set(id: string | null): void;
}

function browserStorage(): ActiveWorkspaceStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export interface ActiveWorkspaceOptions {
  /** Practice (`"fake"` or `"practice"`) stays in memory; only `"live"` reads and writes localStorage. */
  readonly mode?: ApiMode | "practice" | undefined;
  /** A Storage stand-in for tests; omitted uses `window.localStorage` where there is one. */
  readonly storage?: ActiveWorkspaceStorage | null | undefined;
}

export function createActiveWorkspaceStore(options: ActiveWorkspaceOptions = {}): ActiveWorkspaceStore {
  const live = (options.mode ?? "live") === "live";
  const storage = live ? (options.storage === undefined ? browserStorage() : options.storage) : null;
  let memory: string | null = null;
  let read = false;
  return {
    get() {
      if (!read) {
        read = true;
        if (storage) {
          try {
            const raw = storage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
            memory = isPinnedId(raw) ? raw : null;
          } catch {
            memory = null;
          }
        }
      }
      return memory;
    },
    set(id) {
      if (id !== null && !isPinnedId(id)) return;
      read = true;
      memory = id;
      if (!storage) return;
      try {
        if (id === null) storage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
        else storage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, id);
      } catch {
        // Storage that refuses (full, blocked) leaves this visit's choice in memory; it is only lost on the next reload.
      }
    },
  };
}
