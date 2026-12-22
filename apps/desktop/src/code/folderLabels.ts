// What the Code room calls a folder where it shows no path (item 328): the Simple view's folder chip and its menu under the box, and
// the project picker over Kit's dial. A folder is its own name, and two folders of one name are told apart by the name of one folder
// each is in ("shop (in work)"), which is a name and never a path (docs/design/redesign/flows/code.md: the Simple view never shows a
// file path). Without it two recent folders of one name were drawn alike, and a person could send words to a folder they did not mean
// (CodeRabbit on #476).
import { t } from "../i18n";
import { folderName, parentPath } from "../sessions/agents";
import { pathKey } from "../sessions/folders";
import { scratchWhen } from "../sessions/scratch";

/** Matches the app's default scratch folder (`<home>/.manut/scratch`) on POSIX or Windows paths. */
const DEFAULT_SCRATCH_RE = /(?:^|[\\/])\.manut[\\/]scratch$/;

/** Whether `path` is an internal Manut scratch folder (either the default `~/.manut/scratch` folder or a dated
 *  `manut-scratch/chat-...` folder), so Simple view can show a plain workspace explanation instead of `"scratch"`. */
export function isAppScratchFolder(path: string, scratch?: string | null): boolean {
  if (!path) return false;
  const key = pathKey(path);
  if (scratch && key === pathKey(scratch)) return true;
  return DEFAULT_SCRATCH_RE.test(key) || scratchWhen(path) !== null;
}

/** The Simple-view label for `path`: replaces internal scratch folder names with a plain workspace label, and falls
 *  back to `folderLabels` disambiguation or the folder's basename without ever showing a raw file path. */
export function simpleFolderLabel(path: string, labels: ReadonlyMap<string, string> | null, scratch?: string | null): string {
  if (!path) return "";
  if (isAppScratchFolder(path, scratch)) {
    const when = scratchWhen(path);
    return when ? t("sessions.simpleScratchDated", { when }) : t("sessions.simpleScratch");
  }
  return labels?.get(path) ?? folderName(path);
}

/** The names of the folders that hold `path`, nearest first (`/a/b/c` -> b, a), up to and not including the disk's own top, which is
 *  no folder's name to go by. */
function holders(path: string): string[] {
  const names: string[] = [];
  for (let p = parentPath(path); p; ) {
    const name = folderName(p);
    if (name === "/" || /^[A-Za-z]:\\$/.test(name)) break;
    names.push(name);
    const up = parentPath(p);
    if (up === p) break;
    p = up;
  }
  return names;
}

/** What each of `paths` is called: its name, and for folders of one name the name of the nearest folder holding each that holds none
 *  of the others, so "in a" says which one it is: `/home/you/code/shop` and `/home/you/work/shop` are "shop (in code)" and "shop (in
 *  work)", `/a/site/shop` and `/b/site/shop` are "shop (in a)" and "shop (in b)". A folder with no such holder is named by the folder
 *  it is in; where two would meet, the one with fewer holders left keeps the name and the other moves up to one no label names yet,
 *  and a tie goes to the path first in order, so the labels never hang on the order of `paths`. Still one name each, never the names
 *  between, which would be a path in all but its slashes. The one exception: folders left with no holder's name of their own, as
 *  `/work/shop` and `/work/work/shop`, every folder above both being "work", stay alike, since only a path would tell them apart; the
 *  Developer view shows it. */
export function folderLabels(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  // in one order whatever order they came in, so equal claims on a name always settle the same way
  for (const p of [...new Set(paths)].sort()) {
    const name = folderName(p);
    byName.set(name, [...(byName.get(name) ?? []), p]);
  }
  const labels = new Map<string, string>();
  for (const [name, same] of byName) {
    if (same.length === 1) {
      labels.set(same[0]!, name);
      continue;
    }
    const up = same.map(holders);
    const pick: (string | undefined)[] = up.map((mine, i) => mine.find((h) => up.every((other, j) => j === i || !other.includes(h))) ?? mine[0]);
    // Two can still meet on one holder when each is held where the other is. Of those, the one with the fewest holders free keeps it
    // and the rest move to their nearest holder no label names yet, so the labels do not hang on the order the folders came in.
    const free = (i: number) => up[i]!.filter((h) => !pick.includes(h));
    for (let round = 0; round < same.length; round++) {
      let moved = false;
      for (const held of new Set(pick)) {
        const meeting = pick.flatMap((h, i) => (held !== undefined && h === held ? [i] : []));
        if (meeting.length < 2) continue;
        meeting.sort((a, b) => free(a).length - free(b).length);
        for (const i of meeting.slice(1)) {
          const to = free(i)[0];
          if (to === undefined) continue;
          pick[i] = to;
          moved = true;
        }
      }
      if (!moved) break;
    }
    same.forEach((p, i) => {
      const holder = pick[i];
      labels.set(p, holder ? t("room.folderIn", { name, parent: holder }) : name);
    });
  }
  return labels;
}
