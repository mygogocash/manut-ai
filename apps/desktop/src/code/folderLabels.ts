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

/** What each of `paths` is called: its name, and for folders of one name the name of the nearest folder holding each whose name the
 *  others do not have at that height: `/home/you/code/shop` and `/home/you/work/shop` are "shop (in code)" and "shop (in work)", and
 *  `/a/site/shop` and `/b/site/shop` are "shop (in a)" and "shop (in b)". Still one name each, never the names between, which would be
 *  a path in all but its slashes. A folder no height tells apart (rare) is named by the folder it is in. */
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
    same.forEach((p, i) => {
      const mine = up[i]!;
      const at = mine.findIndex((holder, height) => up.every((other, j) => j === i || other[height] !== holder));
      const holder = mine[at >= 0 ? at : 0];
      labels.set(p, holder ? t("room.folderIn", { name, parent: holder }) : name);
    });
  }
  return labels;
}
