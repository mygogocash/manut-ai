// The lane's own commands have their own exact-list card. Kit's dial never answers it. The shell rereads and checks the
// hash at Allow and at Start; this store only coordinates the person's answer and keeps the terminal result visible.
import { useSyncExternalStore } from "react";
import { inTauri } from "../lib/tauri";
import { maskSecrets } from "../lib/secrets";
import { changes } from "../lib/changes";

export type ScriptKind = "setup" | "teardown" | "run";
export interface ScriptList { commands: string[]; hash: string; allowed: boolean; refused: string | null }
export interface LaneScripts { worktree?: string | null; source: string | null; unreadable: boolean; setup: ScriptList | null; teardown: ScriptList | null; run: ScriptList | null }
export interface ScriptResult { code: number | null; timed_out: boolean }
export interface ScriptHost {
  read(worktree: string): Promise<LaneScripts>;
  allow(worktree: string, kind: ScriptKind, hash: string): Promise<void>;
  execute(worktree: string, kind: ScriptKind, hash: string, onData: (text: string) => void): Promise<ScriptResult>;
  skip(worktree: string, hash: string): Promise<void>;
}
const NONE: LaneScripts = { source: null, unreadable: false, setup: null, teardown: null, run: null };
const word = (e: unknown) => maskSecrets(e instanceof Error ? e.message : String(e));

export class TauriScriptHost implements ScriptHost {
  protected core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke" | "Channel">> { return import("@tauri-apps/api/core"); }
  async read(worktree: string) { const { invoke } = await this.core(); return invoke<LaneScripts>("lane_scripts_read", { worktree }); }
  async allow(worktree: string, kind: ScriptKind, hash: string) { const { invoke } = await this.core(); await invoke("lane_scripts_allow", { worktree, kind, hash }); }
  async skip(worktree: string, hash: string) { const { invoke } = await this.core(); await invoke("lane_scripts_skip", { worktree, hash }); }
  async execute(worktree: string, kind: ScriptKind, hash: string, onData: (text: string) => void) {
    const { invoke, Channel } = await this.core();
    const onEvent = new Channel<string>();
    onEvent.onmessage = onData;
    return invoke<ScriptResult>("lane_scripts_execute", { worktree, kind, hash, onEvent });
  }
}

/** Browser specs supply data only. The mock records every execution and checks its own allowance before recording a start. */
export interface ScriptMockGlobals {
  __manutLanes?: { worktree: string; dir: string; project: string }[];
  __manutMockLaneScripts?: Record<string, Partial<LaneScripts>>;
  __manutScriptCalls?: { op: string; worktree: string; kind?: ScriptKind; hash?: string }[];
}
export class MockScriptHost implements ScriptHost {
  private allowed = new Map<string, string>();
  constructor(private g: ScriptMockGlobals = globalThis as ScriptMockGlobals) {}
  private project(worktree: string) { return this.g.__manutLanes?.find((l) => l.worktree === worktree)?.project ?? worktree; }
  private key(worktree: string, kind: ScriptKind) { return JSON.stringify([this.project(worktree), kind]); }
  async read(worktree: string): Promise<LaneScripts> {
    worktree = this.g.__manutLanes?.find((l) => l.dir === worktree)?.worktree ?? worktree;
    const view = { ...NONE, ...(this.g.__manutMockLaneScripts?.[worktree] ?? this.g.__manutMockLaneScripts?.[this.project(worktree)] ?? {}) };
    for (const kind of ["setup", "teardown", "run"] as const) if (view[kind]) view[kind] = { ...view[kind]!, allowed: this.allowed.get(this.key(worktree, kind)) === view[kind]!.hash };
    return { ...view, worktree };
  }
  private async checked(worktree: string, kind: ScriptKind, hash: string) {
    const view = await this.read(worktree), list = view[kind];
    if (view.unreadable || !list || list.hash !== hash) throw new Error("changed");
    if (list.refused) throw new Error(`agent:${list.refused}`);
    return list;
  }
  async allow(worktree: string, kind: ScriptKind, hash: string) {
    await this.checked(worktree, kind, hash);
    this.allowed.set(this.key(worktree, kind), hash);
    (this.g.__manutScriptCalls ??= []).push({ op: "allow", worktree, kind, hash });
  }
  async execute(worktree: string, kind: ScriptKind, hash: string, onData: (text: string) => void): Promise<ScriptResult> {
    if (!(await this.checked(worktree, kind, hash)).allowed) throw new Error("not_allowed");
    (this.g.__manutScriptCalls ??= []).push({ op: "start", worktree, kind, hash });
    onData("Finished.\n");
    return { code: 0, timed_out: false };
  }
  async skip(worktree: string, hash: string) { (this.g.__manutScriptCalls ??= []).push({ op: "skip", worktree, hash }); }
}

let host: ScriptHost | null = null;
export const getScriptHost = () => host ??= inTauri() ? new TauriScriptHost() : new MockScriptHost();
export const setScriptHost = (h: ScriptHost | null) => { host = h; };

export interface ScriptCard {
  id: number; worktree: string; kind: ScriptKind; source: string | null; list: ScriptList | null;
  phase: "waiting" | "running" | "done" | "unreadable" | "failed";
  output: string; result?: ScriptResult; error?: string;
}
let cards: ScriptCard[] = [];
let nextId = 0;
const listeners = changes();
const pending = new Map<number, (yes: boolean) => void>();
const active = new Map<string, Promise<string | null>>();
const unreadSaid = new Set<string>();
const withdrawnSetup = new Set<string>();
const update = (id: number, patch: Partial<ScriptCard>) => {
  cards = cards.map((c) => c.id === id ? { ...c, ...patch } : c);
  listeners.emit();
};
export const scriptCards = () => cards;
/** Told at every change of the cards, so a test sees a card that was drawn and gone again within one answer. */
export const subscribeScriptCards = listeners.subscribe;
export const useScriptCards = () => useSyncExternalStore(subscribeScriptCards, scriptCards, scriptCards);
const drop = (id: number) => { cards = cards.filter((c) => c.id !== id); listeners.emit(); };
export function dismissScriptCard(id: number) {
  if (pending.has(id) || cards.find((c) => c.id === id)?.phase === "running") return;
  drop(id);
}

/** Settle once. A double click and an answer after the card was withdrawn do nothing. */
export function answerScriptCard(id: number, yes: boolean) {
  if (yes && cards.find((c) => c.id === id)?.list?.refused) return;
  const answer = pending.get(id);
  if (!answer) return;
  pending.delete(id);
  answer(yes);
}

export function withdrawLaneSetup(worktree: string) {
  withdrawnSetup.add(worktree);
  for (const c of cards) if (c.worktree === worktree && c.kind === "setup" && c.phase === "waiting") answerScriptCard(c.id, false);
}

function showUnread(worktree: string, view: LaneScripts) {
  if (unreadSaid.has(worktree)) return;
  unreadSaid.add(worktree);
  cards = [...cards, { id: ++nextId, worktree, kind: "setup", source: view.source, list: null, phase: "unreadable", output: "" }];
  listeners.emit();
}

export function observeLaneScripts(worktree: string, view: LaneScripts) {
  if (view.unreadable) showUnread(worktree, view);
}

async function request(worktree: string, kind: ScriptKind, expected?: string): Promise<string | null> {
  const h = getScriptHost();
  const view = await h.read(worktree);
  if (kind === "setup" && withdrawnSetup.has(worktree)) return null;
  if (view.unreadable) { showUnread(worktree, view); return null; }
  const list = view[kind];
  if (!list || (expected !== undefined && expected !== list.hash)) return null;
  // Run's commands were shown whole in the preview before Start, so a list already allowed starts with no card of its own.
  if (kind === "run" && list.allowed && !list.refused) return list.hash;
  const id = ++nextId;
  cards = [...cards, { id, worktree, kind, source: view.source, list, phase: "waiting", output: "" }];
  // Register before drawing: a card that can be pressed already has its one answer waiting.
  const choice = list.allowed && !list.refused ? Promise.resolve(true) : new Promise<boolean>((resolve) => pending.set(id, resolve));
  listeners.emit();
  const yes = await choice;
  if (!yes) {
    try { if (kind === "teardown") await h.skip(worktree, list.hash); }
    catch (e) { update(id, { phase: "failed", error: word(e) }); return null; }
    // Not now and Skip leave nothing to report: no command ran, so the card goes and the lane carries on as before.
    drop(id);
    return null;
  }
  if (list.refused) return null;
  try {
    if (!list.allowed) await h.allow(worktree, kind, list.hash);
    if (kind === "setup" && withdrawnSetup.has(worktree)) { drop(id); return null; }
    if (kind === "run") { drop(id); return list.hash; }
    update(id, { phase: "running" });
    let output = "";
    const result = await h.execute(worktree, kind, list.hash, (text) => {
      output = (output + text).slice(-65_536);
      update(id, { output: maskSecrets(output) });
    });
    update(id, { phase: "done", result });
    return list.hash;
  } catch (e) {
    update(id, { phase: "failed", error: word(e) });
    return null;
  }
}

/** Setup waits for the card, then the lane starts as before even if setup failed or the person chose Not now. */
export function requestLaneScripts(worktree: string, kind: ScriptKind, expected?: string): Promise<string | null> {
  const key = `${worktree}:${kind}`;
  const was = active.get(key);
  if (was) return was;
  // A setup request is a new lane's. A closed lane that had this folder name, and an unreadable file said for it, must not
  // silence the new one: the marks belong to the lane, not to the path.
  if (kind === "setup") { withdrawnSetup.delete(worktree); unreadSaid.delete(worktree); }
  const run = request(worktree, kind, expected).catch((e) => {
    const id = ++nextId;
    cards = [...cards, { id, worktree, kind, source: null, list: null, phase: "failed", output: "", error: word(e) }];
    listeners.emit();
    return null;
  }).finally(() => active.delete(key));
  active.set(key, run);
  return run;
}

/** The shell asks only once removal has passed its existing loss checks. Retry only after a teardown answer. */
export async function withLaneTeardown<T>(worktree: string, remove: () => Promise<T>): Promise<T> {
  // An unreadable source cannot execute anything, but even a lane kept across a restart says why once before it goes.
  const view = await getScriptHost().read(worktree).catch(() => null);
  if (view?.unreadable) showUnread(worktree, view);
  try { return await remove(); }
  catch (e) {
    if ((e instanceof Error ? e.message : String(e)) !== "lane_scripts_needed") throw e;
    await requestLaneScripts(worktree, "teardown");
    return remove();
  }
}

export function resetScriptCards() {
  for (const answer of pending.values()) answer(false);
  pending.clear(); active.clear(); unreadSaid.clear(); withdrawnSetup.clear(); cards = []; listeners.emit();
}
