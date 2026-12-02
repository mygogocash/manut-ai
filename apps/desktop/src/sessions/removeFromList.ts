// "Remove from list" in a folder header's menu (SessionsSection.tsx): the list forgets a folder the person added, and with it the
// choices kept for that folder by its path (Settings › Source control › For one project, lib/sourceControl.ts, and Settings ›
// Worktrees › For one project, lib/worktrees.ts): all of source control's but an own "Automatically pull: off", and the worktree choices
// that make the app do more and are on (a remote start, the two clean-ups) but not an own "no" nor the prefix and sparse folders. What is
// kept never makes the app do more, which a folder that stays on screen (a session still runs there) must not start doing (the review of
// 99c). Nothing on disk changes, and the sessions running there go on.
//
// It is whole or nothing. The list and the choices are separate entries in storage, and either alone does harm: the choices left behind are
// inherited by whatever is checked out at that path next, and the choices forgotten while the folder stays on the list come back with
// the folder, without them (CodeRabbit's finding on PR 151). Storage can refuse a write (full or blocked) without a word, so each is read
// back, and when one was refused what was written before it is put back. The folder then stays on the list, where the menu still offers
// the removal again.
//
// What it cannot make whole, and what the person sees (item 99d, CodeRabbit's last findings on PR 151):
// - Storage refuses the list and then refuses to take the choices back. They are held in memory (`stranded`), the folder stays on the
//   list, its header says that its removal could not be put right (`setFolderStuck`), and removing it again first puts them back and then
//   removes it, or says so again when storage still refuses. They are lost only if the app closes first, since the storage that refused
//   them would refuse a note of them too. What goes back is only what the removal took, and not a choice the person has set, reset or
//   cleared for the folder since (`touchedFields` in lib/sourceControl.ts, which the setters fill). A choice another window of the app
//   changed in the same storage is seen only as what it left there: a choice it set wins, and one it cleared that the removal had left
//   stays cleared, but one it reset that the removal had forgotten leaves nothing to tell it from a forgotten one, and comes back.
// - The app stops between the writes (killed, or the power lost), which a later session cannot put right. The only record of the choices
//   would be one written before the first write, to the same storage, and read when the app starts: a second thing to keep whole, and to
//   keep from overwriting what the person set since, for a stop that cuts one short call in two and costs a few choices the person can set
//   again. What is on disk after any stop is one of four states, because the choices go first and the list last: nothing changed; the
//   source-control choices forgotten and the worktree ones not yet; both forgotten with the folder still listed; or all of it done. Never
//   the folder off the list with a choice that does more left, which would hand it to another repository. In the second the person sees
//   the folder still listed, with its worktree choices still on the Worktrees page; in the third, still listed with none of its own that
//   does more (an own pull off and the branch prefix stay, as in any removal), so every project's choices are what is in force. Nothing
//   is hidden, and every merge still shows its method and its credits in the ask before anything is sent. Removing the folder again goes
//   through from any of the four and finishes what was left.
import { forgetProjectSource, type Forgot } from "../lib/sourceControl";
import { forgetProjectWorktrees } from "../lib/worktrees";
import { folderPrefsKept, getFolderPrefs, pathKey, removeFolder, setFolderGone, setFolderPrefs, setFolderStuck } from "./folders";

/** What a removal could not put back, by folder, held for a try later in this run: the person's choices, forgotten while the folder is
 *  still listed. */
const stranded = new Map<string, Forgot[]>();

/** Forgets what is held for a retry, which a test starts without. */
export function dropStranded(): void {
  stranded.clear();
}

/** Puts back what an earlier removal of this folder could not, now that storage may keep it: true when nothing is held or all of it went
 *  back, and false, still held, when storage refuses again. */
function settle(key: string): boolean {
  const held = stranded.get(key);
  if (!held) return true;
  const still = held.filter((f) => !f.undo());
  if (still.length) {
    stranded.set(key, still);
    return false;
  }
  stranded.delete(key);
  setFolderStuck(key, false);
  return true;
}

/** A removal that did not finish: what it forgot is put back, last first, and what storage will not take back is held and told (the
 *  folder's header says so), not hidden. Always false, as a removal that stopped is not done. */
function stop(key: string, done: readonly Forgot[]): false {
  const refused: Forgot[] = [];
  for (const forgot of [...done].reverse()) if (forgot.changed && !forgot.undo()) refused.push(forgot);
  if (refused.length) {
    stranded.set(key, [...(stranded.get(key) ?? []), ...refused]);
    setFolderStuck(key, true);
  }
  return false;
}

/** True when the folder is off the list and its choices are forgotten; false when storage refused one of them and the folder stays. A
 *  false after choices could not be put back is told in the folder's header (`useStuckFolders`). */
export function removeFromList(cwd: string): boolean {
  const key = pathKey(cwd);
  // an earlier removal that left this folder's choices forgotten comes first: they go back, and are forgotten again by this one
  if (!settle(key)) return false;
  const listed = getFolderPrefs();
  const next = removeFolder(listed, cwd);
  // The choices first: when storage refuses one, only those before it have been touched, and they go back.
  const done: Forgot[] = [];
  for (const forget of [forgetProjectSource, forgetProjectWorktrees]) {
    const forgot = forget(cwd);
    if (!forgot) return stop(key, done);
    done.push(forgot);
  }
  if (next !== listed) {
    setFolderPrefs(next);
    // Only a pair that was written needs to agree. With no choices forgotten the list stands alone, and storage that cannot keep it
    // (blocked, say) holds the removal for this run, as it does every other change to the list.
    if (done.some((forgot) => forgot.changed) && !folderPrefsKept()) {
      setFolderPrefs(listed);
      return stop(key, done);
    }
  }
  // the group goes on while a session runs there, and it is no longer found gone once the list stops naming it
  setFolderGone(cwd, false);
  return true;
}
