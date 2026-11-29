/// One record per machine in the existing manut-mac database. Only pairing material and proved roads persist.
/// K is non-extractable; chats and machine state live in memory only. Legacy mac records migrate on the first list.
export interface PairedMac {
  readonly hostId: string;
  readonly deviceId: string;
  /// The relay door token, 32 bytes.
  readonly doorToken: Uint8Array;
  /// K, as a key that cannot be exported.
  readonly k: CryptoKey;
  readonly credentialId: Uint8Array;
  /// The passkey's relying party: this page's host when it paired.
  readonly rpId: string;
  readonly pairedAt: number;
  /// The Mac's own door over the person's tailnet, when the Mac said it has one (item 78f-2c).
  readonly tailnet?: Road;
}

/// The Mac's door over the person's tailnet: its name (`mac.tail1234.ts.net`) and port.
export interface Road {
  readonly name: string;
  readonly port: number;
}

export interface PhoneVault {
  list(): Promise<PairedMac[]>;
  load(hostId?: string): Promise<PairedMac | null>;
  save(mac: PairedMac): Promise<void>;
  road(hostId: string, road: Road | null): Promise<void>;
  forget(hostId?: string): Promise<void>;
  /// Marks a code's door as started on this phone, and says whether it was new. False means it was started before, so
  /// the code is spent here.
  spend(doorId: string): Promise<boolean>;
}

/// How many spent doors are kept. A code lasts two minutes on the Mac, so a few are plenty.
export const MAX_SPENT = 32;

const DB = "manut-mac";
const STORE = "kept";

function isPaired(value: unknown): value is PairedMac {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.hostId === "string" &&
    typeof v.deviceId === "string" &&
    v.doorToken instanceof Uint8Array &&
    v.doorToken.length === 32 &&
    typeof CryptoKey !== "undefined" &&
    v.k instanceof CryptoKey &&
    !v.k.extractable &&
    v.credentialId instanceof Uint8Array &&
    typeof v.rpId === "string" &&
    typeof v.pairedAt === "number"
  );
}

/// One explicit projection is used by both vaults. No chat, state, name or request can enter a record.
function record(mac: PairedMac): PairedMac {
  if (mac.k.extractable) throw new Error("K must not be extractable");
  return { hostId: mac.hostId, deviceId: mac.deviceId, doorToken: mac.doorToken, k: mac.k,
    credentialId: mac.credentialId, rpId: mac.rpId, pairedAt: mac.pairedAt,
    ...(mac.tailnet ? { tailnet: { name: mac.tailnet.name, port: mac.tailnet.port } } : {}) };
}

/// In memory only: for tests, and for practice mode, whose pretend Mac is forgotten when the page reloads.
export function memoryVault(): PhoneVault & { readonly spent: readonly string[] } {
  const kept = new Map<string, PairedMac>();
  const spent: string[] = [];
  return {
    spent,
    list: async () => [...kept.values()],
    load: async (hostId) => hostId ? kept.get(hostId) ?? null : [...kept.values()][0] ?? null,
    save: async (mac) => { kept.set(mac.hostId, record(mac)); },
    road: async (hostId, road) => {
      const mac = kept.get(hostId);
      if (!mac) return;
      const { tailnet: _old, ...rest } = mac;
      kept.set(hostId, record(road ? { ...rest, tailnet: road } : rest));
    },
    forget: async (hostId) => {
      const id = hostId ?? [...kept.keys()][0];
      if (id) kept.delete(id);
    },
    spend: async (doorId) => {
      if (spent.includes(doorId)) return false;
      spent.push(doorId);
      if (spent.length > MAX_SPENT) spent.splice(0, spent.length - MAX_SPENT);
      return true;
    },
  };
}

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
        if (!(await request(store.get(`machine:${old.hostId}`)))) await request(store.put(record(old), `machine:${old.hostId}`));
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
      await request(store.put(record(mac), `machine:${mac.hostId}`));
      const old: unknown = await request(store.get("mac"));
      if (isPaired(old) && old.hostId === mac.hostId) await request(store.delete("mac"));
    }),
    road: (hostId, road) => run("readwrite", async (store) => {
      const mac: unknown = await request(store.get(`machine:${hostId}`));
      if (!isPaired(mac)) return;
      const { tailnet: _old, ...rest } = mac;
      await request(store.put(record(road ? { ...rest, tailnet: road } : rest), `machine:${hostId}`));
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
