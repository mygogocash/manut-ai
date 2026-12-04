// Opening a lane or a listed project in an editor on this machine's own screen, for a connection with Work and Terminal (item
// 278k; docs/multi-machine.md, part 15; the wire is editors.ts's). The folder is found here, from this machine's own records,
// and never read from the request:
// - a chat is mapped to its lane's own folder by the rule the local Files pane and `files_list` use (filesHost.ts `laneDir`), so
//   Kit's, Buddy's, a terminal's row and a session with no folder of its own are `no_lane`;
// - a project id is mapped to its folder by the list this machine gives `projects` (fromMachine.ts `terminalFolder`), so an id it
//   did not list is `no_project`, and the home folder a terminal may start in is not offered: it is no project.
// The editor is one id of 107's list that the shell says is installed now, and it is opened by the shell's one launcher
// (`openInEditor`, folder_open.rs `open_in_editor`), which checks again that the id is on its list and installed and that the
// folder is an existing absolute one, and starts the editor with the folder as its one argument. Only fixed words cross back:
// a launcher's error may name a path.
import type { RemoteEditorId } from "@manut/remote-channel";
import { isRemoteEditorId } from "@manut/remote-channel";
import { laneDir, type FilesDeps } from "./filesHost";
import type { EditorTarget, MachineEditors } from "./editors";

/** The part of the page's host this needs (sessions/host.ts): the shell's list of installed editors and its launcher. */
export interface EditorsHost {
  editors?(): Promise<{ id: string; label: string }[]>;
  openInEditor?(cwd: string, editor: string): Promise<void>;
}

export interface EditorsDeps {
  readonly sessions: FilesDeps["sessions"];
  /** A project id this machine lists (`projects`) to its folder; undefined for any other id. */
  readonly folder: (project: string) => Promise<string | null | undefined>;
  readonly host: EditorsHost;
}

export function machineEditors(d: EditorsDeps): MachineEditors {
  const installed = async (): Promise<RemoteEditorId[]> => {
    if (!d.host.editors) return [];
    try {
      const ids = (await d.host.editors()).map((e) => e.id);
      return ids.filter(isRemoteEditorId).filter((id, i, all) => all.indexOf(id) === i);
    } catch {
      return [];
    }
  };
  /** The target's own folder, or the word that refuses it. */
  const admit = async (target: EditorTarget, editor: RemoteEditorId): Promise<{ dir: string } | { why: string }> => {
    if (!d.host.openInEditor || !d.host.editors) return { why: "not_offered" };
    const resolve = async (): Promise<{ dir: string } | { why: string }> => {
      if ("chat" in target) {
        const dir = laneDir(d.sessions, target.chat);
        return dir ? { dir } : { why: "no_lane" };
      }
      const dir = await d.folder(target.project);
      return dir ? { dir } : { why: "no_project" };
    };
    const first = await resolve();
    if ("why" in first) return first;
    if (!(await installed()).includes(editor)) return { why: "no_editor" };
    // Looked up again after the editor list, which waits on the shell: the lane may have ended or the project gone from the list
    // meanwhile, and the folder handed to the launcher is the one found last, immediately before it.
    return resolve();
  };
  return {
    installed,
    check: async (target, editor) => {
      const admitted = await admit(target, editor);
      return "why" in admitted ? admitted.why : null;
    },
    open: async (target, editor, may) => {
      // Admitted again after the sheet: the lane may have ended, the project gone from the list or the editor been removed while
      // the passkey's answer was checked.
      const admitted = await admit(target, editor);
      if ("why" in admitted) return admitted.why;
      const denied = may();
      if (denied) return denied;
      try {
        // The folder as this machine found it and the id as the list has it: nothing else of the request reaches the launcher.
        await d.host.openInEditor!(admitted.dir, editor);
      } catch {
        return "not_taken";
      }
      return null;
    },
  };
}
