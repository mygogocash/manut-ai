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
import { decodeHistoryEntries, historyEntriesToMsgs, isHistoryMessage } from "./historyReader";
import { OpError } from "./opError";
import type { BuddyLine } from "./mock/buddy";

export const MAIN_BUDDY_CHAT_ID = "main-buddy";
export const LOCAL_THREAD_PREFIX = "lcht-";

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
        const lastBy = (last.by as { kind?: unknown } | undefined)?.kind;
        const lastEnded = (last.what as { ended?: unknown } | undefined)?.ended;
        chats.push({
          chat,
          started_at: Number(first.at ?? 0),
          updated_at: Number(last.at ?? 0),
          message_count: list.length,
          preview,
          unreadable: false,
          cut_short: lastBy === "owner" || lastEnded === "cut",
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

export function makeEntryId(prefix: "u" | "a" = "u"): string {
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
const deleteAllListeners = new Set<() => void>();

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

/** Deletes every saved chat file on this computer and the keychain key, then notifies listeners to clear in-memory chats. */
export async function deleteAllLocalChats(host: Partial<ChatLogHost>): Promise<void> {
  if (host.chatLogDeleteAll) {
    await host.chatLogDeleteAll();
  }
  uiState = { ...uiState, fullChats: new Set() };
  emitUi();
  for (const fn of [...deleteAllListeners]) fn();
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

/** Persistence controller for Buddy's local chats on this computer.
 *  Replaces the in-memory `history.buddy` / `threadHistory` map for real-AI chats: persisted chats read from and append
 *  directly to `ChatLogHost`. Ephemeral memory is used ONLY for scripted sample turns or when the OS has no keychain. */
export class LocalChatStore {
  private readonly ephemeral = new Map<string, Msg[]>();
  /** Message ids kept visible in a chat but omitted from future model context (e.g. a refused turn). */
  private readonly omitted = new Set<string>();

  constructor(private readonly host: () => Partial<ChatLogHost>) {}

  private bridge(): ChatLogHost | null {
    const h = this.host();
    if (h.chatLogStatus && h.chatLogAppend && h.chatLogRead && h.chatLogList && h.chatLogDelete && h.chatLogDeleteAll) {
      return h as ChatLogHost;
    }
    return null;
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

  omitFromContext(id: string): void {
    this.omitted.add(id);
  }

  clearEphemeral(chatId?: string): void {
    if (chatId === undefined) {
      this.ephemeral.clear();
      this.omitted.clear();
    } else {
      this.ephemeral.delete(chatId);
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
      return { messages: [], unreadable: true, hadDiskEntries: false };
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
    const msgs = historyEntriesToMsgs(entries, { running });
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
    const b = this.bridge();
    const beforeSeq = Number(beforeCursor);
    if (!b || !Number.isSafeInteger(beforeSeq) || beforeSeq < 2) {
      return { messages: [], older: null };
    }
    const res = await b.chatLogRead(chatId, beforeSeq);
    if (res.status !== "ok") {
      if (res.status === "unreadable") throw new OpError("unreadable", t("chat.localUnreadable"));
      return { messages: [], older: null };
    }
    const entries = decodeHistoryEntries(res.entries);
    if (!entries) throw new OpError("unreadable", t("chat.localUnreadable"));
    const messages = historyEntriesToMsgs(entries, { running: true });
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

  /** Reads recent conversation lines for model context before sending `currentText` (excluding the newest entry itself). */
  async beforeLines(chatId: string, currentText: string, currentEntryId?: string): Promise<BuddyLine[]> {
    const b = this.bridge();
    let rows: Msg[] = this.ephemeralRows(chatId);
    if (b) {
      try {
        const res = await b.chatLogRead(chatId);
        if (res.status === "ok" && res.total > 0) {
          const entries = decodeHistoryEntries(res.entries);
          if (entries) {
            rows = entries
              .filter(isHistoryMessage)
              .map((e) => ({
                id: e.id,
                role: e.by.kind === "member" ? ("assistant" as const) : ("user" as const),
                text: e.what.text,
                ts: e.at / 1000,
              }));
          }
        }
      } catch {
        // Keep ephemeral fallback on unexpected bridge errors.
      }
    }
    let last = rows.length - 1;
    if (currentEntryId) {
      while (last >= 0 && rows[last].id !== currentEntryId) last -= 1;
    } else {
      while (last >= 0 && !(rows[last].role === "user" && rows[last].text === currentText && !this.omitted.has(rows[last].id))) {
        last -= 1;
      }
    }
    const slice = last >= 0 ? rows.slice(0, last) : rows;
    return slice.flatMap((m) =>
      (m.role === "user" || m.role === "assistant") && !m.id.startsWith("seed-") && !this.omitted.has(m.id)
        ? [{ role: m.role, text: m.text }]
        : [],
    );
  }

  /** Appends the owner's message BEFORE calling the model.
   *  Throws `OpError("chat_full", ...)` when the 32 MiB cap is reached (never trims).
   *  Falls back to ephemeral memory with zero disk writes when keychain is unavailable. */
  async appendUser(chatId: string, id: string, text: string, atMs: number): Promise<{ persisted: boolean }> {
    const b = this.bridge();
    if (!b) {
      setLocalChatStorageStatus("unavailable");
      this.pushEphemeral(chatId, { id, role: "user", text, ts: atMs / 1000 });
      return { persisted: false };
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
      return { persisted: true };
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
        return { persisted: false };
      }
      if (code === "keychain") {
        setLocalChatStorageStatus("locked");
        throw new OpError("keychain", t("bai.err.keychainLocked"));
      }
      if (code === "corrupt" || code === "unsupported_version" || code === "unreadable") {
        throw new OpError("unreadable", t("chat.localUnreadable"));
      }
      throw new OpError("unavailable", t("chat.localWriteFailed"));
    }
  }

  /** Appends the assistant's answer ONCE when the turn ends. */
  async appendAnswer(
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

  async deleteChat(chatId: string): Promise<void> {
    this.ephemeral.delete(chatId);
    clearLocalChatFull(chatId);
    const b = this.bridge();
    if (b) {
      await b.chatLogDelete(chatId);
    }
  }
}
