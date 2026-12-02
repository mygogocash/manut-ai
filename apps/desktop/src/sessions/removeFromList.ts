// "Remove from list" in a folder header's menu (SessionsSection.tsx): the list forgets a folder the person added, and with it the
// source-control choices kept for that folder (Settings › Source control › For one project, lib/sourceControl.ts). Nothing on disk
// changes, and the sessions running there go on (item 99c).
import { forgetProjectSource } from "../lib/sourceControl";
import { getFolderPrefs, removeFolder, setFolderGone, setFolderPrefs } from "./folders";

export function removeFromList(cwd: string): void {
  setFolderGone(cwd, false);
  setFolderPrefs(removeFolder(getFolderPrefs(), cwd));
  // The choices are kept by the folder's path, so ones left behind would start whatever is checked out at that path next.
  forgetProjectSource(cwd);
}
