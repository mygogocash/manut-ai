// What the Code room calls a folder where it shows no path (item 328): the Simple view's folder chip and its menu under the box, and
// the project picker over Kit's dial. A folder is its own name, and two folders of one name are told apart by the name of one folder
// each is in ("shop (in work)"), which is a name and never a path (docs/design/redesign/flows/code.md: the Simple view never shows a
// file path). Without it two recent folders of one name were drawn alike, and a person could send words to a folder they did not mean
// (CodeRabbit on #476).
import { t } from "../i18n";
import { folderName, parentPath } from "../sessions/agents";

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
 *  it is in, and when that meets another's label it moves up to a holder no label names yet. Still one name each, never the names
 *  between, which would be a path in all but its slashes; folders nested so that no single name is left for one stay alike (rare). */
export function folderLabels(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const p of new Set(paths)) {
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
    const pick = up.map((mine, i) => mine.find((h) => up.every((other, j) => j === i || !other.includes(h))) ?? mine[0]);
    // the labels as they are given, so a later folder whose label would meet an earlier one's takes another
    const given = new Set<string | undefined>();
    pick.forEach((h, i) => {
      const holder = given.has(h) ? (up[i]!.find((x) => !given.has(x) && !pick.includes(x)) ?? h) : h;
      given.add(holder);
      labels.set(same[i]!, holder ? t("room.folderIn", { name, parent: holder }) : name);
    });
  }
  return labels;
}
