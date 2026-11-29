/// The browser page's vault: one record per machine in the existing manut-mac database. Only pairing material and proved
/// roads persist. K is non-extractable; chats and machine state live in memory only. Legacy mac records migrate on the
/// first list. The record's shape, its check and its projection are the shared client package's
/// (`@manut/machine-client`, `src/vault.ts`), which the desktop's own vault uses too.
import { MAX_SPENT, type PairedMac, type PhoneVault, isPaired, pairedRecord } from "@manut/machine-client";

export { type PairedMac, type PhoneVault, type Road, MAX_SPENT, memoryVault } from "@manut/machine-client";

const DB = "manut-mac";
const STORE = "kept";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb"));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("indexeddb"));
    tx.onerror = () => reject(tx.error ?? new Error("indexeddb"));
  });
}

/// The phone's own vault, in this origin's IndexedDB. Every call opens the database afresh and closes it, so nothing
/// holds it open while the app sits in the background.
export function indexedDbVault(factory: IDBFactory = indexedDB): PhoneVault {
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = factory.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("indexeddb"));
      req.onblocked = () => reject(new Error("indexeddb blocked"));
    });
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> => {
    const db = await open();
    try {
      const tx = db.transaction(STORE, mode);
      const finished = done(tx);
      const result = await work(tx.objectStore(STORE));
      await finished;
      return result;
    } finally {
      db.close();
    }
  };
  return {
    // Migration and all collection writes use the existing store, so an installed browser keeps its pairing.
    list: () => run("readwrite", async (store) => {
      const old: unknown = await request(store.get("mac"));
      if (isPaired(old)) {
        if (!(await request(store.get(`machine:${old.hostId}`)))) await request(store.put(pairedRecord(old), `machine:${old.hostId}`));
        await request(store.delete("mac"));
      }
      const keys = await request(store.getAllKeys());
      const values = await Promise.all(keys.map((key) => request(store.get(key))));
      return values.filter((value, i): value is PairedMac => String(keys[i]).startsWith("machine:") && isPaired(value));
    }),
    load: async (hostId) => {
      const records = await indexedDbVault(factory).list();
      return records.find((m) => !hostId || m.hostId === hostId) ?? null;
    },
    save: (mac) => run("readwrite", async (store) => {
      await request(store.put(pairedRecord(mac), `machine:${mac.hostId}`));
      const old: unknown = await request(store.get("mac"));
      if (isPaired(old) && old.hostId === mac.hostId) await request(store.delete("mac"));
    }),
    road: (hostId, road) => run("readwrite", async (store) => {
      const mac: unknown = await request(store.get(`machine:${hostId}`));
      if (!isPaired(mac)) return;
      const { tailnet: _old, ...rest } = mac;
      await request(store.put(pairedRecord(road ? { ...rest, tailnet: road } : rest), `machine:${hostId}`));
    }),
    forget: async (hostId) => {
      const id = hostId ?? (await indexedDbVault(factory).load())?.hostId;
      if (!id) return;
      await run("readwrite", async (store) => {
        await request(store.delete(`machine:${id}`));
        const old: unknown = await request(store.get("mac"));
        if (isPaired(old) && old.hostId === id) await request(store.delete("mac"));
      });
    },
    // One read-write transaction: two tabs starting the same code at once are serialised by IndexedDB, so only one wins.
    spend: (doorId) => run("readwrite", async (store) => {
      const kept: unknown = await request(store.get("spent"));
      const spent = Array.isArray(kept) ? kept.filter((x): x is string => typeof x === "string") : [];
      if (spent.includes(doorId)) return false;
      await request(store.put([...spent, doorId].slice(-MAX_SPENT), "spent"));
      return true;
    }),
  };
}
