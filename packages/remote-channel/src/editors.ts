// The editors a machine may be asked to open a folder in from afar (item 278k; docs/multi-machine.md, part 15). It is item
// 107's fixed list (`EDITOR_IDS` in apps/desktop/src/code/editor.ts, the shell's `EDITORS` in folder_open.rs), named here so
// that the machine and both clients read one list: a request names an editor by one of these ids and never by a path, a
// flag or a command. The desktop's test checks the two lists are the same, so neither can grow without the other.
//
// The names are the editors' own, which no dictionary translates, as the shell's labels are not.

export const REMOTE_EDITOR_IDS = ["vscode", "cursor", "windsurf", "zed", "xcode"] as const;
export type RemoteEditorId = (typeof REMOTE_EDITOR_IDS)[number];

export const REMOTE_EDITOR_NAMES: Readonly<Record<RemoteEditorId, string>> = Object.freeze({
  vscode: "VS Code",
  cursor: "Cursor",
  windsurf: "Windsurf",
  zed: "Zed",
  xcode: "Xcode",
});

/** Whether `value` is one id of the list, exactly: anything else (a path, a flag, a command, another case) is not. */
export function isRemoteEditorId(value: unknown): value is RemoteEditorId {
  return typeof value === "string" && (REMOTE_EDITOR_IDS as readonly string[]).includes(value);
}

/** The ids a machine's `status` says it has, as a client reads them: each one of the list, once, in the list's order. A
 *  value that is not a list of known ids is none, so a client never offers an editor the machine did not name. */
export function readRemoteEditors(value: unknown): RemoteEditorId[] | null {
  if (!Array.isArray(value) || value.length > REMOTE_EDITOR_IDS.length || !value.every(isRemoteEditorId)) return null;
  return REMOTE_EDITOR_IDS.filter((id) => value.includes(id));
}
