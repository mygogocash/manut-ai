// Whose sizes the Developer view shows now (item 351, workspaceSizes.ts): the workspace the app shows, and the project of what is
// open. A lane's project is its session's folder; the Code page's is the project its picker shows (the same choice Kit's panel
// makes, `shownProject`); anywhere else there is no project, and the terminal panel there keeps the workspace's own height.
import { useStore } from "../state/store";
import { useSessions } from "../sessions/sessions";
import { addedFolders, useFolderPrefs } from "../sessions/folders";
import { codeProjects } from "./KitPanel";
import { useLaneProjectsRead } from "./KeptLanes";
import { shownProject, useCodeProject } from "./codeProject";
import type { SizeScope } from "./workspaceSizes";

/** The project the Code page shows, worked out as Kit's panel works it out, so the page's sizes are the panel's project's. */
export function useShownCodeProject(): string {
  return useShownCodeProjectRead().project;
}

/** The Code page's project, and whether it is settled: false while the lanes' projects (one source of the list) have not been read
 *  yet, when the project shown may still change to one of them. */
function useShownCodeProjectRead(): { project: string; settled: boolean } {
  const ss = useSessions();
  const prefs = useFolderPrefs();
  const lanes = useLaneProjectsRead();
  const picked = useCodeProject();
  const projects = codeProjects(ss.list.map((r) => r.cwd).filter(Boolean), addedFolders(prefs), lanes.projects);
  return { project: shownProject(projects, picked), settled: lanes.read };
}

/** The scope of what the main column shows: an open session's folder, the Code page's project, or none. */
export function useWorkspaceScope(): SizeScope {
  return useWorkspaceScopeRead().scope;
}

/** The scope, and whether it is settled. On the Code page it is not settled until the lanes' projects are read, since the project
 *  shown may still change to one of them: a size set before then would be written under the wrong project (CodeRabbit on #830), so a
 *  caller that writes a size waits for `settled`. A lane's own scope, and the scope anywhere else, is settled at once. */
export function useWorkspaceScopeRead(): { scope: SizeScope; settled: boolean } {
  const s = useStore();
  const ss = useSessions();
  const code = useShownCodeProjectRead();
  const workspace = s.shops.current ?? "";
  // Settings is a window over the place it was opened from, whose sizes stay the ones in use under it.
  const view = s.ui.view === "settings" ? (s.ui.under ?? s.ui.back) : s.ui.view;
  if (view === "session" && s.ui.session) {
    const rec = ss.list.find((r) => r.id === s.ui.session);
    return { scope: { workspace, project: rec?.cwd ?? "" }, settled: true };
  }
  if (view === "code") return { scope: { workspace, project: code.project }, settled: code.settled };
  return { scope: { workspace, project: "" }, settled: true };
}
