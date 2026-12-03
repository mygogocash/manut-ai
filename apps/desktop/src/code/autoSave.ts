// Auto save for the file editor (item 255): the person's choice to have a draft saved a moment after they stop typing, and the watch that
// does it. It is off until the person turns it on, since it writes to files in the lane's own folder, where the agent may be working
// too. It never overwrites: it is the editor's ordinary save (fileEdit.ts `autoSave`), so a file that changed underneath is left alone,
// auto save waits, and the person gets the same banner as for a Save of their own.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import type { FileEditorFlow } from "./fileEdit";

/** How long the draft must stay as it is before auto save writes it, so a save is not made for every word. */
export const AUTO_SAVE_DELAY = 1000;
const AUTO_SAVE_KEY = "manut.files.autosave";

const listeners = changes();
// the choice as of this run: where storage cannot keep it (none, or full) it still holds until the app closes
let held = false;

/** Whether auto save is on, for every file of every lane: one choice, kept on this computer like the Diff's layout (diffPrefs.ts). */
export function autoSaveOn(): boolean {
  try {
    const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(AUTO_SAVE_KEY);
    return stored === null ? held : stored === "1";
  } catch {
    return held;
  }
}

export function setAutoSave(on: boolean): void {
  held = on;
  try {
    localStorage.setItem(AUTO_SAVE_KEY, on ? "1" : "0");
  } catch {
    /* no storage, or full: the choice holds for this run only */
  }
  listeners.emit();
}

/** The choice, read by a view that draws it. */
export function useAutoSave(): boolean {
  return useSyncExternalStore((f) => listeners.subscribe(f), autoSaveOn, () => false);
}

export interface AutoSaveWatch {
  /** Look at the draft again now, after something the flow does not tell the watch about (the choice turned on or off). */
  poke(): void;
  /** Stop watching. A draft still waiting for its moment is saved now when auto save is on, so words typed just before the person
   *  switched to another file are on disk and not only in memory. */
  stop(): void;
}

/** Watches `flow`: a draft that is unsaved and has stayed as it is for `delay` is saved once (`flow.autoSave()`). `on` is asked each
 *  time, so the choice can change under a running watch. The wait starts again with each change of the words, never with a change that
 *  is only the flow's own (a save finishing); nothing is saved while the flow is busy, in conflict, paused after a save that failed, or
 *  asking whether to discard. */
export function watchAutoSave(flow: FileEditorFlow, on: () => boolean, delay = AUTO_SAVE_DELAY): AutoSaveWatch {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting = "";
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const due = (): boolean => {
    const s = flow.get();
    return on() && s.editing && !s.busy && !s.conflict && !s.autoPaused && !s.discarding && s.text !== s.baseline;
  };
  const look = () => {
    if (!due()) {
      clear();
      return;
    }
    const text = flow.get().text;
    if (timer !== null && text === waiting) return;
    clear();
    waiting = text;
    timer = setTimeout(() => {
      timer = null;
      if (due()) void flow.autoSave();
    }, delay);
  };
  const unsubscribe = flow.subscribe(look);
  look();
  return {
    poke: look,
    stop() {
      unsubscribe();
      clear();
      if (due()) void flow.autoSave();
    },
  };
}

/** Runs `watchAutoSave` for a mounted editor, for as long as it is mounted. */
export function useAutoSaver(flow: FileEditorFlow, on: boolean): void {
  const now = useRef(on);
  const watch = useRef<AutoSaveWatch | null>(null);
  useEffect(() => {
    now.current = on;
    watch.current?.poke();
  }, [on]);
  useEffect(() => {
    const w = watchAutoSave(flow, () => now.current);
    watch.current = w;
    return () => {
      watch.current = null;
      w.stop();
    };
  }, [flow]);
}
