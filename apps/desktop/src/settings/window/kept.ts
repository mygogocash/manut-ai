// A preference kept on this computer, changed through its row (item 326). The app's small preferences are written by functions that swallow
// a storage that refuses the write (sound/prefs.ts, lib/outside.ts, sidebar/updateChannel.ts and the like) and read straight back from that
// storage, so `keptOrThrow` (save.ts) can tell a choice that was dropped. This is that check with the row's words, and with the control
// brought to what is kept either way, so a control that held its own copy of the value never shows one that was not kept: the row says
// "Couldn't save. This computer would not keep it. Try again." and the old value stays. Call it inside the row's handler (a `Toggle`,
// `Modes` or `useRowSave` run), which is where its throw is heard.
import { t } from "../../i18n";
import { keptOrThrow } from "./save";

/** Whether this computer's storage can be read at all. Those getters take a storage that throws on a read for a missing value and answer
 *  their default, so on such a storage every read-back is the default, whatever was chosen and whatever is still stored. */
function readable(): boolean {
  try {
    localStorage.getItem("manut.probe");
    return true;
  } catch {
    return false;
  }
}

/** A preference that a store holds in memory and writes through to this computer (the look and the theme: `setLook`, `setTheme` in
 *  state/createStore.ts), changed through its row. It cannot be read back, since memory always reads as written, so the writer says
 *  whether the copy was written, and that is what this reads. `change` makes the choice and says it; when the copy was not written,
 *  `back` puts the old choice in force again and this throws, so the row says "Couldn't save. This computer would not keep it. Try
 *  again." with the control showing what the next start will have, as `kept` does for the preferences that are read back. The control
 *  has to go back for the person to try again: a switch that shows the new choice already has nothing to press. What comes after a
 *  call in a handler runs only for a choice that was kept (CodeRabbit on #478). */
export function keptThrough(change: () => boolean, back: () => void): void {
  if (change()) return;
  back();
  throw new Error(t("set.saveNotKept"));
}

/** Write `want` with `write`, read it back with `read`, and hand what is kept to `show` (the control's own state), whether the write held or
 *  not. Throws when it did not, so what comes after a call in a handler runs only for a choice that was kept. A storage that cannot be
 *  read is a choice that was not kept, since a read-back that is the default proves nothing (the choice may be the default while the old
 *  one is still stored), and what is kept cannot be known, so the control is left as it was (CodeRabbit on #478). A preference whose value
 *  is held in memory by a store, and written through to the storage, always reads back as written and cannot be checked this way: the
 *  look and the theme say it from their writer, and `keptThrough` above reads that. */
export function kept<T>(write: () => void, read: () => T, want: T, show?: (kept: T) => void): void {
  const why = t("set.saveNotKept");
  const trusted = (): T => {
    if (!readable()) throw new Error(why);
    return read();
  };
  try {
    keptOrThrow(write, trusted, want, why);
  } finally {
    if (readable()) show?.(read());
  }
}
