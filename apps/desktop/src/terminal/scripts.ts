// Scripts stay beside this Mac's keys in app storage. Running never enters Kit's command or approval paths.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { t } from "../i18n";
import { chordAria, chordCaps, chordText, currentKeys, type Chord, type Keys } from "../app/keys";
import type { KeyShown } from "../app/keyHints";
import { getShellHost } from "./host";
import { addScriptTab, getTermPanel } from "./state";
import { getHost } from "../sessions/host";
import { getStore } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { addedFolders, getFolderPrefs, pathKey } from "../sessions/folders";
import { workDir } from "../code/laneBranch";
import type { TerminalScript } from "./scriptTypes";
export type { TerminalScript } from "./scriptTypes";

export const SCRIPTS_KEY = "manut.terminal.scripts";
const MAX_SCRIPTS = 50;
const absolute = (s: string) => s.length <= 4096 && !/[\x00-\x1f\x7f-\x9f]/.test(s) && (s.startsWith("/") || /^[A-Za-z]:[\\/]/.test(s));

export function readScript(v: unknown): TerminalScript | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<TerminalScript>;
  if (typeof s.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(s.id) || typeof s.name !== "string" || !s.name.trim() || s.name.length > 80 || /[\x00-\x1f\x7f-\x9f]/.test(s.name)) return null;
  if (s.mode !== "sequence" && s.mode !== "split") return null;
  if (!Array.isArray(s.commands) || !s.commands.length || s.commands.length > (s.mode === "split" ? 4 : 20) || s.commands.some((c) => typeof c !== "string" || !c.trim() || [...c].length > 2000 || /[\x00-\x08\x0a-\x1f\x7f-\x9f]/.test(c))) return null;
  const f = s.folder;
  if (!f || (f.kind !== "focused" && (f.kind !== "folder" || typeof f.path !== "string" || !absolute(f.path)))) return null;
  return { id: s.id, name: s.name.trim(), mode: s.mode, commands: [...s.commands], folder: f.kind === "focused" ? { kind: "focused" } : { kind: "folder", path: f.path } };
}

export function parseScripts(raw: string | null): TerminalScript[] {
  try {
    if (!raw || raw.length > 2_100_000) return [];
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const out: TerminalScript[] = [];
    for (const entry of list.slice(0, MAX_SCRIPTS)) {
      const s = readScript(entry);
      if (s && !out.some((old) => old.id === s.id)) out.push(s);
    }
    return out;
  } catch { return []; }
}

const changed = changes();
let saved: TerminalScript[] | null = null;
let failure = "";
let recordedFolders: string[] = [];
export function getScripts(): TerminalScript[] {
  if (saved) return saved;
  try { saved = parseScripts(localStorage.getItem(SCRIPTS_KEY)); } catch { saved = []; }
  return saved;
}
export const useScripts = () => useSyncExternalStore(changed.subscribe, getScripts, getScripts);
export const useScriptError = () => useSyncExternalStore(changed.subscribe, () => failure, () => failure);
export function forgetScripts(): void { saved = null; failure = ""; recordedFolders = []; changed.emit(); }

function keep(next: TerminalScript[]): void {
  // A failed write must not pretend to have saved a command that will disappear at restart.
  try { localStorage.setItem(SCRIPTS_KEY, JSON.stringify(next)); } catch { throw new Error(t("scripts.storage")); }
  saved = next;
  changed.emit();
}

/** Only known folders are offered, including a saved script's folder after its terminal closes. OSC 7 stays a title. */
export function scriptFolders(): string[] {
  const list = getSessions().getState().list;
  return [...new Set([...recordedFolders, ...getScripts().flatMap((s) => s.folder.kind === "folder" ? [s.folder.path] : []), ...addedFolders(getFolderPrefs()), ...list.flatMap((r) => [r.cwd, workDir(r)]), focusedScriptFolder() ?? ""].filter((p) => absolute(p)).map(pathKey))];
}
/** Reuse the shell's lane records so a kept lane and its project are selectable after their sessions close. */
export async function loadScriptFolders(): Promise<string[]> {
  const host = getHost();
  const projects = host.laneProjects ? await host.laneProjects().catch(() => { throw new Error(t("scripts.foldersFailed")); }) : [];
  const roots = [...new Set([...projects, ...addedFolders(getFolderPrefs()), ...getSessions().getState().list.map((r) => r.cwd)].filter(Boolean))];
  const lanes = host.laneList ? await Promise.allSettled(roots.map((root) => host.laneList!(root))) : [];
  recordedFolders = [...projects, ...lanes.flatMap((r) => r.status === "fulfilled" ? r.value.filter((l) => l.exists).map((l) => l.dir) : [])];
  return scriptFolders();
}
function focusedScriptFolder(): string | null {
  const p = getTermPanel();
  const tab = p.tabs.find((t) => t.key === p.active);
  const pane = tab?.panes.find((x) => x.id === tab.focus);
  return pane?.cwd ?? pane?.want ?? null;
}
function scriptFolder(s: TerminalScript, focused = focusedScriptFolder()): string {
  const folder = s.folder.kind === "focused" ? focused : s.folder.path;
  if (!folder || !absolute(folder) || (s.folder.kind === "folder" && !scriptFolders().includes(pathKey(folder)))) throw new Error(t("scripts.folderGone"));
  return folder;
}

export async function saveScript(value: TerminalScript): Promise<void> {
  const s = readScript(value);
  if (!s) throw new Error(t("scripts.invalid"));
  try { await getShellHost().checkScript(s.commands, s.mode); } catch (e) { throw new Error(scriptError(e), { cause: e }); }
  await loadScriptFolders();
  scriptFolder(s);
  const list = getScripts();
  if (!list.some((x) => x.id === s.id) && list.length >= MAX_SCRIPTS) throw new Error(t("scripts.limit"));
  keep(list.some((x) => x.id === s.id) ? list.map((x) => x.id === s.id ? s : x) : [...list, s]);
}
export function removeScript(id: string): void { keep(getScripts().filter((s) => s.id !== id)); }

export function scriptError(e: unknown): string {
  const code = e instanceof Error ? e.message : String(e);
  if (code.startsWith("terminal_script_agent:")) return t("scripts.refused", { agent: code.slice("terminal_script_agent:".length) });
  if (code === "terminal_script_invalid") return t("scripts.invalid");
  if (code === "terminal_script_folder") return t("scripts.folderGone");
  return t("scripts.failed");
}

const running = new Set<string>();
/** The bar, palette and keys call this one run. The shell repeats the whole-list check at each actual session start. */
export async function runScript(id: string): Promise<void> {
  if (running.has(id)) return;
  const s = getScripts().find((x) => x.id === id);
  if (!s) return;
  const focused = focusedScriptFolder();
  running.add(id);
  failure = "";
  changed.emit();
  try {
    await getShellHost().checkScript(s.commands, s.mode);
    const folder = scriptFolder(s, focused);
    const store = getStore();
    if (store.getState().ui.panelMax) store.actions.setPanelMax(false);
    addScriptTab(folder, s.commands, s.mode);
  } catch (e) {
    failure = e instanceof Error && e.message === t("scripts.folderGone") ? e.message : scriptError(e);
    // A palette or key failure must be visible even while the panel was hidden.
    const store = getStore();
    if (store.getState().ui.panelMax) store.actions.setPanelMax(false);
    const { showTerminal } = await import("./state");
    showTerminal();
  } finally { running.delete(id); changed.emit(); }
}

/** The key that runs saved script `index` (0 for the first), as the person has set the scripts' keys (Settings › Shortcuts, item 99): the
 *  first key they gave them, with this script's digit, which is Control and the digit until they change it. None past the ninth
 *  script, and none when they gave the scripts no key. */
export function scriptKey(index: number, mac: boolean, keys: Keys = currentKeys(mac)): KeyShown | null {
  const main = keys.script[0];
  if (index < 0 || index > 8 || !main) return null;
  const c: Chord = { ...main, code: `Digit${index + 1}` };
  return { caps: chordCaps(c, mac), text: chordText(c, mac), aria: chordAria(c) };
}
