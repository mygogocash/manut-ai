// Where the lane that moved to the second window is, for the parts of the main window that draw it (item 163g, docs/second-window.md
// "Focus, keys, menus and closing"): the state machine's phase, and whether the main window's pane for the lane has given way.
//
// It is a leaf on purpose, as askDisplay.ts is: the lane's view, its More menu and the palette read it, and none of them may pull the
// window machinery in with it. It is a display fact and nothing more. It decides nothing, and nothing is sent or settled from here.
import { useSyncExternalStore } from "react";

/** `main -> opening -> secondary -> returning -> main`. During `opening` and `returning` the window is being made or given back, and
 *  only one display accepts actions at a time (display.ts says how). */
export type Phase = "main" | "opening" | "secondary" | "returning";

/** Why the last move ended with the lane in main, when the person did not ask for it: the words each has are `second.note*`. */
export type Note = "open_failed" | "not_ready" | "closed" | "scope";

interface DisplayState {
  readonly phase: Phase;
  /** The lane being moved, or whose note is being said. */
  readonly laneId: string | null;
  /** The main window's pane for the lane has given way to a placeholder: from the moment the window holds the lane until it is back. */
  readonly away: boolean;
  readonly note: Note | null;
  /** The window that holds the lane has the keyboard now (item 163l, the shell's own focus events): the lane is being looked at, so
   *  main's notifications and sounds for it stay quiet, as they do for a chat in view in main. False whenever the lane is in main. */
  readonly focused: boolean;
}

export interface DisplayStore {
  get(): DisplayState;
  set(patch: Partial<DisplayState>): void;
  subscribe(listener: () => void): () => void;
}

const FRESH: DisplayState = Object.freeze({ phase: "main", laneId: null, away: false, note: null, focused: false });

/** A store of its own, for a test; the app's is `displayState`. */
export function createDisplayState(): DisplayStore {
  let state = FRESH;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const next = { ...state, ...patch };
      // keeps the same object while nothing changed, which `useSyncExternalStore` needs
      if (next.phase === state.phase && next.laneId === state.laneId && next.away === state.away && next.note === state.note && next.focused === state.focused) return;
      state = Object.freeze(next);
      for (const fn of [...listeners]) fn();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const displayState: DisplayStore = createDisplayState();

/** The whole state, redrawn when it changes. */
export function useDisplayState(): DisplayState {
  return useSyncExternalStore(displayState.subscribe, displayState.get, displayState.get);
}

/** Whether lane `laneId` is the one whose pane has given way to the second window. Never true for a lane that is not a lane. */
export function useLaneAway(laneId: string): boolean {
  const now = () => displayState.get().away && displayState.get().laneId === laneId;
  return useSyncExternalStore(displayState.subscribe, now, now);
}

/** Why lane `laneId` is back in main though nobody asked, while that is still to be said. */
export function useLaneNote(laneId: string): Note | null {
  const now = () => (displayState.get().laneId === laneId ? displayState.get().note : null);
  return useSyncExternalStore(displayState.subscribe, now, now);
}
