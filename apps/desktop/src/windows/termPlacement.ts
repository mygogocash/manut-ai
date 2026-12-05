// Where the TERMINALS session that moved to the second window is, for the parts of the main window that draw it (item 266, docs/second-window.md
// "Terminal display transfer"): whether main's pane for the session has given way to a placeholder, and whether the person is in the window that
// holds it. The bottom panel's panes have a leaf of their own (terminal/state.ts `setPaneAway`); a session's terminal has no slot in the panel, so
// this is the session's, as displayState.ts is a lane's.
//
// It is a leaf on purpose, as displayState.ts and holder.ts are: the session's view, the store, the notification code and the sessions' own
// unseen marks read it, and none of them may pull the window machinery in with it. It is a display fact and nothing more. It decides nothing,
// and nothing is sent or settled from here: the terminal's keys stay with the mover and the owner (terminalMove.ts, termOwner.ts).
import { useSyncExternalStore } from "react";

interface TermPlacement {
  /** The session whose terminal is in the second window, or null. */
  readonly sessionId: string | null;
  /** The window that holds it has the keyboard now (the shell's own focus events): the terminal is being looked at, so main's notifications
   *  and unseen marks for the session stay quiet, as they do for a session in view in main. False whenever the terminal is in main. */
  readonly focused: boolean;
}

const FRESH: TermPlacement = Object.freeze({ sessionId: null, focused: false });
let state = FRESH;
const listeners = new Set<() => void>();

/** Sets the placement. A change of session clears the focus unless it is given with it, so a window's focus is never carried to another. */
export function setTermPlacement(next: Partial<TermPlacement>): void {
  const sessionId = next.sessionId === undefined ? state.sessionId : next.sessionId;
  const focused = sessionId === null ? false : (next.focused ?? (sessionId === state.sessionId ? state.focused : false));
  // keeps the same object while nothing changed, which `useSyncExternalStore` needs
  if (sessionId === state.sessionId && focused === state.focused) return;
  state = Object.freeze({ sessionId, focused });
  for (const fn of [...listeners]) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Whether session `id`'s terminal is the one in the second window (its pane in main has given way). */
export const sessionAway = (id: string): boolean => state.sessionId === id;

/** Whether the person is in the second window while it holds session `id`'s terminal: what main's notifications for the session read. */
export const sessionWatchedAway = (id: string): boolean => state.sessionId === id && state.focused;

/** Session `id`'s pane in main, redrawn as a placeholder while its terminal is in the second window. */
export function useSessionAway(id: string): boolean {
  const now = () => sessionAway(id);
  return useSyncExternalStore(subscribe, now, now);
}

let returner: (() => void) | null = null;
/** The mover says how the placeholder's Return brings the terminal back; what this returns takes it away (the newest wins). */
export function onSessionReturn(fn: () => void): () => void {
  returner = fn;
  return () => {
    if (returner === fn) returner = null;
  };
}
/** The placeholder's Return, and the way a terminal whose window cannot come forward is given back. */
export const returnSessionTerminal = (): void => returner?.();

/** For a test: the placement as a fresh page has it. */
export function resetTermPlacement(): void {
  returner = null;
  setTermPlacement({ sessionId: null });
}
