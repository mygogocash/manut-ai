// Scripts stay beside this Mac's keys in app storage. Running never enters Kit's command or approval paths.
import { useSyncExternalStore } from "react";
import { changes } from "../lib/changes";
import { t } from "../i18n";
import { chordAria, chordCaps, chordText, currentKeys, type Chord, type Keys } from "../app/keys";
import type { KeyShown } from "../app/keyHints";
import { getShellHost } from "./host";
import { addScriptTab, getTermPanel, showTerminal } from "./state";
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

/** Result of validating or launching an explicitly chosen saved script for a specific lane (UX E03, #1117). */
export interface TrustedScriptCheck {
  ok: boolean;
  script?: TerminalScript;
  folder?: string;
  reason?: "missing" | "folder_mismatch" | "folder_gone" | "blocked";
  message?: string;
}

/** Saved scripts explicitly eligible for this lane: scripts bound to this lane folder or its project root,
 *  plus focused scripts when the lane has an absolute working folder. Scripts bound to any other repository
 *  are excluded even when their name and command text are identical. */
export function scriptsForLane(
  scripts: readonly TerminalScript[],
  laneDir: string | null,
  projectRoot: string | null,
): TerminalScript[] {
  const laneKey = laneDir && absolute(laneDir) ? pathKey(laneDir) : null;
  const rootKey = projectRoot && absolute(projectRoot) ? pathKey(projectRoot) : null;
  return scripts.filter((s) => {
    if (s.folder.kind === "focused") return laneKey !== null || rootKey !== null;
    const fKey = pathKey(s.folder.path);
    return (laneKey !== null && fKey === laneKey) || (rootKey !== null && fKey === rootKey);
  });
}

/** Validate an explicitly chosen saved script ID against this lane's folder and the shell's script policy.
 *  Never accepts raw command strings or transcript text. */
export async function validateTrustedLaneScript(
  scriptId: string,
  laneDir: string | null,
  projectRoot: string | null,
  opts?: {
    scripts?: readonly TerminalScript[];
    checkScript?: (commands: string[], mode: TerminalScript["mode"]) => Promise<void>;
    knownFolders?: readonly string[];
  },
): Promise<TrustedScriptCheck> {
  const list = opts?.scripts ?? getScripts();
  const raw = list.find((x) => x.id === scriptId);
  const s = raw ? readScript(raw) : null;
  if (!s) return { ok: false, reason: "missing", message: t("scripts.invalid") };

  const laneKey = laneDir && absolute(laneDir) ? pathKey(laneDir) : null;
  const rootKey = projectRoot && absolute(projectRoot) ? pathKey(projectRoot) : null;
  let targetFolder: string | null = null;

  if (s.folder.kind === "folder") {
    const fKey = pathKey(s.folder.path);
    const matchesLane = laneKey !== null && fKey === laneKey;
    const matchesRoot = rootKey !== null && fKey === rootKey;
    if (!matchesLane && !matchesRoot) {
      return { ok: false, script: s, reason: "folder_mismatch", message: t("testRepair.folderMismatch") };
    }
    const known = opts?.knownFolders ? opts.knownFolders.map(pathKey) : scriptFolders();
    if (known.length > 0 && !known.includes(fKey)) {
      return { ok: false, script: s, reason: "folder_gone", message: t("testRepair.folderGone") };
    }
    // Always execute inside the lane's own folder when available so reruns test the lane's edits, never another repo.
    targetFolder = laneDir && absolute(laneDir) ? laneDir : s.folder.path;
  } else {
    targetFolder = (laneDir && absolute(laneDir) ? laneDir : null) ?? (projectRoot && absolute(projectRoot) ? projectRoot : null);
    if (!targetFolder) {
      return { ok: false, script: s, reason: "folder_gone", message: t("testRepair.folderGone") };
    }
  }

  const check = opts?.checkScript ?? ((cmds, mode) => getShellHost().checkScript(cmds, mode));
  try {
    await check(s.commands, s.mode);
  } catch (e) {
    return { ok: false, script: s, reason: "blocked", message: scriptError(e) };
  }

  return { ok: true, script: s, folder: targetFolder };
}

/** Validate and dispatch a trusted saved script in this lane's terminal.
 *  Sending a command to a terminal never marks a test run as passed. */
export async function runTrustedLaneScript(
  scriptId: string,
  laneDir: string | null,
  projectRoot: string | null,
): Promise<TrustedScriptCheck> {
  if (running.has(scriptId)) {
    const s = getScripts().find((x) => x.id === scriptId);
    return { ok: false, script: s, reason: "blocked", message: t("testRepair.rerunning") };
  }
  running.add(scriptId);
  changed.emit();
  try {
    const check = await validateTrustedLaneScript(scriptId, laneDir, projectRoot);
    if (!check.ok || !check.script || !check.folder) return check;
    const store = getStore();
    if (store.getState().ui.panelMax) store.actions.setPanelMax(false);
    addScriptTab(check.folder, check.script.commands, check.script.mode);
    return check;
  } finally {
    running.delete(scriptId);
    changed.emit();
  }
}
