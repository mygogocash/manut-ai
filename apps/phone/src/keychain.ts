// The phone's vault (item 240, docs/ios-design.md, question 2): every Mac this phone paired with, kept in one Keychain
// item that is readable only while the phone is unlocked, only on this device, and only after Face ID or the passcode.
// The Swift plugin keeps the item (src-tauri/vault); this file is everything else, so it is tested here.
//
// The record of each Mac is the desktop's (apps/desktop/src/machines/keys.ts, item 108e, `KeptMachine` and `toRecord`):
// its ids, its relay door token, the passkey's credential and relying party, and K as hex. The page reads the item, imports
// K at once as a key script cannot read back (`importSharedSecret`), and zeroes the bytes. K reaches the item once, at
// pairing (`save`'s second argument). Nothing of a chat, a Mac's state or its name is in the record (`pairedRecord`'s
// rule), and nothing is written to the page's own storage, which the app's web view does not keep anyway.
//
// Every change reads the whole item and writes it back, one change at a time, so two changes at once (a pairing and a
// road the Mac reported) never lose each other's part. An item this build cannot read is never written over: the vault
// says it could not be read, and what a person paired stays as it was.
import { MAX_SPENT, type PairedMac, type PhoneVault, type Road } from "@manut/machine-client";
import { fromBase64Url, fromHex, importSharedSecret, toBase64Url, toHex } from "@manut/remote-channel";

/** One Mac as the item keeps it: the desktop's `KeptMachine`. */
export interface KeptMachine {
  readonly host: string;
  readonly device: string;
  readonly token: string;
  readonly k: string;
  readonly credential: string;
  readonly rpId: string;
  readonly pairedAt: number;
  readonly road?: Road;
}

/** The item's document: the Macs, and the doors of codes already started on this phone (`PhoneVault.spend`). */
export interface KeptDocument {
  readonly v: 1;
  readonly machines: readonly KeptMachine[];
  readonly spent: readonly string[];
}

/** Why the item could not be read or kept: the Swift plugin's codes. `cancelled` is the person closing Face ID. */
export type VaultRefusal = "cancelled" | "locked" | "failed";

export class VaultRefused extends Error {
  constructor(readonly refusal: VaultRefusal) {
    super(`The phone's vault could not be used (${refusal}).`);
    this.name = "VaultRefused";
  }
}

/** The Keychain item, as the Swift plugin offers it. `reason` is the Face ID sheet's words. */
export interface KeychainItem {
  read(reason: string): Promise<string | null>;
  write(document: string): Promise<void>;
  remove(): Promise<void>;
}

function refusalOf(error: unknown): VaultRefusal {
  const code = typeof error === "string" ? error : error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : null;
  return code === "cancelled" || code === "locked" ? code : "failed";
}

/** The plugin's commands (`plugin:manut-vault|...`), allowed by src-tauri/capabilities/default.json and nothing else. */
export function nativeKeychain(): KeychainItem {
  const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) throw new VaultRefused("failed");
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<T>(`plugin:manut-vault|${command}`, args);
    } catch (error) {
      throw new VaultRefused(refusalOf(error));
    }
  };
  return {
    read: async (reason) => (await call<{ document?: string | null }>("read", { reason })).document ?? null,
    write: (document) => call<void>("write", { document }),
    remove: () => call<void>("remove"),
  };
}

/** The item in memory, answering as the plugin does: for tests, and for a browser preview of the app, which has no
 *  Keychain. `refuse` makes the next read answer that refusal, as a person closing Face ID would. */
export function memoryKeychain(text: string | null = null): KeychainItem & { text: string | null; reads: number; writes: number; refuse: VaultRefusal | null } {
  const item = {
    text,
    reads: 0,
    writes: 0,
    refuse: null as VaultRefusal | null,
    read: async (_reason: string) => {
      item.reads += 1;
      const refused = item.refuse;
      item.refuse = null;
      if (refused) throw new VaultRefused(refused);
      return item.text;
    },
    write: async (document: string) => {
      item.writes += 1;
      item.text = document;
    },
    remove: async () => {
      item.text = null;
    },
  };
  return item;
}

const EMPTY: KeptDocument = { v: 1, machines: [], spent: [] };
const HOST = /^[A-Za-z0-9_-]{43}$/;
const DEVICE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const HEX_64 = /^[0-9a-f]{64}$/;

/** The document the item holds, or a refusal for one this build cannot read, which is then left as it is. An entry in
 *  its list that is not a record at all is dropped: it holds nothing to keep, and every change reads each entry's host. */
function readDocument(text: string | null): KeptDocument {
  if (text === null) return EMPTY;
  try {
    const doc = JSON.parse(text) as KeptDocument;
    if (doc && doc.v === 1 && Array.isArray(doc.machines) && Array.isArray(doc.spent)) {
      const machines = (doc.machines as readonly unknown[]).filter((m): m is KeptMachine => typeof m === "object" && m !== null);
      return { ...doc, machines };
    }
  } catch {
    // Read below as a document this build does not know.
  }
  throw new VaultRefused("failed");
}

/** Whether a kept Mac's fields have their forms, so it can be the page's record: the desktop's checks (`toRecord`). */
function wellFormed(kept: KeptMachine): boolean {
  return HOST.test(kept.host) && DEVICE.test(kept.device) && HEX_64.test(kept.k) && HOST.test(kept.token) && typeof kept.credential === "string" && typeof kept.rpId === "string" && Number.isSafeInteger(kept.pairedAt);
}

/** A kept Mac as the page's record, with K as a key that cannot be exported and its bytes zeroed at once, or null for a
 *  record whose fields do not have their forms. Lifted from the desktop's `toRecord` (apps/desktop/src/machines/keys.ts). */
async function toRecord(kept: KeptMachine): Promise<PairedMac | null> {
  if (!wellFormed(kept)) return null;
  const bytes = fromHex(kept.k);
  let k: CryptoKey;
  try {
    k = await importSharedSecret(bytes);
  } finally {
    bytes.fill(0);
  }
  return {
    hostId: kept.host,
    deviceId: kept.device,
    doorToken: fromBase64Url(kept.token),
    k,
    credentialId: fromBase64Url(kept.credential),
    rpId: kept.rpId,
    pairedAt: kept.pairedAt,
    ...(kept.road ? { tailnet: { name: kept.road.name, port: kept.road.port } } : {}),
  };
}

/** The vault the shared client asks for (`PhoneVault`), over the Keychain item. `reason` is the Face ID sheet's words.
 *  `onRefused` hears each refusal to read, so the app can offer to try again when the person closed Face ID, and
 *  `onMachines` hears how many Macs the item keeps after each read and each change, so the app knows when the pages
 *  show the pairing screen with no Mac paired, where Practice mode is offered. */
export function keychainVault(
  item: KeychainItem,
  options: { reason: string; onRefused?: (refusal: VaultRefusal) => void; onMachines?: (count: number) => void },
): PhoneVault {
  const count = (doc: KeptDocument) => options.onMachines?.(doc.machines.filter(wellFormed).length);
  const read = async (): Promise<KeptDocument> => {
    let doc: KeptDocument;
    try {
      doc = readDocument(await item.read(options.reason));
    } catch (error) {
      const refused = error instanceof VaultRefused ? error : new VaultRefused("failed");
      options.onRefused?.(refused.refusal);
      throw refused;
    }
    count(doc);
    return doc;
  };
  // One change at a time: each reads the item as the change before it left it.
  let queue: Promise<unknown> = Promise.resolve();
  const change = <T>(edit: (doc: KeptDocument) => { doc: KeptDocument | null; result: T }): Promise<T> => {
    const run = queue.then(async () => {
      const { doc, result } = edit(await read());
      if (doc) {
        await item.write(JSON.stringify(doc));
        count(doc);
      }
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  };
  const records = async (): Promise<PairedMac[]> => {
    const out: PairedMac[] = [];
    for (const kept of (await read()).machines) {
      const record = await toRecord(kept);
      if (record) out.push(record);
    }
    return out;
  };
  return {
    list: records,
    load: async (hostId) => (await records()).find((m) => !hostId || m.hostId === hostId) ?? null,
    save: (mac, secret) => {
      // K's bytes are the item's to keep; a pairing that did not hand them over keeps nothing.
      if (!secret || secret.length !== 32) return Promise.reject(new Error("no K to keep"));
      const kept: KeptMachine = {
        host: mac.hostId,
        device: mac.deviceId,
        token: toBase64Url(mac.doorToken),
        k: toHex(secret),
        credential: toBase64Url(mac.credentialId),
        rpId: mac.rpId,
        pairedAt: mac.pairedAt,
        ...(mac.tailnet ? { road: { name: mac.tailnet.name, port: mac.tailnet.port } } : {}),
      };
      return change((doc) => ({ doc: { ...doc, machines: [...doc.machines.filter((m) => m.host !== kept.host), kept] }, result: undefined }));
    },
    road: (hostId, road) =>
      change((doc) => {
        if (!doc.machines.some((m) => m.host === hostId)) return { doc: null, result: undefined };
        const machines = doc.machines.map((m) => {
          if (m.host !== hostId) return m;
          const { road: _old, ...rest } = m;
          return road ? { ...rest, road: { name: road.name, port: road.port } } : rest;
        });
        return { doc: { ...doc, machines }, result: undefined };
      }),
    forget: (hostId) =>
      change((doc) => {
        const id = hostId ?? doc.machines[0]?.host;
        if (!id || !doc.machines.some((m) => m.host === id)) return { doc: null, result: undefined };
        return { doc: { ...doc, machines: doc.machines.filter((m) => m.host !== id) }, result: undefined };
      }),
    spend: (doorId) =>
      change((doc) => {
        if (doc.spent.includes(doorId)) return { doc: null, result: false };
        return { doc: { ...doc, spent: [...doc.spent, doorId].slice(-MAX_SPENT) }, result: true };
      }),
  };
}
