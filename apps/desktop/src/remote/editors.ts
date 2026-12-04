// Open on that machine, in an editor there (item 278k; docs/multi-machine.md, part 15). A connection with Work and Terminal may
// ask this machine to open one of its own folders in one of item 107's editors, on this machine's own screen, with its passkey
// each time. The request names a chat, which this machine maps to that lane's own folder from its own sessions (as `files_list`
// does), or a project id this machine listed (as `term_open` does), and an editor id from 107's list that this machine has. No
// folder, path, flag or command ever comes from the request: the folder is the machine's own, and the editor is opened by the
// shell's one launcher (src-tauri/src/folder_open.rs `open_in_editor`), which takes an id from its fixed list and an existing
// absolute folder as one argument, and refuses an editor that is not installed.
//
// This module is what the server reads (serve.ts): the request, its target and the words it may be refused with. The opening
// itself is `editorsHost.ts`'s, kept apart so that what imports the server does not take in the page's sessions.
import type { RemoteEditorId } from "@manut/remote-channel";
import type { MayWork } from "./work";

export const EDITOR_REQUESTS = ["editor_open"] as const;

/** What an opening names: a lane's chat, or a project this machine listed. Never both, and never a folder. */
export type EditorTarget = { readonly chat: string } | { readonly project: string };

/** The request as the passkey binds it: the target, then the editor, in this order (the clients build it the same way). */
export type EditorOpen = ({ readonly chat: string } | { readonly project: string }) & { readonly editor: RemoteEditorId };

export interface MachineEditors {
  /** The ids of 107's list that are installed here now, in the list's order: what `status` tells a connection that may open one. */
  installed(): Promise<RemoteEditorId[]>;
  /** What can be refused before any passkey is asked for: a chat that is no lane of this app here (`no_lane`), a project id this
   *  machine does not list (`no_project`), an editor of the list it does not have (`no_editor`), or a shell without the
   *  launcher (`not_offered`). Null when it may be asked. */
  check(target: EditorTarget, editor: RemoteEditorId): Promise<string | null>;
  /** Opens the target's own folder in the editor, after the passkey, checking all of `check` again and `may` after each wait.
   *  Null when it opened; otherwise one of `check`'s words, `may`'s, or `not_taken` for a launcher that failed. */
  open(target: EditorTarget, editor: RemoteEditorId, may: MayWork): Promise<string | null>;
}
