// What the Code room calls a folder where it shows no path (item 328): the Simple view's folder chip and its menu under the box, and
// the project picker over Kit's dial. A folder is its own name, and two folders of one name are told apart by the name of the folder
// each is in ("shop (in work)"), which is a name and never a path (docs/design/redesign/flows/code.md: the Simple view never shows a
// file path). Without it two recent folders of one name were drawn alike, and a person could send words to a folder they did not mean
// (CodeRabbit on #476).
import { t } from "../i18n";
import { folderName, parentPath } from "../sessions/agents";

/** What each of `paths` is called: its name, and for folders of one name the name of the folder each is in as well. Folders whose
 *  parents share a name too stay alike: telling them apart would take a path, and such a pair is rare. */
export function folderLabels(paths: readonly string[]): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const p of new Set(paths)) {
    const name = folderName(p);
    byName.set(name, [...(byName.get(name) ?? []), p]);
  }
  const labels = new Map<string, string>();
  for (const [name, same] of byName) {
    for (const p of same) {
      const parent = parentPath(p);
      labels.set(p, same.length > 1 && parent ? t("room.folderIn", { name, parent: folderName(parent) }) : name);
    }
  }
  return labels;
}
