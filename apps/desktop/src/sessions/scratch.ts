// A coding chat with no project (item 258): the + menu's folder chip offers "No project (scratch folder)", which makes a folder of
// its own under the home folder with git started in it, and the session starts there. It is the same step New project takes
// (`SessionHost.projectNew`, src-tauri/src/new_project.rs), so the shell's rules hold unchanged: nothing outside the home folder,
// nothing over a folder that holds files, git with no hook and no template. Nothing is written anywhere else and nothing is sent.
//
// Every scratch folder is a new one, named by the minute it was made, so two scratch chats never share files and one is never
// found holding another's work. A folder the person starts nothing in stays empty (a few bytes of git); the person can delete it.
import { trimEndChars } from "../lib/linearText";
import type { SessionHost } from "./host";

/** The folder under home that holds every scratch folder. Plain letters: it is typed into a shell by agents, so no space. */
export const SCRATCH_DIR = "manut-scratch";
const SCRATCH_PATH_RE = new RegExp(`/${SCRATCH_DIR}/chat-(\\d{4}-\\d{2}-\\d{2})-(\\d{2})(\\d{2})(?:-(\\d+))?$`);

const two = (n: number): string => String(n).padStart(2, "0");

/** The scratch folder for `now` (a local time), as a path under `home`, with `n` (2 and up) after the name for a second one made in
 *  the same minute. Null when there is no home folder to put it in. */
export function scratchPath(home: string | null, now: Date, n = 1): string | null {
  const h = trimEndChars(home ?? "", "/");
  if (!h.startsWith("/")) return null;
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  return `${h}/${SCRATCH_DIR}/chat-${stamp}${n > 1 ? `-${n}` : ""}`;
}

/** How many names are tried before it gives up: a minute is long enough for a person to make a handful, never this many. */
const TRIES = 20;

export type ScratchMade = { ok: true; folder: string } | { ok: false; why: string };

/** Make a scratch folder with git in it. `why` is the shell's code (`bad_path`, `outside_home`, `make_failed:...`), or `no_home`
 *  or `no_host` when this build cannot make one. A name already taken (`not_empty`, `not_a_folder`) is skipped for the next. */
export async function makeScratch(host: Pick<SessionHost, "projectNew">, home: string | null, now: Date = new Date()): Promise<ScratchMade> {
  if (!host.projectNew) return { ok: false, why: "no_host" };
  for (let n = 1; n <= TRIES; n++) {
    const path = scratchPath(home, now, n);
    if (!path) return { ok: false, why: "no_home" };
    try {
      const made = await host.projectNew(path);
      return { ok: true, folder: made.folder };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      if (why !== "not_empty" && why !== "not_a_folder") return { ok: false, why };
    }
  }
  return { ok: false, why: "not_empty" };
}

/** When a scratch folder was made, as "2026-12-04 09:05" (or "2026-12-04 09:05 (2)" for the second made in that minute), read from its name; null for any folder that is not one of ours (a folder the
 *  person made by hand in the same place, say), so only a folder this app made gets the scratch name and the Keep item. */
export function scratchWhen(cwd: string): string | null {
  const m = SCRATCH_PATH_RE.exec(trimEndChars(cwd, "/"));
  // a second folder made in the same minute keeps its number, so two folders never share one label
  return m ? `${m[1]} ${m[2]}:${m[3]}${m[4] ? ` (${m[4]})` : ""}` : null;
}

/** The scratch folders that hold a chat and nothing else the list shows (a chat is not a terminal row), in the order the chats are given.
 *  The list draws a header for each so a chat-only scratch folder can be kept as a project from its menu; the folder is not added to the
 *  saved list, since an added folder has no Keep item. */
export function chatScratchFolders(rows: readonly { cwd: string }[]): string[] {
  return [...new Set(rows.filter((r) => scratchWhen(r.cwd) !== null).map((r) => r.cwd))];
}
