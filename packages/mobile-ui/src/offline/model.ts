// The phone's sealed offline copy (item 345, docs/decisions/345-offline-cache.md), the page's side: what a platform's
// store does, what the page hands it of what it read, and how a copy is read back for the offline page.
//
// The store is the platform's (the iPhone's `manut-offline` plugin, apps/phone/src/offline.ts); the web at `/app/` has
// none, and keeps chats in memory only. It seals on its own side, under a key the page never sees, and refuses to keep
// anything while the person has not turned it on. The page copies only the fields its offline page draws, never an
// object as the API sent it, and reads each one back field by field, so a copy can never carry an action: there is no
// option id, revision or link in it, and nothing read from it is ever sent anywhere.

/** Whose copy it is: the signed-in person (their id in the workspace) and the workspace. The platform binds both into
 *  every seal, so a copy opens only for them. */
export interface OfflineScope {
  readonly person: string;
  readonly workspace: string;
}

/** One kept item as the store holds it: its kind, its id, when it happened (milliseconds) and the page's own JSON of it. */
export interface OfflineEntry {
  readonly kind: "thread" | "message" | "feed";
  readonly id: string;
  readonly at: number;
  readonly body: string;
}

/** Whether the person turned the copy on, and the bytes it takes on the phone. */
export interface OfflineStatus {
  readonly on: boolean;
  readonly bytes: number;
}

/** A copy as it was opened: whose it is, when it was last kept, and its entries, newest first. */
export interface OfflineOpened {
  readonly scope: OfflineScope;
  readonly savedAt: number;
  readonly entries: readonly OfflineEntry[];
}

/** Why the store did not do what was asked: the switch is off, the person closed the Face ID sheet, the phone is locked,
 *  what was handed over is not what the page makes, or anything else. */
export type OfflineRefusal = "off" | "cancelled" | "locked" | "invalid" | "failed";

export type OfflineResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: OfflineRefusal };

/** What a platform gives the page. Every call answers; none throws. */
export interface OfflineStore {
  /** Whether it is on and its size. Reads no key, so asks for no Face ID. */
  status(): Promise<OfflineResult<OfflineStatus>>;
  /** Turns it on, making the key first (Face ID asks). */
  turnOn(reason: string): Promise<OfflineResult<OfflineStatus>>;
  /** Turns it off: the copy is deleted and its key wiped. */
  turnOff(): Promise<OfflineResult<OfflineStatus>>;
  /** Clear, and signing out: the copy is deleted and its key wiped; the switch stays. */
  clear(): Promise<OfflineResult<OfflineStatus>>;
  /** Adds what was read; refused (`off`) while the switch is off. */
  put(scope: OfflineScope, entries: readonly OfflineEntry[], now: number, reason: string): Promise<OfflineResult<OfflineStatus>>;
  /** The copy, under `scope` or, with none, under the scope it was kept for (offline at launch); null when none opens. */
  read(reason: string, scope?: OfflineScope): Promise<OfflineResult<OfflineOpened | null>>;
}

/** The cap the store keeps to, as the desktop's cache does: 11 MiB on the disk, seal included. */
export const OFFLINE_MAX_BYTES = 11 * 1024 * 1024;

/** A thread as the offline page draws it: its title and when it last moved. */
export interface OfflineThread {
  readonly id: string;
  readonly title: string;
  readonly at: number;
}

/** A message as the offline page draws it: whose it is, its words and when, in its thread. */
export interface OfflineMessage {
  readonly id: string;
  readonly thread: string;
  readonly from: string;
  readonly text: string;
  readonly at: number;
}

/** A line of the feed. An ask is kept as its words only: offline it is shown, never answered. */
export interface OfflineFeedItem {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly ask: boolean;
}

/** What the page read, to keep. */
export interface OfflineRead {
  readonly threads?: readonly OfflineThread[];
  readonly messages?: readonly OfflineMessage[];
  readonly feed?: readonly OfflineFeedItem[];
}

/** A copy as the offline page draws it: each thread with its messages, oldest first, and the feed, newest first. */
export interface OfflineView {
  readonly savedAt: number;
  readonly threads: readonly (OfflineThread & { readonly messages: readonly OfflineMessage[] })[];
  readonly feed: readonly OfflineFeedItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text = (value: unknown): value is string => typeof value === "string";
// The native side counts UTF-8 bytes (OfflineEntry.valid), so this does too: a count of UTF-16 units would let through an id
// the plugin refuses, and a refusal there drops the whole batch.
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && new TextEncoder().encode(value).length <= 200;
const moment = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The entries to keep of what was read: only the fields the offline page draws, each checked, so whatever else a caller's
 *  object carried (an option id, a revision, a link) is never kept. An item that is not whole is left out. */
export function entriesOf(read: OfflineRead): OfflineEntry[] {
  const out: OfflineEntry[] = [];
  for (const t of read.threads ?? []) {
    if (!id(t.id) || !text(t.title) || !moment(t.at)) continue;
    out.push({ kind: "thread", id: t.id, at: t.at, body: JSON.stringify({ title: t.title }) });
  }
  for (const m of read.messages ?? []) {
    if (!id(m.id) || !id(m.thread) || !text(m.from) || !text(m.text) || !moment(m.at)) continue;
    out.push({ kind: "message", id: m.id, at: m.at, body: JSON.stringify({ thread: m.thread, from: m.from, text: m.text }) });
  }
  for (const f of read.feed ?? []) {
    if (!id(f.id) || !text(f.text) || !moment(f.at)) continue;
    out.push({ kind: "feed", id: f.id, at: f.at, body: JSON.stringify({ text: f.text, ask: f.ask === true }) });
  }
  return out;
}

function bodyOf(entry: OfflineEntry): Record<string, unknown> | null {
  try {
    const body: unknown = JSON.parse(entry.body);
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

/** A copy read back for the offline page, field by field: an entry that does not read as the page kept it is left out. A
 *  message whose thread is not kept is left out too, since there is nowhere to draw it. */
export function viewOf(opened: Pick<OfflineOpened, "savedAt" | "entries">): OfflineView {
  const threads = new Map<string, OfflineThread & { messages: OfflineMessage[] }>();
  const messages: OfflineMessage[] = [];
  const feed: OfflineFeedItem[] = [];
  for (const entry of opened.entries) {
    const body = bodyOf(entry);
    if (!body || !id(entry.id) || !moment(entry.at)) continue;
    if (entry.kind === "thread" && text(body.title)) {
      threads.set(entry.id, { id: entry.id, title: body.title, at: entry.at, messages: [] });
    } else if (entry.kind === "message" && id(body.thread) && text(body.from) && text(body.text)) {
      messages.push({ id: entry.id, thread: body.thread, from: body.from, text: body.text, at: entry.at });
    } else if (entry.kind === "feed" && text(body.text)) {
      feed.push({ id: entry.id, text: body.text, at: entry.at, ask: body.ask === true });
    }
  }
  for (const m of messages.toSorted((a, b) => a.at - b.at)) threads.get(m.thread)?.messages.push(m);
  return {
    savedAt: opened.savedAt,
    threads: [...threads.values()].toSorted((a, b) => b.at - a.at),
    feed: feed.toSorted((a, b) => b.at - a.at),
  };
}

/** How many times each store's copy has been erased from outside the Storage card (sign-out, a session the API ended), and
 *  who wants to know. A read begun before an erase must not write after it, since the native `put` checks only the switch
 *  and would make a new key for the previous account's chats; and a card showing the copy must stop showing it. */
const erasures = new WeakMap<OfflineStore, { count: number; listeners: Set<() => void>; writes: Set<Promise<unknown>> }>();
const erasureOf = (store: OfflineStore) => {
  let one = erasures.get(store);
  if (!one) erasures.set(store, (one = { count: 0, listeners: new Set(), writes: new Set() }));
  return one;
};

/** Says the copy is being erased from outside the card, before the erase is asked of the store. */
export function offlineErasing(store: OfflineStore): void {
  const one = erasureOf(store);
  one.count += 1;
  for (const listener of [...one.listeners]) listener();
}

/** Calls `listener` each time the copy is erased from outside; returns how to stop. */
export function onOfflineErased(store: OfflineStore, listener: () => void): () => void {
  const one = erasureOf(store);
  one.listeners.add(listener);
  return () => void one.listeners.delete(listener);
}

/** Resolves once every `put` already sent to the store has answered. The native side orders calls by arrival at its lock, not by
 *  send time, so a `clear` sent while a `put` is in flight could run first and the late `put` would write the erased chats again. */
export const offlineWritesSettled = async (store: OfflineStore): Promise<void> => {
  await Promise.allSettled([...erasureOf(store).writes]);
};

/** The number of erasures so far: a value read before an `await` and compared after it says an erase came between. */
export const offlineErasures = (store: OfflineStore): number => erasureOf(store).count;

/** Keeps what was read, when the copy is on: a copy that is off, or a read with nothing whole in it, sends nothing to the
 *  store. Answers whether anything was kept; a refusal is not the page's to show, since reading went on as it would have. */
export async function keepRead(store: OfflineStore | null | undefined, scope: OfflineScope | null, read: OfflineRead,
  now: number, reason: string, since?: number): Promise<boolean> {
  if (!store || !scope || !id(scope.person) || !id(scope.workspace)) return false;
  const entries = entriesOf(read);
  if (entries.length === 0) return false;
  // `since` is the erasure count when the read BEGAN: a read that walked pages past an erase began before it, so counting
  // from the moment of keeping would miss the erase that came while it walked.
  const before = since ?? offlineErasures(store);
  if (offlineErasures(store) !== before) return false;
  const status = await store.status();
  if (!status.ok || !status.value.on) return false;
  // Signed out meanwhile: this read belongs to a session that is over and is kept nowhere.
  if (offlineErasures(store) !== before) return false;
  const writes = erasureOf(store).writes;
  const sent = store.put(scope, entries, now, reason);
  writes.add(sent);
  try {
    return (await sent).ok;
  } finally {
    writes.delete(sent);
  }
}

/** The scope a signed-in session's copy is kept under: its first workspace that names the person. Null when none does. */
export function scopeOf(workspaces: readonly { readonly id: string; readonly you: string | null }[]): OfflineScope | null {
  const first = workspaces.find((w) => w.you !== null && id(w.you) && id(w.id));
  return first && first.you ? { person: first.you, workspace: first.id } : null;
}

/** Bytes as Settings › Storage says them: whole kilobytes under a megabyte, else megabytes to one place. */
export function sizeText(bytes: number): string {
  if (bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
