// The project the Code page shows (item 167a): the one its picker names, which Kit's panel and its Lanes band are about. It was
// the panel's own state; the side menu now lists every project's lanes with this one first, so it is kept here, where both read
// it. The page's own pick lasts while the app runs; a new start uses the preferred project from the first visit or Settings
// (item 167j), else the newest session as before. Every reader uses the same fallback, including the side menu.
//
// Opening a lane does not change it. The menu's groups then stay where they are while the person goes from lane to lane, by a
// row or by the previous and next lane keys, so a row is never moved out from under the pointer, and the keys step through one
// order that does not change as they step (docs/decisions/167a-lanes-in-menu.md).
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { codePreferences, subscribeCodePreferences } from "./codeVisitState";

let picked: string | null = null;
const listeners = changes();

/** The page's pick, else the preferred project, or null when neither has been chosen. */
export const getCodeProject = (): string | null => picked ?? codePreferences().project;

export function setCodeProject(root: string | null): void {
  if (root === picked) return;
  picked = root;
  listeners.emit();
}

const subscribe = (f: () => void) => {
  const offPage = listeners.subscribe(f);
  const offPreferences = subscribeCodePreferences(f);
  return () => { offPage(); offPreferences(); };
};
export const useCodeProject = (): string | null => useSyncExternalStore(subscribe, getCodeProject, getCodeProject);

/** The project the Code page shows of `projects` (its list, in its order): the one picked while it is listed, else the first. */
export const shownProject = (projects: readonly string[], chosen: string | null): string => (chosen && projects.includes(chosen) ? chosen : (projects[0] ?? ""));
