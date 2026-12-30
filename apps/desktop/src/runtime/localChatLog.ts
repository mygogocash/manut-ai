// Sealed local chat persistence on this computer (item 400): connects Practice/local Buddy chats to the Tauri shell's
// `chat_log.rs` (AES-256-GCM sealed `~/.manut/chats/<chat>.jsonl`, key in keychain, never sent to the page) and reads
// entries through the same `@manut/agent-events` `HistoryEntryV1` reader (`historyReader.ts`) used by server chats.
//
// Rules kept here:
// - Only chats answered by a real AI road (`own_key`, `manut`, `coding_agent`, `this_computer`) are written to disk.
//   The sample workspace's scripted turns and `SampleBuddy` never write to `~/.manut/chats`.
// - The owner's message is appended BEFORE the model is called; the answer is appended ONCE when it ends.
// - On platforms without keychain support (Windows, Linux), `chat_log.rs` writes nothing and reports `unavailable`; this
//   store publishes that state so the chat shows a quiet notice that the chat goes when the app closes.
// - Full (32 MiB) is refused (`chat_full`), never trimmed; this store publishes which chat hit the cap so the screen
//   offers a new chat.
// - Deleting one chat deletes its file; "Delete all chats on this computer" deletes every file and the keychain key
//   and notifies active runtimes/screens to clear in-memory state immediately.
import type { HistoryEnded, HistoryModel, HistoryPlace } from "@manut/agent-events";
import { maskSecrets } from "@manut/mask-secrets";
import type { Msg } from "../lib/protocol";
import { t } from "../i18n";
import { decodeHistoryEntries, historyEntriesToMsgs, isHistoryMessage, isHistoryOmit, type HistoryEntryV1 } from "./historyReader";
import { OpError } from "./opError";
import type { BuddyLine } from "./mock/buddy";
import { SEND_BYTES } from "./ownKey";

export const MAIN_BUDDY_CHAT_ID = "main-buddy";
export const LOCAL_THREAD_PREFIX = "lcht-";
/** Entries per page when loading local chat history for model context (matches `chat_log.rs` MAX_PAGE). */
const CONTEXT_PAGE_SIZE = 200;
/** Hard bound on pages walked when building model context (40,000 entries covers every 32 MiB chat). */
const MAX_CONTEXT_PAGES = 200;
/** Maximum prior messages carried as context on a local send (newest kept, matching hosted/own-key limits). */
export const MAX_CONTEXT_MESSAGES = 100;
/** Maximum entry ids stored in a single `omit` line (matches `chat_log.rs`). */
const MAX_OMIT_IDS_PER_ENTRY = 64;
const contextEncoder = new TextEncoder();

function contextJsonBytes(text: string): number {
  return contextEncoder.encode(JSON.stringify(text)).length - 2;
}

export type LocalChatStorageStatus = "ready" | "unavailable" | "locked";

export interface LocalChatAppendInput {
  chat: string;
  id: string;
  at: number;
  place: HistoryPlace;
  by: { kind: "owner" } | { kind: "helper"; id: string } | { kind: "member"; id: string };
  what: { type: "message"; text: string; ended?: HistoryEnded } | Record<string, unknown>;
  model?: HistoryModel;
}

export type LocalChatReadResult =
  | { status: "ok"; entries: unknown[]; older: number | null; total: number }
  | { status: "unreadable"; reason: string }
  | { status: "unavailable" }
  | { status: "locked" };

export interface LocalChatSummary {
  chat: string;
  started_at: number;
  updated_at: number;
  message_count: number;
  preview: string;
  unreadable: boolean;
  cut_short: boolean;
}

export type LocalChatListResult =
  | { status: "ok"; chats: LocalChatSummary[] }
  | { status: "unavailable" }
  | { status: "locked" };

/** Shell bridge methods backed by `src-tauri/src/chat_log.rs` (or an in-memory stand-in in browser/vitest mocks). */
export interface ChatLogHost {
  chatLogStatus(): Promise<LocalChatStorageStatus>;
  chatLogAppend(input: LocalChatAppendInput): Promise<unknown>;
  chatLogRead(chat: string, beforeSeq?: number, limit?: number): Promise<LocalChatReadResult>;
  chatLogList(): Promise<LocalChatListResult>;
  chatLogDelete(chat: string): Promise<void>;
  chatLogDeleteAll(): Promise<void>;
}

/** Isolated in-memory `ChatLogHost` implementing the exact `chat_log.rs` contract, used by standalone unit tests
 *  that construct `new MockHost()` without a Tauri shell so unrelated tests never share state. */
export function createMemoryChatLogHost(): ChatLogHost {
  const store = new Map<string, Record<string, unknown>[]>();
  return {
    async chatLogStatus() {
      return "ready";
    },
    async chatLogAppend(input) {
      const list = store.get(input.chat) ?? [];
      const dup = list.find((e) => e.id === input.id);
      if (dup) return dup;
      const what =
        input.what && typeof input.what === "object" && (input.what as { type?: unknown }).type === "message"
          ? {
              ...(input.what as { type: "message"; text: string; ended?: string }),
              text: maskSecrets(String((input.what as { text?: unknown }).text ?? "")),
            }
          : input.what;
      const entry: Record<string, unknown> = {
        v: 1,
        id: input.id,
        chat: input.chat,
        seq: list.length + 1,
        at: input.at,
        place: input.place,
        by: input.by,
        what,
        ...(input.model ? { model: input.model } : {}),
      };
      list.push(entry);
      store.set(input.chat, list);
      return entry;
    },
    async chatLogRead(chat, beforeSeq, limit = 50) {
      const list = store.get(chat) ?? [];
      const filtered = beforeSeq !== undefined ? list.filter((e) => Number(e.seq) < beforeSeq) : list;
      const page = filtered.slice(-Math.max(1, Math.min(200, limit)));
      const firstSeq = page.length ? Number(page[0].seq) : 1;
      return {
        status: "ok",
        entries: page.map((e) => ({ ...e })),
        older: page.length && firstSeq > 1 ? firstSeq : null,
        total: list.length,
      };
    },
    async chatLogList() {
      const chats: LocalChatSummary[] = [];
      for (const [chat, list] of store.entries()) {
        if (!list.length) continue;
        const first = list[0];
        const last = list[list.length - 1];
        const preview =
          typeof (first.what as { text?: unknown } | undefined)?.text === "string"
            ? String((first.what as { text: string }).text).slice(0, 80)
            : "";
        const lastType = (last.what as { type?: unknown } | undefined)?.type;
        const lastBy = (last.by as { kind?: unknown } | undefined)?.kind;
        const lastEnded = (last.what as { ended?: unknown } | undefined)?.ended;
        chats.push({
          chat,
          started_at: Number(first.at ?? 0),
          updated_at: Number(last.at ?? 0),
          message_count: list.length,
          preview,
          unreadable: false,
          cut_short: lastType === "message" && (lastBy === "owner" || lastEnded === "cut"),
        });
      }
      chats.sort((a, b) => b.updated_at - a.updated_at || a.chat.localeCompare(b.chat));
      return { status: "ok", chats };
    },
    async chatLogDelete(chat) {
      store.delete(chat);
    },
    async chatLogDeleteAll() {
      store.clear();
    },
  };
}

/** Globally unique sortable chat id (`lcht-<ms>-<rand>`) so new local chats after restart never collide with saved files. */
export function makeLocalThreadId(nowMs = Date.now()): string {
  const ts = Math.max(0, Math.floor(nowMs)).toString(36).padStart(9, "0");
  let rand = "";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    rand = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    rand = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  }
  return `${LOCAL_THREAD_PREFIX}${ts}-${rand}`;
}

export function makeEntryId(prefix: "u" | "a" | "o" = "u"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`;
}

/** Whether `provider` represents a real AI road whose chats should be kept on disk (never SampleBuddy or empty). */
export function isRealAiProvider(provider: string): boolean {
  return provider !== "" && provider !== "sample";
}

// ---- Shared reactive state for UI banners and cross-component delete-all coordination -------------------------------

export interface LocalChatUiState {
  storage: LocalChatStorageStatus;
  fullChats: ReadonlySet<string>;
}

let uiState: LocalChatUiState = {
  storage: "ready",
  fullChats: new Set(),
};

const uiListeners = new Set<() => void>();
const beforeDeleteAllListeners = new Set<() => Promise<void> | void>();
const deleteAllListeners = new Set<() => void>();
/** Active barrier held across Phases 2 and 3 of `deleteAllLocalChats()` so queued writes cannot execute until disk
 *  deletion and post-delete runtime cleanup have both completed. */
let deleteAllBarrier: Promise<void> | null = null;
/** Active promise serializing an entire 3-phase `deleteAllLocalChats()` call (Phases 1–3) so overlapping delete-all
 *  calls never race in Phase 1 or clobber `deleteAllBarrier`. */
let deleteAllInFlight: Promise<void> | null = null;
/** Count of active `deleteAllLocalChats()` calls (Phases 1–3), read synchronously by `chat.send` admission. */
let deleteAllActiveCount = 0;

/** True while any `deleteAllLocalChats()` run is active across Phases 1–3. */
export function isDeleteAllLocalChatsInProgress(): boolean {
  return deleteAllActiveCount > 0;
}

function emitUi(): void {
  for (const fn of [...uiListeners]) fn();
}

export function getLocalChatUiState(): LocalChatUiState {
  return uiState;
}

export function subscribeLocalChatUi(fn: () => void): () => void {
  uiListeners.add(fn);
  return () => uiListeners.delete(fn);
}

/** Registers an async hook that runs BEFORE `chatLogDeleteAll()` wipes files and key: aborts active streams, bumps
 *  runtime generations, and drains in-flight writes so no late answer can land on disk during deletion. */
export function onBeforeLocalChatsDeleteAll(fn: () => Promise<void> | void): () => void {
  beforeDeleteAllListeners.add(fn);
  return () => beforeDeleteAllListeners.delete(fn);
}

export function onLocalChatsDeletedAll(fn: () => void): () => void {
  deleteAllListeners.add(fn);
  return () => deleteAllListeners.delete(fn);
}

export function setLocalChatStorageStatus(storage: LocalChatStorageStatus): void {
  if (uiState.storage === storage) return;
  uiState = { ...uiState, storage };
  emitUi();
}

export function markLocalChatFull(chatId: string): void {
  if (uiState.fullChats.has(chatId)) return;
  const next = new Set(uiState.fullChats);
  next.add(chatId);
  uiState = { ...uiState, fullChats: next };
  emitUi();
}

export function clearLocalChatFull(chatId: string): void {
  if (!uiState.fullChats.has(chatId)) return;
  const next = new Set(uiState.fullChats);
  next.delete(chatId);
  uiState = { ...uiState, fullChats: next };
  emitUi();
}

export function resetLocalChatUiState(): void {
  uiState = { storage: "ready", fullChats: new Set() };
  emitUi();
}

/** Aborts active local streams and drains in-flight writes, then deletes every saved chat file on this computer and
 *  the keychain key, and finally clears in-memory state so no late write can leave text behind on disk.
 *  Entirely serialized across all 3 phases so overlapping delete-all calls cannot clobber `deleteAllBarrier` or
 *  overlap `chatLogDeleteAll()`. */
export async function deleteAllLocalChats(host: Partial<ChatLogHost>): Promise<void> {
  // Mark active synchronously before any `await` so concurrent Buddy sends are rejected immediately.
  deleteAllActiveCount += 1;
  try {
    while (deleteAllInFlight) {
      await deleteAllInFlight.catch(() => undefined);
    }
    let releaseRun!: () => void;
    const run = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    deleteAllInFlight = run;
    try {
      // Phase 1: Abort active streams, bump hostGen, drop queues, and drain all in-flight writes BEFORE touching disk.
      await Promise.all([...beforeDeleteAllListeners].map((fn) => Promise.resolve().then(fn)));
      // Phases 2 & 3: Hold `deleteAllBarrier` across BOTH disk deletion AND post-delete cleanup (which bumps hostGen a
      // second time and clears folders/ephemeral rows) so no blocked write can execute before cleanup completes.
      let releaseBarrier!: () => void;
      const barrier = new Promise<void>((resolve) => {
        releaseBarrier = resolve;
      });
      deleteAllBarrier = barrier;
      try {
        if (host.chatLogDeleteAll) {
          await host.chatLogDeleteAll();
        }
        uiState = { ...uiState, fullChats: new Set() };
        emitUi();
        for (const fn of [...deleteAllListeners]) fn();
      } finally {
        if (deleteAllBarrier === barrier) deleteAllBarrier = null;
        releaseBarrier();
      }
    } finally {
      if (deleteAllInFlight === run) deleteAllInFlight = null;
      releaseRun();
    }
  } finally {
    deleteAllActiveCount -= 1;
  }
}

function errorCodeOf(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return String(err);
}

export interface LocalOpenPage {
  messages: Msg[];
  older?: string;
  unreadable?: true;
  /** True when the chat had persisted entries on disk (so a caller does not show a fresh staged welcome). */
  hadDiskEntries: boolean;
}

/** Pure filter converting chronological message rows into safe model context lines:
 *  - Drops an entire turn (user prompt AND every assistant answer belonging to it) if any id in the turn is omitted.
 *  - Fails closed on unanswered prior user turns (no assistant answer on disk) and failed/refused turns
 *    (`ended === "failed"`), so a cancelled or refused prompt is never resent after a restart even if writing
 *    its `omit` entry failed. */
interface ContextRow {
  id: string;
  role: "user" | "assistant";
  text: string;
  ended?: HistoryEnded;
}

function buildContextLines(rows: readonly ContextRow[], omitted: ReadonlySet<string>): BuddyLine[] {
  const out: BuddyLine[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.id.startsWith("seed-") || row.role !== "user") {
      i += 1;
      continue;
    }
    const answers: ContextRow[] = [];
    let j = i + 1;
    while (j < rows.length && rows[j].role === "assistant") {
      if (!rows[j].id.startsWith("seed-")) answers.push(rows[j]);
      j += 1;
    }
    const turnOmitted = omitted.has(row.id) || answers.some((a) => omitted.has(a.id));
    const hasFailedAnswer = answers.some((a) => a.ended === "failed");
    // Fail closed: omit explicitly omitted turns, unanswered turns (no answer on disk), and failed/refused turns.
    if (!turnOmitted && answers.length > 0 && !hasFailedAnswer) {
      out.push({ role: "user", text: row.text });
      for (const a of answers) {
        out.push({ role: "assistant", text: a.text });
      }
    }
    i = j;
  }
  return out;
}

function cleanOmitIds(ids: string | readonly (string | undefined)[]): string[] {
  const list = typeof ids === "string" ? [ids] : ids;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of list) {
    if (typeof id === "string" && id.length > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Persistence controller for Buddy's local chats on this computer.
 *  Replaces the in-memory `history.buddy` / `threadHistory` map for real-AI chats: persisted chats read from and append
 *  directly to `ChatLogHost`. Ephemeral memory is used ONLY for scripted sample turns or when the OS has no keychain. */
export class LocalChatStore {
  private readonly ephemeral = new Map<string, Msg[]>();
  /** Per-chat message ids kept visible in the chat but omitted from future model context in this session
   *  (backed on disk by sealed `{ type: "omit", ids }` entries so privacy choices outlive restarts). */
  private readonly omittedByChat = new Map<string, Set<string>>();
  /** Serializes disk appends per chat so omit + answer writes finish in order before reads or restarts observe them. */
  private readonly writeTailByChat = new Map<string, Promise<unknown>>();

  constructor(private readonly host: () => Partial<ChatLogHost>) {}

  private bridge(): ChatLogHost | null {
    const h = this.host();
    if (h.chatLogStatus && h.chatLogAppend && h.chatLogRead && h.chatLogList && h.chatLogDelete && h.chatLogDeleteAll) {
      return h as ChatLogHost;
    }
    return null;
  }

  private enqueue<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeTailByChat.get(chatId) ?? Promise.resolve();
    let settled!: Promise<void>;
    const clear = () => {
      if (this.writeTailByChat.get(chatId) === settled) {
        this.writeTailByChat.delete(chatId);
      }
    };
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        while (deleteAllBarrier) await deleteAllBarrier;
        return fn();
      });
    settled = next.then(clear, clear);
    this.writeTailByChat.set(chatId, settled);
    return next;
  }

  /** Waits for every in-flight disk write across all chats to settle before deleting all local chat files and key. */
  async drainAllWrites(): Promise<void> {
    while (this.writeTailByChat.size > 0) {
      await Promise.all([...this.writeTailByChat.values()].map((p) => p.catch(() => undefined)));
    }
  }

  /** Appends an unpersisted ephemeral row (scripted demo turns, SampleBuddy, or non-keychain OS fallback). */
  pushEphemeral(chatId: string, msg: Msg): void {
    const list = this.ephemeral.get(chatId) ?? [];
    list.push(msg);
    this.ephemeral.set(chatId, list);
  }

  ephemeralRows(chatId: string): Msg[] {
    return [...(this.ephemeral.get(chatId) ?? [])];
  }

  /** Synchronously records omitted message ids in memory for `chatId` so no concurrent turn can send them
   *  even before the sealed on-disk `omit` entry finishes writing (or if writing fails). */
  markOmittedInMemory(chatId: string, ids: string | readonly (string | undefined)[]): void {
    const clean = cleanOmitIds(ids);
    if (clean.length === 0) return;
    let set = this.omittedByChat.get(chatId);
    if (!set) {
      set = new Set<string>();
      this.omittedByChat.set(chatId, set);
    }
    for (const id of clean) set.add(id);
  }

  /** Marks `ids` omitted from future model context for `chatId` both immediately in memory and durably on disk
   *  via an append-only sealed `{ type: "omit", ids }` entry (ids only, never message text).
   *  If writing fails (for example 32 MiB cap, locked keychain, or unavailable), the ids stay omitted in memory
   *  for this session and the fail-closed reader refuses unanswered/failed turns after restart. */
  omitFromContext(
    chatId: string,
    ids: string | readonly (string | undefined)[],
    atMs = Date.now(),
  ): Promise<{ persisted: boolean }> {
    const clean = cleanOmitIds(ids);
    if (clean.length === 0) return Promise.resolve({ persisted: true });
    this.markOmittedInMemory(chatId, clean);
    return this.enqueue(chatId, () => this.appendOmitRaw(chatId, clean, atMs));
  }

  private async appendOmitRaw(chatId: string, ids: readonly string[], atMs: number): Promise<{ persisted: boolean }> {
    const b = this.bridge();
    if (!b) return { persisted: false };
    try {
      for (let i = 0; i < ids.length; i += MAX_OMIT_IDS_PER_ENTRY) {
        const chunk = ids.slice(i, i + MAX_OMIT_IDS_PER_ENTRY);
        await b.chatLogAppend({
          chat: chatId,
          id: makeEntryId("o"),
          at: Math.max(0, Math.floor(atMs)),
          place: "computer",
          by: { kind: "owner" },
          what: { type: "omit", ids: chunk },
        });
      }
      return { persisted: true };
    } catch (err) {
      const code = errorCodeOf(err);
      if (code === "chat_full") {
        markLocalChatFull(chatId);
      } else if (code === "unavailable") {
        setLocalChatStorageStatus("unavailable");
      } else if (code === "keychain") {
        setLocalChatStorageStatus("locked");
      }
      return { persisted: false };
    }
  }

  /** Finalizes a persisted turn cleanly in order: for an omitted turn (e.g. provider refusal), writes the sealed
   *  `omit` entry BEFORE the refusal answer; if writing `omit` fails, does not write the answer so the user prompt
   *  remains unanswered on disk and fails closed on restart. */
  finishTurn(
    chatId: string,
    opts: {
      userEntryId?: string;
      answerEntryId: string;
      text: string;
      ended: HistoryEnded;
      model?: HistoryModel;
      omit: boolean;
      atMs: number;
    },
  ): Promise<{ persisted: boolean }> {
    if (opts.omit) {
      this.markOmittedInMemory(chatId, [opts.userEntryId, opts.answerEntryId]);
    }
    return this.enqueue(chatId, async () => {
      if (opts.omit) {
        const ids = cleanOmitIds([opts.userEntryId, opts.answerEntryId]);
        const omitted = ids.length > 0 ? await this.appendOmitRaw(chatId, ids, opts.atMs) : { persisted: true };
        if (!omitted.persisted) {
          // Fail closed: leave the user message unanswered on disk so restart never sends it as model context.
          return { persisted: false };
        }
        if (!opts.text) return { persisted: true };
      }
      return this.appendAnswerRaw(chatId, opts.answerEntryId, opts.text, opts.ended, opts.model, opts.atMs);
    });
  }

  clearEphemeral(chatId?: string): void {
    if (chatId === undefined) {
      this.ephemeral.clear();
      this.omittedByChat.clear();
    } else {
      this.ephemeral.delete(chatId);
      this.omittedByChat.delete(chatId);
    }
  }

  async refreshStatus(): Promise<LocalChatStorageStatus> {
    const b = this.bridge();
    if (!b) {
      setLocalChatStorageStatus("unavailable");
      return "unavailable";
    }
    try {
      const s = await b.chatLogStatus();
      setLocalChatStorageStatus(s);
      return s;
    } catch {
      setLocalChatStorageStatus("unavailable");
      return "unavailable";
    }
  }

  async open(chatId: string, running: boolean): Promise<LocalOpenPage> {
    const pending = this.writeTailByChat.get(chatId);
    if (pending) await pending;
    const b = this.bridge();
    if (!b) {
      setLocalChatStorageStatus("unavailable");
      return { messages: this.ephemeralRows(chatId), hadDiskEntries: false };
    }
    let res: LocalChatReadResult;
    try {
      res = await b.chatLogRead(chatId);
    } catch {
      return { messages: [], unreadable: true, hadDiskEntries: false };
    }
    if (res.status === "unavailable") {
      setLocalChatStorageStatus("unavailable");
      return { messages: this.ephemeralRows(chatId), hadDiskEntries: false };
    }
    if (res.status === "locked") {
      setLocalChatStorageStatus("locked");
      return { messages: [], hadDiskEntries: false };
    }
    if (res.status === "unreadable") {
      setLocalChatStorageStatus("ready");
      return { messages: [], unreadable: true, hadDiskEntries: false };
    }
    setLocalChatStorageStatus("ready");
    const entries = decodeHistoryEntries(res.entries);
    if (!entries) {
      // Refuses newer versions (v > 1) or malformed entries rather than guessing.
      return { messages: [], unreadable: true, hadDiskEntries: false };
    }
    const msgs = historyEntriesToMsgs(entries, { running, omittedIds: this.omittedByChat.get(chatId) });
    const eph = this.ephemeralRows(chatId);
    // When disk has no entries yet (for example a brand-new sample/demo chat), show ephemeral turns.
    if (res.total === 0) {
      return { messages: eph, hadDiskEntries: false };
    }
    return {
      messages: msgs,
      ...(res.older !== null ? { older: String(res.older) } : {}),
      hadDiskEntries: true,
    };
  }

  async older(chatId: string, beforeCursor: string): Promise<{ messages: Msg[]; older: string | null }> {
    const pending = this.writeTailByChat.get(chatId);
    if (pending) await pending;
    const b = this.bridge();
    const beforeSeq = Number(beforeCursor);
    if (!b || !Number.isSafeInteger(beforeSeq) || beforeSeq < 2) {
      return { messages: [], older: null };
    }
    let res: LocalChatReadResult;
    try {
      res = await b.chatLogRead(chatId, beforeSeq);
    } catch (err) {
      const code = errorCodeOf(err);
      if (code === "keychain") {
        setLocalChatStorageStatus("locked");
        throw new OpError("keychain", t("chat.localKeychainLocked"));
      }
      throw new OpError("unreadable", t("chat.localUnreadable"));
    }
    if (res.status === "locked") {
      setLocalChatStorageStatus("locked");
      throw new OpError("keychain", t("chat.localKeychainLocked"));
    }
    if (res.status !== "ok") {
      if (res.status === "unreadable") throw new OpError("unreadable", t("chat.localUnreadable"));
      return { messages: [], older: null };
    }
    const entries = decodeHistoryEntries(res.entries);
    if (!entries) throw new OpError("unreadable", t("chat.localUnreadable"));
    const messages = historyEntriesToMsgs(entries, { running: true, omittedIds: this.omittedByChat.get(chatId) });
    return { messages, older: res.older !== null ? String(res.older) : null };
  }

  async listThreads(): Promise<LocalChatSummary[]> {
    const b = this.bridge();
    if (!b) return [];
    try {
      const res = await b.chatLogList();
      if (res.status === "unavailable") {
        setLocalChatStorageStatus("unavailable");
        return [];
      }
      if (res.status === "locked") {
        setLocalChatStorageStatus("locked");
        return [];
      }
      setLocalChatStorageStatus("ready");
      return res.chats.filter((c) => c.chat !== MAIN_BUDDY_CHAT_ID);
    } catch {
      return [];
    }
  }

  private sliceContextBudget(
    rows: readonly ContextRow[],
    omitted: ReadonlySet<string>,
    opts?: { currentText?: string; currentEntryId?: string; maxMessages?: number; maxBytes?: number },
  ): { lines: BuddyLine[]; filled: boolean } {
    let slice = rows;
    let foundCurrent = opts?.currentEntryId === undefined && opts?.currentText === undefined;
    if (opts?.currentEntryId) {
      let last = rows.length - 1;
      while (last >= 0 && rows[last].id !== opts.currentEntryId) last -= 1;
      if (last >= 0) {
        foundCurrent = true;
        slice = rows.slice(0, last);
      }
    } else if (opts?.currentText !== undefined) {
      let last = rows.length - 1;
      while (last >= 0 && !(rows[last].role === "user" && rows[last].text === opts.currentText && !omitted.has(rows[last].id))) {
        last -= 1;
      }
      if (last >= 0) {
        foundCurrent = true;
        slice = rows.slice(0, last);
      }
    }
    const all = buildContextLines(slice, omitted);
    const maxMessages = opts?.maxMessages ?? MAX_CONTEXT_MESSAGES;
    const maxBytes = opts?.maxBytes ?? SEND_BYTES;
    const kept: BuddyLine[] = [];
    let bytes = opts?.currentText ? contextJsonBytes(opts.currentText) : 0;
    let hitCap = false;
    for (let i = all.length - 1; i >= 0; i -= 1) {
      const line = all[i];
      if (kept.length >= maxMessages) {
        hitCap = true;
        break;
      }
      const lineBytes = contextJsonBytes(line.text);
      if (bytes + lineBytes > maxBytes) {
        hitCap = true;
        break;
      }
      kept.unshift(line);
      bytes += lineBytes;
    }
    while (kept.length > 0 && kept[0].role !== "user") kept.shift();
    const filled = foundCurrent && (hitCap || kept.length >= maxMessages || bytes >= maxBytes);
    return { lines: kept, filled };
  }

  private async readChronologicalRows(
    chatId: string,
    budget?: { currentText?: string; currentEntryId?: string; maxMessages?: number; maxBytes?: number },
  ): Promise<{ rows: ContextRow[]; omitted: Set<string> } | null> {
    const pending = this.writeTailByChat.get(chatId);
    if (pending) await pending;
    const omitted = new Set<string>(this.omittedByChat.get(chatId) ?? []);
    const b = this.bridge();
    let rows: ContextRow[] | null = null;
    if (b) {
      try {
        const pagesNewestFirst: HistoryEntryV1[][] = [];
        let beforeSeq: number | undefined;
        let useEphemeral = false;
        let failedClosed = false;
        const collectRows = (): ContextRow[] => {
          const out: ContextRow[] = [];
          for (let i = pagesNewestFirst.length - 1; i >= 0; i -= 1) {
            for (const e of pagesNewestFirst[i]) {
              if (isHistoryMessage(e)) {
                out.push({
                  id: e.id,
                  role: e.by.kind === "member" ? ("assistant" as const) : ("user" as const),
                  text: e.what.text,
                  ended: e.what.ended,
                });
              }
            }
          }
          return out;
        };
        for (let p = 0; p < MAX_CONTEXT_PAGES; p += 1) {
          const res = await b.chatLogRead(chatId, beforeSeq, CONTEXT_PAGE_SIZE);
          if (res.status === "unavailable") {
            useEphemeral = true;
            break;
          }
          if (res.status !== "ok") {
            // Locked or unreadable log: fail closed and send no prior context.
            failedClosed = true;
            break;
          }
          if (p === 0 && res.total === 0) {
            useEphemeral = true;
            break;
          }
          const entries = decodeHistoryEntries(res.entries);
          if (!entries) {
            // Newer version or corrupt payload: fail closed.
            failedClosed = true;
            break;
          }
          pagesNewestFirst.push(entries);
          for (const e of entries) {
            if (isHistoryOmit(e)) {
              for (const id of e.what.ids) omitted.add(id);
            }
          }
          if (res.older === null || (beforeSeq !== undefined && res.older >= beforeSeq)) {
            break;
          }
          // Because `omit` entries are strictly append-only (`seq(omit) > seq(user)`), any complete turn already
          // inside the newest pages has every omission for it loaded; stop walking once those turns fill the budget.
          if (budget) {
            const candidate = collectRows();
            if (this.sliceContextBudget(candidate, omitted, budget).filled) {
              rows = candidate;
              break;
            }
          }
          beforeSeq = res.older;
        }
        if (failedClosed) return null;
        if (!useEphemeral && rows === null) {
          rows = collectRows();
        }
      } catch {
        // Fail closed on unexpected bridge read errors instead of leaking unfiltered context.
        return null;
      }
    }
    if (rows === null) {
      rows = this.ephemeralRows(chatId).flatMap((m) =>
        m.role === "user" || m.role === "assistant" ? [{ id: m.id, role: m.role, text: m.text }] : [],
      );
    }
    return { rows, omitted };
  }

  /** Returns filtered chronological lines safe to send to a title model (excludes omitted, unanswered, and failed turns). */
  async titleRows(chatId: string): Promise<BuddyLine[]> {
    const loaded = await this.readChronologicalRows(chatId, { maxMessages: MAX_CONTEXT_MESSAGES, maxBytes: SEND_BYTES });
    if (!loaded) return [];
    return this.sliceContextBudget(loaded.rows, loaded.omitted, { maxMessages: MAX_CONTEXT_MESSAGES, maxBytes: SEND_BYTES }).lines;
  }

  /** Reads conversation lines for model context before sending `currentText` (excluding the newest entry itself).
   *  Walks newest-first only as far as needed to fill up to `MAX_CONTEXT_MESSAGES` messages within `SEND_BYTES`
   *  (150 KB), applies every sealed `omit` entry, omits both user prompt and paired answer of an omitted turn, and
   *  fails closed on unreadable logs, unanswered user turns, and failed/refused answers. */
  async beforeLines(chatId: string, currentText: string, currentEntryId?: string): Promise<BuddyLine[]> {
    const budget = { currentText, currentEntryId, maxMessages: MAX_CONTEXT_MESSAGES, maxBytes: SEND_BYTES };
    const loaded = await this.readChronologicalRows(chatId, budget);
    if (!loaded) return [];
    return this.sliceContextBudget(loaded.rows, loaded.omitted, budget).lines;
  }

  /** Appends the owner's message BEFORE calling the model.
   *  If the newest entry on disk is already an unanswered, non-omitted owner message with the exact same masked text
   *  (a manual "Try again" after a cut-short answer), reuses that entry's id instead of writing a duplicate line.
   *  Throws `OpError("chat_full", ...)` when the 32 MiB cap is reached (never trims).
   *  Falls back to ephemeral memory with zero disk writes when keychain is unavailable. */
  appendUser(chatId: string, id: string, text: string, atMs: number): Promise<{ persisted: boolean; id: string }> {
    return this.enqueue(chatId, async () => {
      const b = this.bridge();
      if (!b) {
        setLocalChatStorageStatus("unavailable");
        this.pushEphemeral(chatId, { id, role: "user", text, ts: atMs / 1000 });
        return { persisted: false, id };
      }
      try {
        const tail = await b.chatLogRead(chatId, undefined, 1);
        if (tail.status === "ok" && tail.entries.length === 1) {
          const decoded = decodeHistoryEntries(tail.entries);
          const last = decoded?.[0];
          if (
            last &&
            isHistoryMessage(last) &&
            last.by.kind === "owner" &&
            !this.omittedByChat.get(chatId)?.has(last.id) &&
            last.what.text === maskSecrets(text)
          ) {
            setLocalChatStorageStatus("ready");
            clearLocalChatFull(chatId);
            return { persisted: true, id: last.id };
          }
        }
      } catch {
        // Fall through to append so error mapping remains uniform.
      }
      try {
        await b.chatLogAppend({
          chat: chatId,
          id,
          at: Math.max(0, Math.floor(atMs)),
          place: "computer",
          by: { kind: "owner" },
          what: { type: "message", text },
        });
        setLocalChatStorageStatus("ready");
        clearLocalChatFull(chatId);
        return { persisted: true, id };
      } catch (err) {
        const code = errorCodeOf(err);
        if (code === "chat_full") {
          markLocalChatFull(chatId);
          throw new OpError("chat_full", t("chat.localFull"));
        }
        if (code === "chats_full") {
          throw new OpError("chats_full", t("chat.localChatsFull"));
        }
        if (code === "unavailable") {
          setLocalChatStorageStatus("unavailable");
          this.pushEphemeral(chatId, { id, role: "user", text, ts: atMs / 1000 });
          return { persisted: false, id };
        }
        if (code === "keychain") {
          setLocalChatStorageStatus("locked");
          throw new OpError("keychain", t("chat.localKeychainLocked"));
        }
        if (code === "corrupt" || code === "unsupported_version" || code === "unreadable") {
          throw new OpError("unreadable", t("chat.localUnreadable"));
        }
        throw new OpError("unavailable", t("chat.localWriteFailed"));
      }
    });
  }

  /** Appends the assistant's answer ONCE when the turn ends. */
  appendAnswer(
    chatId: string,
    id: string,
    text: string,
    ended: HistoryEnded,
    model: HistoryModel | undefined,
    atMs: number,
  ): Promise<{ persisted: boolean }> {
    return this.enqueue(chatId, () => this.appendAnswerRaw(chatId, id, text, ended, model, atMs));
  }

  private async appendAnswerRaw(
    chatId: string,
    id: string,
    text: string,
    ended: HistoryEnded,
    model: HistoryModel | undefined,
    atMs: number,
  ): Promise<{ persisted: boolean }> {
    const b = this.bridge();
    if (!b) {
      this.pushEphemeral(chatId, { id, role: "assistant", text, ts: atMs / 1000 });
      return { persisted: false };
    }
    try {
      await b.chatLogAppend({
        chat: chatId,
        id,
        at: Math.max(0, Math.floor(atMs)),
        place: "computer",
        by: { kind: "member", id: "buddy" },
        what: { type: "message", text, ended },
        ...(model ? { model } : {}),
      });
      return { persisted: true };
    } catch (err) {
      const code = errorCodeOf(err);
      if (code === "chat_full") {
        markLocalChatFull(chatId);
        return { persisted: false };
      }
      if (code === "unavailable") {
        setLocalChatStorageStatus("unavailable");
        this.pushEphemeral(chatId, { id, role: "assistant", text, ts: atMs / 1000 });
        return { persisted: false };
      }
      return { persisted: false };
    }
  }

  deleteChat(chatId: string): Promise<void> {
    return this.enqueue(chatId, async () => {
      const b = this.bridge();
      if (b) {
        try {
          await b.chatLogDelete(chatId);
        } catch (err) {
          const code = errorCodeOf(err);
          if (code === "keychain") {
            setLocalChatStorageStatus("locked");
            throw new OpError("keychain", t("chat.localKeychainLocked"));
          }
          throw new OpError("unavailable", t("lchat.deleteFailed"));
        }
      }
      this.ephemeral.delete(chatId);
      this.omittedByChat.delete(chatId);
      clearLocalChatFull(chatId);
    });
  }
}
