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

/** Scope filter for a deletion-triggered clear so the native store checks persisted ownership under its lock. */
export interface OfflineClearScope {
  readonly workspace: string;
  readonly person: string | null;
}

/** A cloud chat removal whose step 3 was dispatched or went uncertain, kept across restarts until settled and locally cleaned up. */
export interface OfflinePendingRemoval {
  readonly workspace: string;
  readonly person: string | null;
  readonly chatId: string;
  readonly stage: "pending" | "watch" | "cleanup";
  readonly existsCount: number;
  /** True only when the server confirmed deletion; false/omitted for access-loss cleanup so recovery keeps warnings neutral. */
  readonly confirmed?: boolean;
}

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
  /** Clears only when the native store's persisted scope matches `scope`, failing closed when another owns it. */
  clearScope?(scope: OfflineClearScope): Promise<OfflineResult<OfflineStatus>>;
  /** Adds what was read; refused (`off`) while the switch is off. */
  put(scope: OfflineScope, entries: readonly OfflineEntry[], now: number, reason: string): Promise<OfflineResult<OfflineStatus>>;
  /** The copy, under `scope` or, with none, under the scope it was kept for (offline at launch); null when none opens. */
  read(reason: string, scope?: OfflineScope): Promise<OfflineResult<OfflineOpened | null>>;
  /** Pending chat removals persisted across restarts (UserDefaults via `manut-offline`, no Face ID). */
  pendingRemovals?(): Promise<OfflineResult<readonly OfflinePendingRemoval[]>>;
  /** Persists pending chat removals across restarts (UserDefaults via `manut-offline`, no Face ID). */
  savePendingRemovals?(records: readonly OfflinePendingRemoval[]): Promise<OfflineResult<null>>;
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
  /** True when reconciling a previously saved ask that is now settled so the store replaces and hides it. */
  readonly removed?: boolean;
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
    out.push({
      kind: "feed",
      id: f.id,
      at: f.at,
      body: JSON.stringify({ text: f.text, ask: f.ask === true, ...(f.removed ? { removed: true } : {}) }),
    });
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
    } else if (entry.kind === "feed" && text(body.text) && body.removed !== true) {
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
const erasures = new WeakMap<
  OfflineStore,
  {
    count: number;
    globalErasure: number;
    workspaceErasures: Map<string, number>;
    scopeErasures: Map<string, number>;
    listeners: Set<() => void>;
    writes: Set<Promise<unknown>>;
  }
>();
const erasureOf = (store: OfflineStore) => {
  let one = erasures.get(store);
  if (!one) {
    erasures.set(
      store,
      (one = {
        count: 0,
        globalErasure: 0,
        workspaceErasures: new Map(),
        scopeErasures: new Map(),
        listeners: new Set(),
        writes: new Set(),
      }),
    );
  }
  return one;
};

/** Says the copy is being erased from outside the card, before the erase is asked of the store. */
export function offlineErasing(store: OfflineStore): void {
  const one = erasureOf(store);
  one.count += 1;
  one.globalErasure = one.count;
  one.workspaceErasures.clear();
  one.scopeErasures.clear();
  // The copy is going, so no scope's copy is on the disk to be told apart from a deletion's.
  ledgerOf(store).kept = null;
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
  await Promise.allSettled([...erasureOf(store).writes, ledgerOf(store).queue]);
};

/** The number of erasures so far: a value read before an `await` and compared after it says an erase came between. */
export const offlineErasures = (store: OfflineStore): number => erasureOf(store).count;

/** What the page knows of one store's copy, shared by every producer of writes (the chat list's reads and an open chat's),
 *  so a deletion that finishes late can tell whose copy is on the disk. The store commits one write at a time, so writes
 *  are made one at a time here too, in the order they were asked: the copy on the disk is then the last write that
 *  committed, and `kept` follows it in every order (CodeRabbit, #766, "state recorded in the order it was committed"). */
interface Ledger {
  kept: OfflineScope | null;
  /** Writes asked of the store and not yet answered, by scope, so a deletion does not wipe a copy that is being replaced. */
  writing: Map<string, { scope: OfflineScope; count: number }>;
  /** Erasures a deletion left for when every write has settled, one per scope, so a second deletion never replaces the first. */
  owed: Map<string, () => void>;
  queue: Promise<unknown>;
}
const ledgers = new WeakMap<OfflineStore, Ledger>();
const ledgerOf = (store: OfflineStore): Ledger => {
  let one = ledgers.get(store);
  if (!one) ledgers.set(store, (one = { kept: null, writing: new Map(), owed: new Map(), queue: Promise.resolve() }));
  return one;
};
const scopeKey = (scope: OfflineScope): string => `${scope.person}\n${scope.workspace}`;

/** Whether a copy kept for `kept` is the copy of the deletion's workspace and person. A deletion that knows no person
 *  (its workspace named none) is matched by the workspace alone, which keeps the wipe fail-closed. */
export function sameCopy(kept: OfflineScope, person: string | null, workspace: string): boolean {
  return kept.workspace === workspace && (person === null || kept.person === person);
}

/** The scope whose write committed last, or null when none has since the copy was last erased. */
export const keptCopyOf = (store: OfflineStore): OfflineScope | null => ledgerOf(store).kept;

/** Whether a write for another person or workspace than this one is on its way to the store. */
export function otherWriteOn(store: OfflineStore, person: string | null, workspace: string): boolean {
  return [...ledgerOf(store).writing.values()].some((one) => !sameCopy(one.scope, person, workspace));
}

/** Leaves `run` to be called once no write is on its way (when none is now, it is called at once). A later erasure for the
 *  same person and workspace replaces this one; another workspace's is kept beside it. */
export function eraseWhenSettled(store: OfflineStore, person: string | null, workspace: string, run: () => void): void {
  const one = ledgerOf(store);
  if (one.writing.size === 0) return run();
  one.owed.set(`${person ?? ""}\n${workspace}`, run);
}

function settled(one: Ledger): void {
  if (one.writing.size > 0 || one.owed.size === 0) return;
  const owed = [...one.owed.values()];
  one.owed.clear();
  for (const run of owed) run();
}

function erasedSince(store: OfflineStore, scope: OfflineScope, since: number): boolean {
  const one = erasureOf(store);
  return (
    one.globalErasure > since ||
    (one.workspaceErasures.get(scope.workspace) ?? 0) > since ||
    (one.scopeErasures.get(scopeKey(scope)) ?? 0) > since
  );
}

/** Serializes a scoped deletion clear with `keepRead` writes on the same store: invalidates older in-flight reads within
 *  the cleared scope before they dispatch `put`, waits for any already-queued writes to finish first, checks the tracked
 *  copy scope, and clears only when `clearScope` succeeds (notifying erasure listeners). */
export async function clearScopedOffline(
  store: OfflineStore,
  person: string | null,
  workspace: string,
): Promise<{ ok: boolean }> {
  const eras = erasureOf(store);
  const one = ledgerOf(store);
  // Invalidate older reads synchronously only within the cleared scope so other workspaces' pending reads still reach `put`.
  eras.count += 1;
  if (person === null) eras.workspaceErasures.set(workspace, eras.count);
  else eras.scopeErasures.set(scopeKey({ person, workspace }), eras.count);
  const run = async (): Promise<{ ok: boolean }> => {
    if (one.kept !== null && !sameCopy(one.kept, person, workspace)) return { ok: true };
    if (!store.clearScope) return { ok: one.kept === null };
    const res = await store.clearScope({ workspace, person }).catch(() => ({ ok: false as const }));
    if (res.ok) {
      one.kept = null;
      for (const l of [...eras.listeners]) l();
    }
    return { ok: res.ok };
  };
  const mine = one.queue.then(run, run);
  one.queue = mine.catch(() => undefined);
  return mine;
}

/** Keeps what was read, when the copy is on: a copy that is off, or a read with nothing whole in it, sends nothing to the
 *  store. Answers whether anything was kept; a refusal is not the page's to show, since reading went on as it would have. */
export async function keepRead(store: OfflineStore | null | undefined, scope: OfflineScope | null, read: OfflineRead,
  now: number, reason: string, since?: number, stillWanted?: () => boolean): Promise<boolean> {
  if (!store || !scope || !id(scope.person) || !id(scope.workspace)) return false;
  const entries = entriesOf(read);
  if (entries.length === 0) return false;
  // `since` is the erasure count when the read BEGAN: a read that walked pages past an erase began before it, so counting
  // from the moment of keeping would miss the erase that came while it walked.
  const before = since ?? offlineErasures(store);
  if (erasedSince(store, scope, before)) return false;
  if (stillWanted && !stillWanted()) return false;
  const writes = erasureOf(store).writes;
  const one = ledgerOf(store);
  const key = scopeKey(scope);
  const pending = one.writing.get(key);
  if (pending) pending.count += 1;
  else one.writing.set(key, { scope, count: 1 });
  const write = async (): Promise<boolean> => {
    const status = await store.status();
    if (!status.ok || !status.value.on) return false;
    // Signed out or cleared for this scope meanwhile: this read is kept nowhere.
    if (erasedSince(store, scope, before)) return false;
    // The page's own latch, asked again after the wait: a session its other reads found ended must not be saved even when no
    // erase has been announced yet.
    if (stillWanted && !stillWanted()) return false;
    const sent = store.put(scope, entries, now, reason);
    writes.add(sent);
    try {
      const kept = await sent;
      if (kept.ok) one.kept = scope;
      return kept.ok;
    } finally {
      writes.delete(sent);
    }
  };
  const mine = one.queue.then(write, write);
  one.queue = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    const left = (one.writing.get(key)?.count ?? 1) - 1;
    if (left > 0) one.writing.set(key, { scope, count: left });
    else one.writing.delete(key);
    settled(one);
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
