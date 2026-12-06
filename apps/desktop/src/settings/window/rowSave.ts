// How a control tells its row that it made a change (item 326). A row that saves (SavedRow.tsx) offers its `run` to every control inside
// it, and a control that changes something calls it around the change, so the row can show a ring, "Saved" or "Couldn't save" without
// each control knowing what a row looks like. Outside such a row the context holds nothing and `run` just makes the change, so a control
// drawn anywhere else in the app (Home, a dialog) behaves exactly as it did.
//
// This file is only the context, with nothing but React in it, so a control anywhere (the reporting `Toggle` and `Modes` of
// controls.tsx, a select of a page) can read it without importing a row or a page of Settings.
import { createContext, useContext } from "react";

/** Make a change: `apply` does it (a plain call, or a promise for one that goes to a server); `undo` puts the old value back when it
 *  fails. The same shape as `Saver.run` (save.ts). */
export type RunChange = (apply: () => unknown, undo?: () => void) => void;

/** What a control does outside a row that saves: the change, and nothing else. A failure is the caller's own, as it always was. */
const plain: RunChange = (apply) => {
  apply();
};

export const RowSaveContext = createContext<RunChange | null>(null);

/** The `run` of the row this control is in, or one that only makes the change when it is in none. */
export function useRowSave(): RunChange {
  return useContext(RowSaveContext) ?? plain;
}
