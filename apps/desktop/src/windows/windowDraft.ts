// The words typed in a lane's own window that main has not taken yet (item 221d), kept in this computer's storage so that they survive a
// reload of main's page and a reload of the window's own. Main owns the lane's draft whenever it answers: the window passes its words on
// as before (`laneActions.ts`), and once main holds exactly what the box shows, the copy here is cleared. Only while main cannot take them
// (its page is away, or it refused) are they kept here, and a window that starts again takes them in place of main's older draft, then
// passes them on.
//
// Each copy is keyed by the scope the shell showed the window in (its scope generation, the runtime's scope) and the lane's session, so a
// window of another lane, or of another scope, never takes another's words. The words stay on this computer, as main's own drafts do.
import { MAX_DRAFT_CHARS } from "./laneActions";

/** Where the copies are kept, all in one entry of local storage. */
export const WINDOW_DRAFT_KEY = "manut.windowDrafts.v1";
/** The most words one copy holds, in UTF-16 units: the box's own unit and limit (`MAX_DRAFT_CHARS`), so it never keeps what the box could
 *  not show. Past it the words are cut at the limit, as the box cuts them. */
export const WINDOW_DRAFT_CHARS = MAX_DRAFT_CHARS;
/** The most copies kept, for that many lanes; past it the oldest is dropped. One window is open at a time, so this only bounds what lanes
 *  closed with words still unsent leave behind. */
export const WINDOW_DRAFTS = 16;

/** The part of storage this uses, so a test gives its own. */
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface WindowDraft {
  /** The words kept for this lane, or null when there are none. */
  read(): string | null;
  /** Keeps `text` for this lane (empty words clear it). False when storage refused it, and the words are then only in the box. */
  write(text: string): boolean;
  clear(): void;
}

type Kept = Record<string, { readonly text: string; readonly at: number }>;

function load(storage: DraftStorage): Kept {
  try {
    const raw = JSON.parse(storage.getItem(WINDOW_DRAFT_KEY) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Kept = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const o = v as { text?: unknown; at?: unknown } | null;
      if (o && typeof o.text === "string" && typeof o.at === "number") out[k] = { text: o.text.slice(0, WINDOW_DRAFT_CHARS), at: o.at };
    }
    return out;
  } catch {
    // a copy that cannot be read is none: the box starts with main's draft
    return {};
  }
}

const browserStorage = (): DraftStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export function createWindowDraft(scope: number, session: string, storage: DraftStorage | null = browserStorage(), now: () => number = Date.now): WindowDraft {
  const key = `${scope}/${session}`;
  const save = (kept: Kept): boolean => {
    if (!storage) return false;
    try {
      storage.setItem(WINDOW_DRAFT_KEY, JSON.stringify(kept));
      return true;
    } catch {
      return false;
    }
  };
  return {
    read() {
      if (!storage) return null;
      const text = load(storage)[key]?.text;
      return text ? text : null;
    },
    write(text) {
      if (!storage) return false;
      const kept = load(storage);
      if (!text) {
        if (!(key in kept)) return true;
        delete kept[key];
        return save(kept);
      }
      kept[key] = { text: text.slice(0, WINDOW_DRAFT_CHARS), at: now() };
      const keys = Object.keys(kept).sort((a, b) => kept[a]!.at - kept[b]!.at);
      for (const old of keys.slice(0, Math.max(0, keys.length - WINDOW_DRAFTS))) delete kept[old];
      return save(kept);
    },
    clear() {
      this.write("");
    },
  };
}
