// "Remove from list" in a folder header's menu (SessionsSection.tsx): the list forgets a folder the person added, and with it the
// source-control choices kept for that folder (Settings › Source control › For one project, lib/sourceControl.ts), but for an own
// "Automatically pull: off", which a folder that stays on screen must not lose (the review of 99c). Nothing on disk changes, and the
// sessions running there go on.
//
// It is whole or nothing. The list and the choices are two entries in storage, and either alone does harm: the choices left behind are
// inherited by whatever is checked out at that path next, and the choices forgotten while the folder stays on the list come back with
// the folder, without them (CodeRabbit's finding on PR 151). Storage can refuse a write (full or blocked) without a word, so each is read
// back, and when the second was refused the first is put back. The folder then stays on the list, where the menu still offers the
// removal again.
import { forgetProjectSource } from "../lib/sourceControl";
import { folderPrefsKept, getFolderPrefs, removeFolder, setFolderGone, setFolderPrefs } from "./folders";

/** True when the folder is off the list and its choices are forgotten; false when storage refused one of them and nothing changed. */
export function removeFromList(cwd: string): boolean {
  const listed = getFolderPrefs();
  const next = removeFolder(listed, cwd);
  // The choices first: when storage refuses them, nothing else has been touched, so there is nothing to put back.
  const forgot = forgetProjectSource(cwd);
  if (!forgot) return false;
  if (next !== listed) {
    setFolderPrefs(next);
    // Only a pair that was written needs to agree. With no choices forgotten the list stands alone, and storage that cannot keep it
    // (blocked, say) holds the removal for this run, as it does every other change to the list.
    if (forgot.changed && !folderPrefsKept()) {
      forgot.undo();
      setFolderPrefs(listed);
      return false;
    }
  }
  // the group goes on while a session runs there, and it is no longer found gone once the list stops naming it
  setFolderGone(cwd, false);
  return true;
}
