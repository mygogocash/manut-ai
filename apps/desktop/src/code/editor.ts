// Open a folder in the person's editor (item 107). The shell knows a fixed list of editors (src-tauri/src/folder_open.rs
// `EDITORS`) and says which are installed here; the page names one by its id and never by a path or a command. A typed
// command is not offered: it would be a way to run anything, which needs the design of an ask (docs/decisions.md).
//
// Every function takes the host it is to ask, so a test stands in for the shell and a store built with a host keeps asking
// that one, never the app's global one.
import { useEffect, useState, useSyncExternalStore } from "react";
import { t } from "../i18n";
import { changes } from "../lib/changes";
import { readStorage, writeStorage } from "../lib/storage";
import { pathKey } from "../sessions/folders";

export interface EditorInfo {
  id: string;
  label: string;
}

/** The part of a host this needs: optional, so a shell older than item 107 offers no editor and the menus show none. */
export interface EditorHost {
  editors?(): Promise<EditorInfo[]>;
  openInEditor?(cwd: string, editor: string, at?: EditorAt): Promise<void>;
}

/** A file inside the folder to open instead of the folder, and where (item 148: a Cmd+click on `path:row:col` in a terminal). */
export interface EditorAt {
  /** from the folder, as the shell found it */
  path: string;
  row?: number;
  col?: number;
}

/** The ids the shell knows, in the order "Automatic" takes the first installed. A saved id outside it is Automatic. */
export const EDITOR_IDS = ["vscode", "cursor", "windsurf", "zed", "xcode"] as const;

const KEY = "manut.editor";

function read(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** The saved choice: "auto" or one id of the list. Anything else (a damaged value, an editor since removed from the list) is auto. */
export function readEditorPref(): string {
  const v = read();
  return v !== null && (EDITOR_IDS as readonly string[]).includes(v) ? v : "auto";
}

const listeners = changes();
export function setEditorPref(id: string): void {
  try {
    if (id === "auto") localStorage.removeItem(KEY);
    else if ((EDITOR_IDS as readonly string[]).includes(id)) localStorage.setItem(KEY, id);
  } catch {
    /* no storage */
  }
  listeners.emit();
}

// One project can name an editor of its own (item 280), kept on this computer by the project's folder as `pathKey` spells it, as
// the source-control and worktree choices of a project are. A project with none follows the choice for all projects. Only an id of
// the fixed list is ever kept, so this is no way to name a command.
const PROJECTS_KEY = "manut.editor.projects";
/** At most this many projects keep an editor of their own. */
const MAX_PROJECTS = 100;

/** The projects' own editors as kept, each checked as it is read: an unknown id or a folder that is not absolute is left out. */
export function parseProjectEditors(text: string | null): Record<string, string> {
  let v: unknown;
  try {
    v = text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [project, id] of Object.entries(v as Record<string, unknown>).slice(0, MAX_PROJECTS)) {
    if (!/^([/]|[A-Za-z]:[\\/]|\\\\)/.test(project)) continue;
    if (typeof id === "string" && (EDITOR_IDS as readonly string[]).includes(id)) out[project] = id;
  }
  return out;
}

function projectEditors(): Record<string, string> {
  return parseProjectEditors(readStorage(PROJECTS_KEY));
}

/** The editor project `project` named for itself, or null while it follows the choice for all projects. */
export const projectEditor = (project: string): string | null => projectEditors()[pathKey(project)] ?? null;

/** The projects that named an editor of their own. */
export const projectsWithOwnEditor = (): string[] => Object.keys(projectEditors());

/** Names project `project`'s editor, or puts it back to the choice for all projects with `null`. True when this computer kept it:
 *  false for an id outside the list, more than `MAX_PROJECTS` projects, or storage that refused, so the page can say so. */
export function setProjectEditor(project: string, id: string | null): boolean {
  if (!project || (id !== null && !(EDITOR_IDS as readonly string[]).includes(id))) return false;
  const all = projectEditors();
  const key = pathKey(project);
  if (id === null) delete all[key];
  else all[key] = id;
  writeStorage(PROJECTS_KEY, JSON.stringify(parseProjectEditors(JSON.stringify(all))));
  listeners.emit();
  return projectEditor(project) === id;
}

/** A row of the sessions list, as far as finding a folder's project goes. */
export interface FolderRow {
  cwd: string;
  lane?: { dir?: string };
}

/** The project a folder belongs to: the folder (`cwd`) of the session whose own working folder it is, or that it holds, else the
 *  folder itself. A lane works in a folder of its own, and a project's choice must reach it. The longest working folder that holds
 *  `folder` wins, so a lane inside another project's folder is not taken for it. */
export function projectOfFolder(folder: string, rows: readonly FolderRow[]): string {
  const f = pathKey(folder);
  let best: { cwd: string; len: number } | null = null;
  for (const r of rows) {
    if (!r.cwd) continue;
    for (const dir of [r.lane?.dir || r.cwd, r.cwd]) {
      const d = pathKey(dir);
      const holds = f === d || f.startsWith(d.endsWith("/") || d.endsWith("\\") ? d : d + (d.includes("\\") ? "\\" : "/"));
      if (holds && (!best || d.length > best.len)) best = { cwd: pathKey(r.cwd), len: d.length };
    }
  }
  return best?.cwd ?? f;
}

let folderRows: () => readonly FolderRow[] = () => [];
/** Where the app's sessions are read from, set once by the sessions store so this file needs no import of it. */
export function setFolderRows(read: () => readonly FolderRow[]): void {
  folderRows = read;
}

/** The choice that applies to `folder`: its project's own editor, else the one for all projects (`readEditorPref`). With no folder
 *  it is the one for all projects. */
export function editorPrefFor(folder?: string | null): string {
  if (!folder) return readEditorPref();
  return projectEditor(projectOfFolder(folder, folderRows())) ?? readEditorPref();
}

export function useEditorPref(folder?: string | null): string {
  // read through a string, so a store that compares by value sees no change when another project's choice moves
  return useSyncExternalStore(
    (l) => listeners.subscribe(l),
    () => editorPrefFor(folder),
    () => editorPrefFor(folder),
  );
}

/** The editor to open with: the one named when it is installed, else (Automatic, or the named one is gone) the first installed. */
export function resolveEditor(pref: string, installed: readonly EditorInfo[]): EditorInfo | null {
  return installed.find((e) => e.id === pref) ?? installed[0] ?? null;
}

// what each host said, kept so a menu asks the shell once; a refusal is not kept
const lists = new WeakMap<object, Promise<EditorInfo[]>>();
const waiting = new Set<() => void>();
const known = new WeakMap<object, EditorInfo[]>();

/** The editors installed here, as `host` says. A host that cannot say has none. `again` asks the shell afresh (Settings does
 *  when it opens, so an editor installed since shows up). */
export function editorsOf(host: EditorHost, again = false): Promise<EditorInfo[]> {
  const had = lists.get(host);
  if (had && !again) return had;
  const p = (host.editors ? host.editors() : Promise.resolve([])).then(
    (l) => {
      const clean = Array.isArray(l) ? l.filter((e) => e && typeof e.id === "string" && typeof e.label === "string") : [];
      known.set(host, clean);
      waiting.forEach((f) => f());
      return clean;
    },
    () => {
      lists.delete(host);
      return [] as EditorInfo[];
    },
  );
  lists.set(host, p);
  return p;
}

/** The editors installed here, or null until the host has answered. */
export function useEditors(host: EditorHost): EditorInfo[] | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    waiting.add(f);
    void editorsOf(host);
    return () => void waiting.delete(f);
  }, [host]);
  return known.get(host) ?? null;
}

/** The editor the menus offer now: the saved choice or the first installed, or null while none is installed (no menu item then). */
export function useEditorChoice(host: EditorHost, folder?: string | null): EditorInfo | null {
  const list = useEditors(host);
  const pref = useEditorPref(folder);
  return list ? resolveEditor(pref, list) : null;
}

/** The app's own words for why an open failed. The shell's text is for its log, not for the person. */
export function editorWhy(e: unknown): string {
  const text = typeof e === "string" ? e : e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "";
  if (/not there/i.test(text)) return t("editor.fail.gone");
  if (/not a folder/i.test(text)) return t("editor.fail.folder");
  if (/not installed|not an editor|no editor/i.test(text)) return t("editor.fail.missing");
  return t("editor.fail.other");
}

/** Open `folder` in the editor the saved choice names (else the first installed) through `host`. Rejects with the app's plain
 *  words. With no editor installed it rejects too, though no menu offers it then. */
export async function openFolderInEditor(host: EditorHost, folder: string, pref: string = editorPrefFor(folder)): Promise<void> {
  if (!host.openInEditor) throw new Error(t("editor.fail.missing"));
  const choice = resolveEditor(pref, await editorsOf(host));
  if (!choice) throw new Error(t("editor.fail.missing"));
  try {
    await host.openInEditor(folder, choice.id);
  } catch (e) {
    throw new Error(editorWhy(e), { cause: e });
  }
}

/** The palette's "Open the project in <editor>": what it does for `root`, and where a failure is said. The palette has closed by then and
 *  the Lanes body that held the old inline line is hidden while Terminals shows, so `say` is the app's toasts, which are on screen
 *  whichever tab is (CodeRabbit on #888). A failure is said once, in the app's plain words. */
export function projectEditorPlace(root: string, host: EditorHost, say: (words: string) => void): { open: () => void; folder: string } {
  return {
    open: () => {
      void openFolderInEditor(host, root).catch((e: unknown) => say(e instanceof Error && e.message ? e.message : editorWhy(e)));
    },
    folder: root,
  };
}

/** Open file `at` of `folder` in the editor the saved choice names (else the first installed) through `host`, at its line where
 *  the editor's own documentation says how (the shell knows which; item 148). The editor is always one the shell found, from its
 *  fixed list: a saved choice that is not one of them is Automatic, never an id the page makes up. Rejects with the app's plain
 *  words, as `openFolderInEditor` does. */
export async function openFileInEditor(host: EditorHost, folder: string, at: EditorAt, pref: string = editorPrefFor(folder)): Promise<void> {
  if (!host.openInEditor) throw new Error(t("editor.fail.missing"));
  const choice = resolveEditor(pref, await editorsOf(host));
  if (!choice) throw new Error(t("editor.fail.missing"));
  try {
    await host.openInEditor(folder, choice.id, at);
  } catch (e) {
    throw new Error(editorWhy(e), { cause: e });
  }
}
