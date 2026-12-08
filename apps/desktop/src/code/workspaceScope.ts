// Whose sizes the Developer view shows now (item 351, workspaceSizes.ts): the workspace the app shows, and the project of what is
// open. A lane's project is its session's folder; the Code page's is the project its picker shows (the same choice Kit's panel
// makes, `shownProject`); anywhere else there is no project, and the terminal panel there keeps the workspace's own height.
import { useStore } from "../state/store";
import { useSessions } from "../sessions/sessions";
import { addedFolders, useFolderPrefs } from "../sessions/folders";
import { codeProjects } from "./KitPanel";
import { useLaneProjects } from "./KeptLanes";
import { shownProject, useCodeProject } from "./codeProject";
import type { SizeScope } from "./workspaceSizes";

/** The project the Code page shows, worked out as Kit's panel works it out, so the page's sizes are the panel's project's. */
export function useShownCodeProject(): string {
  const ss = useSessions();
  const prefs = useFolderPrefs();
  const lanesMadeIn = useLaneProjects();
  const picked = useCodeProject();
  const projects = codeProjects(ss.list.map((r) => r.cwd).filter(Boolean), addedFolders(prefs), lanesMadeIn);
  return shownProject(projects, picked);
}

/** The scope of what the main column shows: an open session's folder, the Code page's project, or none. */
export function useWorkspaceScope(): SizeScope {
  const s = useStore();
  const ss = useSessions();
  const code = useShownCodeProject();
  const workspace = s.shops.current ?? "";
  // Settings is a window over the place it was opened from, whose sizes stay the ones in use under it.
  const view = s.ui.view === "settings" ? (s.ui.under ?? s.ui.back) : s.ui.view;
  if (view === "session" && s.ui.session) {
    const rec = ss.list.find((r) => r.id === s.ui.session);
    return { workspace, project: rec?.cwd ?? "" };
  }
  if (view === "code") return { workspace, project: code };
  return { workspace, project: "" };
}
