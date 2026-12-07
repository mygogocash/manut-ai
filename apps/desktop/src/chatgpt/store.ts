// Where the chats brought over from ChatGPT are kept (item 311): on this Mac, in the app's own IndexedDB, and nowhere else.
// History's other chats live in the runtime (Practice's in memory, a Connected shop's on Manut's server); putting a ChatGPT export
// there would upload it, which the import promises it never does. So the chats stay in the webview's storage on this computer,
// as the drafts and the row marks do in its localStorage, which is too small for an export of thousands of chats.
//
// Two stores: `heads`, one small record per chat (its title, times, last line and length), which History reads all of to list
// and search; and `chats`, each chat's messages, read only when the person opens one. Both are keyed by the export's own
// conversation id, so importing the same file again writes over the same records and adds nothing.
import { useSyncExternalStore } from "react";
import { previewOf, type ImportedChat } from "./conversation";

/** One chat as History lists and searches it. */
export interface ChatHead {
  id: string;
  title: string;
  created: number;
  updated: number;
  /** its last message, on one line */
  preview: string;
  /** how many messages it has */
  count: number;
  /** a fingerprint of the kept messages, so a re-import that picked another branch of a chat (same times, same count) still reads as changed;
   *  absent on a head written before 311b */
  sig?: string;
}

export interface ChatStore {
  heads(): Promise<ChatHead[]>;
  get(id: string): Promise<ImportedChat | null>;
  /** Adds or replaces each chat, by its id. */
  put(chats: readonly ImportedChat[]): Promise<void>;
  /** Removes each chat, head and messages together, by its id (item 311b). An id that is not there is not an error. */
  remove(ids: readonly string[]): Promise<void>;
}

/** FNV-1a over every kept message's role and text: cheap, and only run when a chat is written. */
export function sigOf(c: ImportedChat): string {
  let h = 0x811c9dc5;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 0xff, 0x01000193);
  };
  for (const m of c.messages) {
    mix(m.role);
    mix(m.text);
  }
  return (h >>> 0).toString(36);
}

export const headOf = (c: ImportedChat): ChatHead => ({ id: c.id, title: c.title, created: c.created, updated: c.updated, preview: previewOf(c), count: c.messages.length, sig: sigOf(c) });

/** A store held in memory: the tests', and the page's where IndexedDB is not there. */
export function memoryChatStore(): ChatStore {
  const chats = new Map<string, ImportedChat>();
  return {
    heads: async () => [...chats.values()].map(headOf),
    get: async (id) => chats.get(id) ?? null,
    put: async (list) => {
      for (const c of list) chats.set(c.id, c);
    },
    remove: async (ids) => {
      for (const id of ids) chats.delete(id);
    },
  };
}

const DB = "manut-chatgpt";
const HEADS = "heads";
const CHATS = "chats";

const done = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb"));
  });

const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexeddb"));
    tx.onabort = () => reject(tx.error ?? new Error("indexeddb"));
  });

/** The store in this webview's IndexedDB. The database is opened once, on the first call. */
export function idbChatStore(idb: IDBFactory = indexedDB, name = DB): ChatStore {
  let opened: Promise<IDBDatabase> | null = null;
  const db = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(name, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(HEADS, { keyPath: "id" });
        req.result.createObjectStore(CHATS, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opened = null;
        reject(req.error ?? new Error("indexeddb"));
      };
    }));
  return {
    heads: async () => (await done((await db()).transaction(HEADS).objectStore(HEADS).getAll())) as ChatHead[],
    get: async (id) => ((await done((await db()).transaction(CHATS).objectStore(CHATS).get(id))) as ImportedChat | undefined) ?? null,
    put: async (list) => {
      const tx = (await db()).transaction([HEADS, CHATS], "readwrite");
      const heads = tx.objectStore(HEADS);
      const chats = tx.objectStore(CHATS);
      for (const c of list) {
        heads.put(headOf(c));
        chats.put(c);
      }
      await finished(tx);
    },
    // One transaction for both stores: a chat is never left with a head and no messages, or messages and no head.
    remove: async (ids) => {
      const tx = (await db()).transaction([HEADS, CHATS], "readwrite");
      for (const id of ids) {
        tx.objectStore(HEADS).delete(id);
        tx.objectStore(CHATS).delete(id);
      }
      await finished(tx);
    },
  };
}

// ---- the heads the app shows ----------------------------------------------------------------------------------------------

let store: ChatStore | null = null;
/** newest first */
let heads: readonly ChatHead[] = [];
let loading: Promise<void> | null = null;
/** Which read of the heads is the latest: a read that finishes after a newer one began (an import and a removal close together)
 *  must not put its older list back. */
let readGen = 0;
const listeners = new Set<() => void>();

export function chatStore(): ChatStore {
  return (store ??= typeof indexedDB === "undefined" ? memoryChatStore() : idbChatStore());
}

/** Reads the heads again (after an import), newest first, and tells History. A store that cannot be read leaves the list as it was. */
export function reloadHeads(): Promise<void> {
  const gen = ++readGen;
  loading = chatStore()
    .heads()
    .then(
      (list) => {
        if (gen !== readGen) return;
        heads = [...list].sort((a, b) => b.updated - a.updated);
        for (const fn of listeners) fn();
      },
      () => undefined,
    );
  return loading;
}

/** Removes the chats from this Mac (item 311b), then reads the heads again. Resolves true once the store confirmed the removal; on a
 *  failure the store is as it was (one transaction) and the list is read again so it shows what is really kept, and it resolves
 *  false for the caller to say so. */
export async function removeChats(ids: readonly string[]): Promise<boolean> {
  try {
    await chatStore().remove(ids);
  } catch {
    await reloadHeads();
    return false;
  }
  // The removal is committed, so History must not show these chats even when the read below fails: older reads are invalidated and the
  // cached list is published without them first.
  readGen++;
  const gone = new Set(ids);
  heads = heads.filter((h) => !gone.has(h.id));
  for (const fn of listeners) fn();
  await reloadHeads();
  return true;
}

/** The chats brought over, newest first, as last read. */
export const chatgptHeadsNow = (): readonly ChatHead[] => heads;

/** The chats brought over, newest first; the first page that asks reads them. */
export function useChatgptHeads(): readonly ChatHead[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      if (!loading) void reloadHeads();
      return () => {
        listeners.delete(fn);
      };
    },
    chatgptHeadsNow,
    chatgptHeadsNow,
  );
}

/** Tests: another store, and nothing read yet. */
export function setChatStoreForTests(next: ChatStore | null): void {
  store = next;
  heads = [];
  loading = null;
  readGen++;
}
