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
// the last write did not reach storage, so what storage holds is an older choice and the one above is the person's latest: a storage that
// can be read and not written would otherwise bring the old choice back, and the person could not turn auto save off (or on)
let stale = false;

/** What storage holds for the choice: "1" or "0", and nothing where it holds none or cannot be read. */
function readStored(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(AUTO_SAVE_KEY);
  } catch {
    return null;
  }
}

/** Whether auto save is on, for every file of every lane: one choice, kept on this computer like the Diff's layout (diffPrefs.ts). */
export function autoSaveOn(): boolean {
  if (stale) return held;
  const stored = readStored();
  return stored === null ? held : stored === "1";
}

/** Whether the choice the switch shows is for this run only: the last write did not reach storage, and the next start would read a
 *  different one (an older answer, or none, which reads as off). The switch shows the choice in force and not the stored one, since a
 *  person who turns auto save off must be obeyed where storage refuses the write (a switch that went back to the stored yes could never
 *  be turned off), so this is how the page says that the choice will not be there next time. */
export function autoSaveUnkept(): boolean {
  return stale && (readStored() === "1") !== held;
}

/** Takes the stored choice away, so storage says what it said at the first start (nothing, which reads as off). Whether it did. */
function forgetStored(): boolean {
  try {
    localStorage.removeItem(AUTO_SAVE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function setAutoSave(on: boolean): void {
  held = on;
  try {
    localStorage.setItem(AUTO_SAVE_KEY, on ? "1" : "0");
    stale = false;
  } catch {
    // No storage, or a full one that cannot take the write: the choice holds for this run, and what storage still says is no longer read.
    // Turning it off is worth one more try, since a removal needs no room: with the key gone an older "yes" cannot come back at the next
    // start and write files the person has since said no to. Only where that fails too does the older "yes" outlive the run.
    stale = on || !forgetStored();
  }
  listeners.emit();
}

/** Tests: the choice is as at the app's start, with nothing held. */
export function forgetAutoSave(): void {
  held = false;
  stale = false;
}

/** The choice, read by a view that draws it. */
export function useAutoSave(): boolean {
  return useSyncExternalStore((f) => listeners.subscribe(f), autoSaveOn, () => false);
}

/** Whether the choice is for this run only (`autoSaveUnkept`), read by the view that says so. */
export function useAutoSaveUnkept(): boolean {
  return useSyncExternalStore((f) => listeners.subscribe(f), autoSaveUnkept, () => false);
}

export interface AutoSaveWatch {
  /** Look at the draft again now, after something the flow does not tell the watch about (the choice turned on or off). */
  poke(): void;
  /** Stop watching. A draft still waiting for its moment is saved now when auto save is on, so words typed just before the person
   *  switched to another file are on disk and not only in memory. When an auto save is in flight, the words typed during it are saved
   *  as soon as it is done, with the hash it gave. */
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
      if (due()) {
        void flow.autoSave();
        return;
      }
      // An auto save is in flight and the person typed on during it: this watch no longer hears the flow, so the words typed meanwhile
      // are taken up once the save is done (its hash is the flow's by then), and not left in memory until the file is opened again.
      // Nothing waits for a Save of the person's own, which they cannot type during, or for a save that is not an auto save's.
      const s = flow.get();
      if (!on() || !s.busy || !s.autoSaving) return;
      const off = flow.subscribe(() => {
        if (flow.get().busy) return;
        off();
        if (due()) void flow.autoSave();
      });
    },
  };
}

/** The watch of a mounted editor. It asks the choice itself (`autoSaveOn`) and not a copy that one render took: a watch that waits for an
 *  auto save in flight outlives its editor, and the person may turn the choice off in the next file's editor before that save is done. */
export function watchEditor(flow: FileEditorFlow): AutoSaveWatch {
  return watchAutoSave(flow, autoSaveOn);
}

/** Runs `watchEditor` for a mounted editor, for as long as it is mounted. `on` is the choice as the editor drew it, so a change of it is
 *  the moment for the watch to look at the draft again: a draft that waited is taken up when it is turned on, and the second that was
 *  running is dropped when it is turned off. */
export function useAutoSaver(flow: FileEditorFlow, on: boolean): void {
  const watch = useRef<AutoSaveWatch | null>(null);
  useEffect(() => {
    watch.current?.poke();
  }, [on]);
  useEffect(() => {
    const w = watchEditor(flow);
    watch.current = w;
    return () => {
      watch.current = null;
      w.stop();
    };
  }, [flow]);
}
