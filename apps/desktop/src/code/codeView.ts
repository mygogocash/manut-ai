// What this Mac draws of Kit's work (item 251a; `docs/code-editor.md`, "The owner's view of Kit's work"): "owner" is Kit's note and
// its one button, "developer" is the code too. It is a view and never a role. It changes what is drawn, never what may be done or who
// decides, it is never sent to the API, and approval-core keeps its two roles. The person sets it and nothing else does, on this Mac
// account only, beside Code's other choices (`codeVisitState.ts`). It is decided when the app starts (`windows/main.tsx`, item 251b), so a
// first lane never turns an owner into a developer, and read by the places that set it (Settings › Under the hood › Code and the first
// visit's fourth card) and by every screen that draws either view: a lane's header and body (`sessions/SessionView.tsx`).
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { writeStored } from "../state/prefs";
import { parseRecent, RECENT_KEY } from "../sessions/agents";
import { CODE_PREFS_KEY, parseCodePreferences } from "./codeVisitState";
import { KIT_KEY, parseProjects } from "./project";
import { CODE_VIEW_KEY, CODE_VIEWS, isCodeView, type CodeView } from "./viewChoice";

// The key and the two values are `viewChoice.ts`'s (the lane's own window reads them without reaching this file); they are named here as
// they always were, so that nothing that imports them changes.
export { CODE_VIEW_KEY, CODE_VIEWS, isCodeView };
export type { CodeView };

/** A read of one key, which says apart a key with nothing in it from a key that could not be read at all (no storage, or storage
 *  that throws). The default below needs the difference: the first is a fact found absent, the second is a fact not known. */
type Read = { readonly readable: true; readonly raw: string | null } | { readonly readable: false };

function read(key: string): Read {
  try {
    return { readable: true, raw: localStorage.getItem(key) };
  } catch {
    // Storage that throws, and no storage at all (the global is missing, or is not an object), are the same here: the key is unknown.
    return { readable: false };
  }
}

/** What this Mac already keeps that shows the person used Code before any choice was kept: a coding session they started, a project
 *  Kit holds a level for, or a project or an agent chosen on the first visit. Each is read by the parser that its own store uses, so
 *  a record that store cannot read shows nothing here either. A terminal session counts as a session: the Code page lists terminals
 *  beside lanes, and a person who works in one works there today. */
const USED_CODE: readonly { readonly key: string; readonly shows: (raw: string | null) => boolean }[] = [
  { key: RECENT_KEY, shows: (raw) => parseRecent(raw).length > 0 },
  { key: KIT_KEY, shows: (raw) => Object.keys(parseProjects(raw)).length > 0 },
  { key: CODE_PREFS_KEY, shows: (raw) => { const p = parseCodePreferences(raw); return p.project !== null || p.agent !== null; } },
];

/** Open question 1, as the owner answered it on 3 Dec 2026: the developer's view for a person who used Code before, so that nothing
 *  changes under anyone who works there today, and the owner's view for everyone else. `complete` is false when no fact was found and
 *  some key could not be read: the owner's view is then only this run's, since the key that would not be read may hold the very fact
 *  that makes this person a developer. */
function decide(): { readonly view: CodeView; readonly complete: boolean } {
  let unread = false;
  for (const { key, shows } of USED_CODE) {
    const r = read(key);
    if (!r.readable) unread = true;
    else if (shows(r.raw)) return { view: "developer", complete: true };
  }
  return { view: "owner", complete: !unread };
}

const listeners = changes();
let cache: CodeView | null = null;
/** True when the person's last view choice could not be written to localStorage, so it holds for this run only until retried. */
let unkept = false;

/** Writes `view` to this Mac user account's storage and reports whether persistence succeeded. */
function persist(view: CodeView): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(CODE_VIEW_KEY, view);
    return true;
  } catch {
    return false;
  }
}

/** The view this Mac draws. The first read that finds no choice decides one from what this Mac keeps (`decide`) and writes it at
 *  once, so that a session started later never turns an owner into a developer: it is decided once, and it reads only this Mac's own
 *  storage, so it never waits on the sessions the shell lists. A choice once written cannot be told from the person's own, which is
 *  why nothing is written unless every key it rests on was read: a key that would not be read may hold a choice the person made, and
 *  a default written over it would be taken for one. The default then holds for this run, and the next run decides again. A stored
 *  value that is neither view is no choice (this app never writes one), so it is decided over as an absent one is. */
export function codeView(): CodeView {
  if (cache) return cache;
  const stored = read(CODE_VIEW_KEY);
  if (stored.readable && isCodeView(stored.raw)) {
    cache = stored.raw;
    return stored.raw;
  }
  const decided = decide();
  cache = decided.view;
  if (stored.readable && decided.complete) writeStored(CODE_VIEW_KEY, decided.view);
  return decided.view;
}

/** The person's own choice, from the lane switch, the Code room, Settings, or the first visit's card. It is written even when it
 *  equals the view held, since a choice the person presses is theirs: a default decided for this run alone has never been written,
 *  and this is what keeps it. If storage refuses the write, the view still switches for this run and `codeViewUnkept()` turns true
 *  so the screen can offer a retry. */
export function setCodeView(view: CodeView): void {
  if (!isCodeView(view)) return;
  const before = cache;
  const wasUnkept = unkept;
  cache = view;
  unkept = !persist(view);
  if (before !== view || wasUnkept !== unkept) listeners.emit();
}

/** Whether the last explicit view choice could not be saved to this Mac user account's storage. */
export const codeViewUnkept = (): boolean => unkept;

/** Retries saving the current view choice to this Mac user account's storage. Returns true when saved. */
export function retrySaveCodeView(): boolean {
  const view = codeView();
  const wasUnkept = unkept;
  const ok = persist(view);
  unkept = !ok;
  if (wasUnkept !== unkept) listeners.emit();
  return ok;
}

export const subscribeCodeView = listeners.subscribe;
/** The one way a screen reads the view, so that every screen that draws either follows a change at once. */
export const useCodeView = (): CodeView => useSyncExternalStore(subscribeCodeView, codeView, codeView);
/** Subscribes to whether the last explicit view choice failed to persist to storage. */
export const useCodeViewUnkept = (): boolean => useSyncExternalStore(subscribeCodeView, codeViewUnkept, () => false);
/** Tests model a quit by discarding only the in-memory copy. */
export const resetCodeView = (): void => {
  cache = null;
  unkept = false;
};
