// Drafts kept for later (item 95): the short list at the top of Home, the New page. A draft gets there two ways: words left
// unsent in Home's box when the person moves on, and Cmd+S in any chat box, which takes the draft out of the box. From the
// list a draft is taken into a chat or a project's box, words and files, where the person sends it or not. Nothing here
// ever sends anything.
//
// A chat's own unsent text stays that chat's (drafts.ts), as before. This list holds at most five for each workspace, and Home
// shows the open workspace's alone (item 361: a draft stays with its workspace); a sixth lets the oldest of its workspace go, with an
// Undo while its line shows. Each draft's pictures and files are saved where pasted files already go
// (src-tauri/src/session_files.rs, `~/.manut/session-files/<folder>/`), in a folder of the draft's own, and that folder
// is removed with the draft: when it is deleted, let go, or taken into a box (the box then holds the files itself).
// A draft's folder is named as a session's is (`s` and nine digits, starting with 9), so the shell's own checks hold;
// SESSIONS counts its sessions from 1, and keeps these folders when it clears the folders of sessions that are gone.
//
// T3 Code (pingdotgg/t3code, commit e75534b3e5658002b9a47c7881fa1efef9797fbd, MIT) keeps a stash of prompts with their
// pictures (`promptStashStore.ts`); its idea is reimplemented here against the app's own files and boxes.
import { useSyncExternalStore } from "react";
import { MAX_FILES } from "../chat/parts/attachFiles";
import type { OutFile } from "../state/store";
import { blobType, bytesOf } from "../sessions/attach";
import { getHost } from "../sessions/host";
import { cutDraft } from "./draftCut";
import { draftGen, isShopId, isUnfiled, onAdopt, onShopMoved, shopOf, slotOf } from "./draftScope";
import { getDraft, setDraft } from "./drafts";
import { changes } from "../lib/changes";

export const STASH_KEY = "manut.drafts.new";
/** Each workspace's list holds this many; a sixth lets the oldest of that workspace go, with an Undo. */
export const STASH_MAX = 5;
/** How long the Undo for a draft let go stays offered before its files go. */
export const UNDO_MS = 10_000;
// A draft's words are cut as a chat's draft is (draftCut.ts `cutDraft`): at 20,000 code points, which is where the box stops taking
// words, and not at 20,000 UTF-16 units. An emoji is two units, so 12,000 of them, which the box takes whole, would lose their last
// 2,000 here, and Set aside empties the box as it keeps them. Set aside does not offer words past the cut (Composer `putAside`).

/** One file of a draft: its saved copy's path, and what the box needs to show it again. */
interface DraftFile {
  name: string;
  size: number;
  kind: OutFile["kind"];
  path: string;
  /** When the file was last changed (ms), as the box knew it; none in a draft kept before item 324 kept it. */
  modified?: number;
}

export interface Stashed {
  id: string;
  text: string;
  files: DraftFile[];
  /** When it was kept (ms). */
  at: number;
  /** The folder its files are saved in (none without files). */
  folder: string | null;
  /** Where it was written: `home`, or the chat key of the box it left. */
  from: string;
  /** The workspace it was kept in, whose Home lists it: "" when none was known, or when it was kept before drafts knew their workspace,
   *  until the first workspace shown takes it (draftScope.ts). */
  shop: string;
}

/** Where a draft's files are kept and read back (the shell's session files; tests hand in a stand-in). */
export interface DraftFiles {
  saveFile(folder: string, name: string, data: Uint8Array): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  removeFiles(folder: string): Promise<void>;
}

let files: () => DraftFiles = () => getHost();
/** Tests: where draft files go. */
export function setDraftFiles(f: (() => DraftFiles) | null): void {
  files = f ?? (() => getHost());
}

// ---- the saved list -----------------------------------------------------------------------------------------------

const isFile = (f: unknown): f is DraftFile => {
  const x = f as Partial<DraftFile> | null;
  return !!x && typeof x.name === "string" && typeof x.size === "number" && typeof x.path === "string" && ["image", "video", "file"].includes(x.kind as string);
};

/** The saved list, newest first; anything that cannot be read is left out. */
export function parseStash(raw: string | null): Stashed[] {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: Stashed[] = [];
  for (const x of v) {
    const e = x as Partial<Stashed> | null;
    if (!e || typeof e.id !== "string" || typeof e.text !== "string" || typeof e.at !== "number" || !Array.isArray(e.files)) continue;
    const kept = e.files.filter(isFile);
    if (!e.text.trim() && !kept.length) continue;
    if (out.some((o) => o.id === e.id)) continue;
    out.push({
      id: e.id,
      text: cutDraft(e.text),
      files: kept,
      at: e.at,
      folder: typeof e.folder === "string" ? e.folder : null,
      from: typeof e.from === "string" ? e.from : "home",
      shop: typeof e.shop === "string" && isShopId(e.shop) ? e.shop : "",
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** `entry` put first; past `max` the oldest goes and is returned, so it can be brought back. */
export function keepNewest(list: readonly Stashed[], entry: Stashed, max = STASH_MAX): { list: Stashed[]; dropped: Stashed | null } {
  const next = [entry, ...list.filter((e) => e.id !== entry.id)];
  if (next.length <= max) return { list: next, dropped: null };
  return { list: next.slice(0, max), dropped: next[next.length - 1] };
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/** Every workspace's list, newest first. A page shows the open workspace's alone (`view`). */
let list: Stashed[] = parseStash(storage()?.getItem(STASH_KEY) ?? null);
/** The draft each workspace let go to make room, by workspace, while its Undo is offered: one at a time for each, and the timer that ends
 *  its Undo is the workspace's own, so a draft set aside in another workspace neither brings it back nor ends it. */
const dropped = new Map<string, Stashed>();
const dropTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** What a page shows: the open workspace's list, and the draft that workspace let go. */
const view = (): { list: readonly Stashed[]; dropped: Stashed | null } => {
  const at = shopOf();
  return { list: list.filter((e) => e.shop === at), dropped: dropped.get(at) ?? null };
};
let snap = view();
const listeners = changes();

/** Keeps `next` as every workspace's list, and tells the pages. A change to `dropped` is made before it, so the pages read it too. */
function set(next: Stashed[]): void {
  list = next;
  snap = view();
  try {
    storage()?.setItem(STASH_KEY, JSON.stringify(list));
  } catch {
    /* no storage, or full: the list holds for this run */
  }
  listeners.emitSnapshot();
}

/** Ends the Undo timer of workspace `shop`, if one runs. */
function stopTimer(shop: string): void {
  const timer = dropTimers.get(shop);
  if (timer) clearTimeout(timer);
  dropTimers.delete(shop);
}

/** The open workspace's list. */
export const stashed = (): readonly Stashed[] => snap.list;

// The first workspace shown takes the Drafts kept before they knew their workspace, or while none was known (draftScope.ts), so nothing
// kept is lost and none is listed in two workspaces. The draft let go under none, and its running Undo, go with them. Whenever a workspace
// is shown, the pages that list Drafts read the list again.
onAdopt((shop) => {
  const take = (e: Stashed): Stashed => (e.shop === "" ? { ...e, shop } : e);
  const letDown = dropped.get("");
  if (letDown) {
    dropped.delete("");
    dropped.set(shop, take(letDown));
    const timer = dropTimers.get("");
    dropTimers.delete("");
    if (timer) dropTimers.set(shop, timer);
  }
  if (letDown || list.some((e) => e.shop === "")) set(list.map(take));
});
onShopMoved(() => {
  snap = view();
  listeners.emitSnapshot();
});

/** The open workspace's list and the draft whose Undo is offered, for a page. */
export function useStash(): { list: readonly Stashed[]; dropped: Stashed | null } {
  return useSyncExternalStore(
    (l) => {
      return listeners.subscribe(l);
    },
    () => snap,
    () => snap,
  );
}

/** Every folder a kept draft's files are in (the one whose Undo is offered, and the ones of drafts taken out of the list that no box has let
 *  go of yet: waiting for a box that is not open yet, or read by the box that took them): SESSIONS keeps them when it clears the folders of
 *  sessions that are gone, and builds that list once, at startup, whenever the host is ready (item 361, CodeRabbit on #1096). */
export function draftFolders(): string[] {
  const folders = [...list, ...dropped.values(), ...handed.values(), ...inBoxes].flatMap((e) => (e.folder ? [e.folder] : []));
  return [...new Set(folders)];
}

let seq = 0;
const newId = () => `d${Date.now().toString(36)}${(seq += 1)}`;
/** A folder name as a session's (`s` and nine digits), from 900000000 up so it is never one SESSIONS counts to. */
function newFolder(): string {
  const taken = new Set(draftFolders());
  for (;;) {
    const f = `s9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    if (!taken.has(f)) return f;
  }
}

const removeFolder = (folder: string | null) => {
  if (folder) void files().removeFiles(folder).catch(() => undefined);
};

/** The draft let go is gone for good: its files go now. The open workspace's, unless `shop` names another (the timer that ends an Undo names the
 *  workspace it was started for, which may not be the open one when it runs). */
export function letGo(shop?: string): void {
  const at = shopOf(shop);
  stopTimer(at);
  const gone = dropped.get(at);
  if (!gone) return;
  dropped.delete(at);
  set(list);
  removeFolder(gone.folder);
}

/** Bring back the draft the open workspace let go to make room. It joins the list even past five: the person chose to keep it. */
export function undoLetGo(): void {
  const at = shopOf();
  const back = dropped.get(at);
  if (!back) return;
  stopTimer(at);
  dropped.delete(at);
  set([...list, back].sort((a, b) => b.at - a.at));
}

/**
 * Keep a draft: its words and its files, each file's bytes saved first in the draft's own folder. Resolves to the kept
 * draft, or null when there was nothing to keep. Throws, keeping nothing, when a file cannot be saved, so the box that
 * asked can keep its draft.
 */
export async function stashDraft(d: { text: string; files?: readonly OutFile[]; from: string; shop?: string }, now = Date.now()): Promise<Stashed | null> {
  // before the first await: a draft is kept for the workspace it was set aside in, even when another is shown by the time its files are saved
  const shop = shopOf(d.shop);
  // and for the session it was set aside in: one that a deliberate sign-out ended while the files were saved keeps nothing (item 377)
  const gen = draftGen();
  const text = cutDraft(d.text);
  const outs = d.files ?? [];
  if (!text.trim() && !outs.length) return null;
  const folder = outs.length ? newFolder() : null;
  const kept: DraftFile[] = [];
  try {
    for (const f of outs) {
      // a sign-out while the last file was saved: no other file is read
      if (draftGen() !== gen) break;
      const bytes = bytesOf(await (f.readOriginal ?? f.read)());
      // and one while this file was read: its bytes are not saved, so nothing of the ended session is written after its cleanup ran
      if (draftGen() !== gen) break;
      const path = await files().saveFile(folder!, f.name, bytes);
      kept.push({ name: f.name, size: f.size, kind: f.kind, path, ...(typeof f.modified === "number" ? { modified: f.modified } : {}) });
    }
  } catch (e) {
    removeFolder(folder);
    throw e;
  }
  // The sign-out's cleanup ran while the files were read or saved: the copies of those saved go, after the last save has ended, and nothing
  // joins the list. A save either ends in `kept` or throws above, so with none kept no folder was made, and none is asked to be removed.
  if (draftGen() !== gen) {
    if (kept.length) removeFolder(folder);
    return null;
  }
  // None known when it began means the workspace that has taken what was filed under none since, if one has: that happens once, so an entry
  // filed under none now would be listed by no workspace (draftScope.ts `shopOf`).
  const at = shopOf(shop);
  const entry: Stashed = { id: newId(), text, files: kept, at: now, folder, from: d.from, shop: at };
  // a draft this workspace already let go and did not bring back goes for good before another takes its place
  if (dropped.has(at)) letGo(at);
  // the five are the workspace's own: another workspace's drafts are neither counted nor let go
  const r = keepNewest(
    list.filter((e) => e.shop === at),
    entry,
  );
  if (r.dropped) dropped.set(at, r.dropped);
  set([...r.list, ...list.filter((e) => e.shop !== at)].sort((a, b) => b.at - a.at));
  // the timer names the workspace it was started for: it may run when another is shown
  if (r.dropped) dropTimers.set(at, setTimeout(() => letGo(at), UNDO_MS));
  return entry;
}

/** Delete a draft from the list, and its files. Only a draft of the open workspace: the rows on a page are its own, and a row left from
 *  before a switch must not delete another workspace's. */
export function dropDraft(id: string): void {
  const e = list.find((x) => x.id === id && x.shop === shopOf());
  if (!e) return;
  set(list.filter((x) => x.id !== id));
  removeFolder(e.folder);
}

// ---- taking a draft into a box ------------------------------------------------------------------------------------

/** Drafts on their way into a chat's box, by workspace and chat key (draftScope.ts `slotOf`): the box takes its files when it shows
 *  (Composer.tsx). A member's key is the same in every workspace, and files are not another workspace's to take. */
const handed = new Map<string, Stashed>();
/** The drafts taken out of the list whose saved copies are still on disk: a box that took one from `handed` holds its files nowhere else until
 *  it has read them, and the startup sweep of old folders builds its keep list from the list, the draft let go and `handed` alone, so it
 *  would remove these. A draft stays here until `releaseFiles` lets its copies go, whichever way it went from `handed` meanwhile (taken by a
 *  box, or handed back, `handBack`). Only drafts with files are kept: the rest have no folder to name. */
const inBoxes = new Set<Stashed>();
/** The id of the draft handed to each chat last, by slot, kept after a box took it: a box that was still reading an older draft's files when
 *  it was left can tell that a newer one has been handed to the chat since (`isNewestHandoff`), as nothing waits in `handed` once a box has
 *  taken the newer one. At most `MAX_HANDOFFS` chats: past that the record of the chat handed to longest ago goes, and a draft with no record
 *  counts as the newest, which is as it was before records were kept. */
const newest = new Map<string, string>();
/** How many chats `newest` remembers the last hand-off of. */
export const MAX_HANDOFFS = 100;

/** Take a draft out of the list. Its files stay on disk until the box that receives it has read them. Only a draft of the open workspace:
 *  a row left from before a switch must not carry another workspace's words into this one's box. */
export function takeDraft(id: string): Stashed | null {
  const e = list.find((x) => x.id === id && x.shop === shopOf()) ?? null;
  if (e) {
    set(list.filter((x) => x.id !== id));
    if (e.folder) inBoxes.add(e);
  }
  return e;
}

/** Hand a taken draft's files to chat `key`'s box (the open workspace's); the box reads them with `filesOf` when it shows. A draft already
 *  waiting there is older: a box takes one draft at a time, so it is not kept, and its saved copies, which nothing can reach now, go. */
function handFiles(key: string, e: Stashed): void {
  if (!e.files.length) return;
  const slot = slotOf(key);
  const older = handed.get(slot);
  handed.set(slot, e);
  newest.delete(slot);
  newest.set(slot, e.id);
  for (const [oldest] of newest) {
    if (newest.size <= MAX_HANDOFFS) break;
    newest.delete(oldest);
  }
  if (older && older !== e) releaseFiles(older);
}

/** Whether no draft has been handed to chat `key`'s box (of `shop`, as the box was opened) since `e` was: the one that was handed last is
 *  the one a box keeps, and an older one's files, read late by a box that was left meanwhile, are let go and not delivered too (item 361). */
export function isNewestHandoff(key: string, e: Stashed, shop?: string): boolean {
  const last = newest.get(slotOf(key, shop));
  return last === undefined || last === e.id;
}

/** The draft handed to chat `key` (of `shop`, as the box was opened: the open workspace's when none is named), once. */
export function takeHanded(key: string, shop?: string): Stashed | null {
  const slot = slotOf(key, shop);
  const e = handed.get(slot) ?? null;
  handed.delete(slot);
  return e;
}

/** Files handed to chat `key`'s box as they are, with nothing saved on disk: a snapshot's picture of a window (item 104,
 *  computer/snapshot.ts). Each file carries a monotonic hand-off sequence number so merging unfiled and workspace queues on
 *  adoption keeps the newest `MAX_FILES` files in actual hand-off order. The box takes them once, as it takes a draft's files. */
let looseSeq = 0;
const loose = new Map<string, { file: File; seq: number }[]>();

// Files handed to a box while none was known go to the first workspace learnt with the rest of what was filed under none (draftScope.ts):
// the box that takes them opens after, and names that workspace. One handed since to the same chat in that workspace is newer, so it stays.
onAdopt((shop) => {
  for (const [slot, e] of [...handed]) {
    if (!isUnfiled(slot)) continue;
    handed.delete(slot);
    const to = slotOf(slot, shop);
    // the draft handed to that chat since is the newer one, and this one's saved copies, which nothing can reach now, go
    if (!handed.has(to)) handed.set(to, e);
    else releaseFiles(e);
  }
  for (const [slot, id] of [...newest]) {
    if (!isUnfiled(slot)) continue;
    newest.delete(slot);
    const to = slotOf(slot, shop);
    if (!newest.has(to)) newest.set(to, id);
  }
  // Replay in waiting order so moving a box does not make it the newest. Two slots merging into one sort by per-file `seq`.
  const waiting = [...loose];
  loose.clear();
  for (const [slot, items] of waiting) {
    const to = isUnfiled(slot) ? slotOf(slot, shop) : slot;
    queueFiles(to, items);
  }
});

/** How many boxes' loose files wait for their box at once. A person can leave many chats with a file in the box (a workspace switch carries
 *  them here, Composer.tsx) and never come back to most: past this many, the files of the box that has waited longest are let go, which is
 *  all they are, as they are held only in memory. Several files of one box are one box, and a snapshot's picture of a window (`handLoose`
 *  in computer/snapshot.ts) is one too: a box it is handed to takes it at once, and it is never the box let go by its own hand-off. */
export const MAX_LOOSE_BOXES = 20;

/** Hands `files` to chat `key`'s box in `shop` (the open workspace when none is named: a caller that waited before it hands them names the
 *  workspace it began in). At most `MAX_LOOSE_BOXES` boxes wait: a box with no files waiting that would be one more takes the place of the
 *  box that has waited longest. Each box keeps its newest MAX_FILES files in hand-off order. */
export function handLoose(key: string, files: readonly File[], shop?: string): void {
  if (!files.length) return;
  queueFiles(
    slotOf(key, shop),
    files.map((file) => ({ file, seq: ++looseSeq })),
  );
}

function queueFiles(slot: string, items: readonly { file: File; seq: number }[]): void {
  const waiting = loose.get(slot);
  if (!waiting) {
    for (const [oldest] of loose) {
      if (loose.size < MAX_LOOSE_BOXES) break;
      loose.delete(oldest);
    }
  }
  const merged = [...(waiting ?? []), ...items].sort((a, b) => a.seq - b.seq);
  loose.set(slot, merged.slice(-MAX_FILES));
}

/** The files handed to chat `key`'s box as they are, once. */
export function takeLoose(key: string, shop?: string): File[] {
  const slot = slotOf(key, shop);
  const f = loose.get(slot) ?? [];
  loose.delete(slot);
  return f.map((e) => e.file);
}

/** A taken draft's files as files a box can hold, read back from their saved copies. A file that cannot be read is named in `missing`.
 *  The copies stay where they are: the box that holds the files lets them go (`releaseFiles`), and a box that has gone before the read
 *  ends hands the draft on (`handBack`), so nothing is lost with it. */
export async function readFiles(e: Stashed): Promise<{ files: File[]; missing: string[] }> {
  const out: File[] = [];
  const missing: string[] = [];
  // Each file comes back with the change time it was saved with, so the box tells it from every other file as it did before it was
  // set aside (`fileSig`: name, size and change time). The copies are removed below once read, so two different files the box took
  // for one would lose the second for good. A draft kept before the time was saved gives each file a time of its own instead.
  const now = Date.now();
  for (const [i, f] of e.files.entries()) {
    try {
      const bytes = await files().readFile(f.path);
      const lastModified = typeof f.modified === "number" ? f.modified : now - i;
      out.push(new File([bytes as BlobPart], f.name, { type: blobType(f.name), lastModified }));
    } catch {
      missing.push(f.name);
    }
  }
  return { files: out, missing };
}

/** The saved copies of a taken draft's files go: a box holds the files itself now. */
export function releaseFiles(e: Stashed): void {
  inBoxes.delete(e);
  removeFolder(e.folder);
}

/** `readFiles`, then `releaseFiles`: for a caller that holds the files the moment they are read. */
export async function filesOf(e: Stashed): Promise<{ files: File[]; missing: string[] }> {
  const read = await readFiles(e);
  releaseFiles(e);
  return read;
}

/** A taken draft that the box which took it has gone from before it held the files (the person left the chat or switched workspace while
 *  they were read): handed again to chat `key`'s box in `shop`, for the next box that opens to take, with its saved copies still on disk. A
 *  draft handed to the chat since is newer and keeps its place, whether it waits or a box has taken it already (`isNewestHandoff`), and
 *  this one's copies go, as a box takes one draft at a time. */
export function handBack(key: string, e: Stashed, shop?: string): void {
  const slot = slotOf(key, shop);
  if (handed.has(slot) || !isNewestHandoff(key, e, shop)) return releaseFiles(e);
  handed.set(slot, e);
}

/** The words a box holds after a draft is taken into it: what it held, then the draft, a blank line between. */
export const joinDraft = (own: string, text: string): string => {
  const mine = own.trimEnd();
  return mine && text ? `${mine}\n\n${text}` : mine || text;
};

/** Put a taken draft into chat `key`'s box: its words after what the box held (kept as that chat's draft, and shown
 *  at once if the box is on screen), its files handed to the box. The person sends it, or not: nothing is sent here. */
export function intoChat(store: { dispatch(a: { type: "ui.draft"; bot: string; text: string }): void }, key: string, e: Stashed): void {
  const text = joinDraft(getDraft(key), e.text);
  setDraft(key, text);
  handFiles(key, e);
  store.dispatch({ type: "ui.draft", bot: key, text });
}

/** A deliberate sign-out (item 377, app/signOutClear.ts): every workspace's Drafts list, the draft each let go and its Undo, the drafts handed
 *  to a chat and not taken yet, the ones a box took and has not let go of, and the files that wait in memory for a box all go, and the
 *  saved copies of every one of them are removed. The list is written empty at once, so a restart lists none. A removal the host refuses
 *  leaves a folder on disk until the startup sweep (sessions.ts `pruneFiles`), which keeps only the folders `draftFolders` names: none now. */
export function forgetStash(): void {
  for (const timer of dropTimers.values()) clearTimeout(timer);
  dropTimers.clear();
  const gone = [...list, ...dropped.values(), ...handed.values(), ...inBoxes];
  dropped.clear();
  handed.clear();
  inBoxes.clear();
  newest.clear();
  loose.clear();
  set([]);
  for (const folder of new Set(gone.flatMap((e) => (e.folder ? [e.folder] : [])))) removeFolder(folder);
}

/** Tests: start again from what storage holds, with nothing handed and nothing let go. */
export function reloadStash(): void {
  for (const timer of dropTimers.values()) clearTimeout(timer);
  dropTimers.clear();
  handed.clear();
  inBoxes.clear();
  newest.clear();
  loose.clear();
  list = parseStash(storage()?.getItem(STASH_KEY) ?? null);
  dropped.clear();
  snap = view();
}
