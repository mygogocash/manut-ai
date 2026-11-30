// The one `MachineMoves` of this desktop (item 108i). The machine's side of a move (serve.ts, for a connection with Work) and this
// Mac's own part of a move it makes from or to a machine (machines/MoveProject.tsx) share it, so what it holds open, its limit of
// two moves and the staging folders it drops all count both. Nothing is made until a move is asked for, and where there is no
// shell (the browser, Practice mode) there is none: `localMoves()` is null and no part of moving is offered.
import { toBase64Url } from "@manut/remote-channel";
import { diskWarn } from "../lib/disk";
import { addFolder, getFolderPrefs, setFolderGone, setFolderPrefs } from "../sessions/folders";
import { getHost } from "../sessions/host";
import { getSessions } from "../sessions/sessions";
import { knownMachineProjects } from "./fromMachine";
import { shellMoves } from "./moveShell";
import { MachineMoves } from "./moves";

/** A project's id as `projects` names it: a SHA-256 of its folder, never the folder. */
export async function projectIdOf(cwd: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cwd))));
}

let made: MachineMoves | null | undefined;

export function localMoves(): MachineMoves | null {
  if (made !== undefined) return made;
  const shell = shellMoves();
  if (!shell) return (made = null);
  const known = knownMachineProjects({ sessions: getSessions(), host: getHost() });
  made = new MachineMoves({
    shell,
    folder: async (project) => (await known()).find((p) => p.id === project)?.cwd,
    timers: { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
    now: () => Date.now(),
    diskCritical: async () => (await getHost().diskWatch(diskWarn())).level === "critical",
    // The new project is listed on the Code page and offered to machines in `projects`, as a folder the person added.
    addProject: (folder) => {
      setFolderGone(folder, false);
      setFolderPrefs(addFolder(getFolderPrefs(), folder));
    },
  });
  return made;
}

/** For tests. */
export function resetLocalMovesForTests(): void {
  made = undefined;
}
