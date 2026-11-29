// What the desktop keeps for reaching other machines, and how the page holds it (item 108e, docs/multi-machine.md,
// part 12).
//
// One keychain item (service `xyz.manut.desktop.api`, account `machines`), read and written only by the shell's
// `machine_keys.rs`, holds each machine this desktop paired with: its ids, its relay door token, K, and a passkey's key
// that only the shell ever holds. The browser page keeps the same record in IndexedDB; the desktop's page keeps nothing
// of it in any storage. It reads the item, imports K at once as a key script cannot read back (`importSharedSecret`, as
// the Mac's own `RemoteVault` does with each phone's K), and hands K to the shell once, at pairing, to be kept.
//
// `Keyring` is the shell's commands (src/lib.rs `machine_*`); tests hand in `memoryMachineKeyring`, a stand-in keychain
// that answers as the shell does (a machine added only inside a pairing window and only with the key made in it, no private
// key in the page's read), so what the page does with the item is tested without one.
import { type PairedMac, type PhoneVault, type Road } from "@manut/machine-client";
import { fromBase64Url, fromHex, importSharedSecret, toBase64Url, toHex } from "@manut/remote-channel";

/** One machine as the page is given it. K and the door token are in it because the page runs the channel with them; the
 *  passkey's key and the relying party's origin are not: the shell holds them. */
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

export interface KeyDoc {
  readonly v: 1;
  readonly machines: readonly KeptMachine[];
}

/** What the page asks to make a passkey: the relying party as the machine names it, the machine's 32-byte challenge as
 *  base64url, and the words the sheet shows. */
export interface MakeRequest {
  readonly rpId: string;
  readonly origin: string;
  readonly challenge: string;
  readonly reason: string;
}

/** A passkey's creation as `navigator.credentials.create()` returns it, each part as base64url. */
export interface MadePasskey {
  readonly credentialId: string;
  readonly clientDataJSON: string;
  readonly authenticatorData: string;
}

export interface SignRequest {
  readonly credential: string;
  readonly rpId: string;
  readonly challenge: string;
  readonly reason: string;
}

/** A passkey's answer as `navigator.credentials.get()` returns it, each part as base64url. */
export interface SignedPasskey extends MadePasskey {
  readonly signature: string;
}

/** A machine as the page hands it to be kept, once the machine said it is paired. */
export interface MachineIn {
  readonly host: string;
  readonly device: string;
  readonly token: string;
  readonly k: string;
  readonly credential: string;
  readonly rpId: string;
  readonly pairedAt: number;
  readonly road?: Road;
}

/** The shell's commands for the `machines` item. */
export interface Keyring {
  /** Every machine, K and the door token included, and never the passkey's key; null when none is kept. */
  read(): Promise<KeyDoc | null>;
  /** Opens (at most five minutes) or closes the shell's window for pairing one machine. */
  setPairing(open: boolean): Promise<void>;
  /** The shell makes a key after the person's own unlock, only inside an open window, and answers as a creation does. */
  makePasskey(request: MakeRequest): Promise<MadePasskey>;
  /** Keeps a machine with the key made in the window, spending it. */
  add(machine: MachineIn): Promise<void>;
  /** The shell signs a 32-byte challenge after the person's own unlock, and answers as `get()` does. */
  signPasskey(request: SignRequest): Promise<SignedPasskey>;
  setRoad(host: string, road: Road | null): Promise<void>;
  remove(host: string): Promise<void>;
  /** Marks a code's door as started and says whether it was new. */
  spend(door: string): Promise<boolean>;
}

const inShell = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inShell()) throw new Error("unavailable");
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/** The document the shell gave, when it is one this build reads; the shell has already checked every field. */
export function readKeyDoc(text: string | null): KeyDoc | null {
  if (!text) return null;
  try {
    const doc = JSON.parse(text) as KeyDoc;
    return doc && doc.v === 1 && Array.isArray(doc.machines) ? doc : null;
  } catch {
    return null;
  }
}

/** The `machines` keychain item and the shell's pairing window and key, through src-tauri/src/machine_keys.rs. Outside
 *  the desktop app every call fails, and the page keeps nothing. */
export function shellKeyring(): Keyring {
  return {
    read: async () => readKeyDoc(await invoke<string | null>("machine_keys_read")),
    setPairing: (open) => invoke<void>("machine_pairing", { open }),
    makePasskey: (request) => invoke<MadePasskey>("machine_passkey_make", { request }),
    add: (machine) => invoke<void>("machine_keys_add", { machine }),
    signPasskey: (request) => invoke<SignedPasskey>("machine_passkey_sign", { request }),
    setRoad: (host, road) => invoke<void>("machine_keys_road", { host, road }),
    remove: (host) => invoke<void>("machine_keys_remove", { host }),
    spend: (door) => invoke<boolean>("machine_keys_spend", { door }),
  };
}

const HOST = /^[A-Za-z0-9_-]{43}$/;
const DEVICE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const HEX_64 = /^[0-9a-f]{64}$/;

/** A kept machine as the page's record, with K as a key that cannot be exported and its bytes zeroed at once, or null for
 *  a record whose fields do not have their forms (the shell checks them too; this is the page's own check). */
async function toRecord(kept: KeptMachine): Promise<PairedMac | null> {
  if (!HOST.test(kept.host) || !DEVICE.test(kept.device) || !HEX_64.test(kept.k) || !HOST.test(kept.token) || typeof kept.credential !== "string" || typeof kept.rpId !== "string" || !Number.isSafeInteger(kept.pairedAt)) return null;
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

/** The desktop's vault: the shell's keychain item, through the keyring. Every method is the vault the shared client
 *  asks for (`PhoneVault`); K goes to the shell once, at pairing (`save`'s second argument), and comes back only as bytes
 *  imported at once as a key. Nothing is written to the page's storage. */
export function keychainVault(keyring: Keyring): PhoneVault {
  const records = async (): Promise<PairedMac[]> => {
    const doc = await keyring.read();
    const out: PairedMac[] = [];
    for (const kept of doc?.machines ?? []) {
      const record = await toRecord(kept);
      if (record) out.push(record);
    }
    return out;
  };
  return {
    list: records,
    load: async (hostId) => (await records()).find((m) => !hostId || m.hostId === hostId) ?? null,
    save: async (mac, secret) => {
      // K's bytes are the shell's to keep; a pairing that did not hand them over keeps nothing.
      if (!secret || secret.length !== 32) throw new Error("no K to keep");
      await keyring.add({
        host: mac.hostId,
        device: mac.deviceId,
        token: toBase64Url(mac.doorToken),
        k: toHex(secret),
        credential: toBase64Url(mac.credentialId),
        rpId: mac.rpId,
        pairedAt: mac.pairedAt,
        ...(mac.tailnet ? { road: { name: mac.tailnet.name, port: mac.tailnet.port } } : {}),
      });
    },
    road: (hostId, road) => keyring.setRoad(hostId, road ? { name: road.name, port: road.port } : null),
    forget: async (hostId) => {
      const id = hostId ?? (await keyring.read())?.machines[0]?.host;
      if (id) await keyring.remove(id);
    },
    spend: (doorId) => keyring.spend(doorId),
  };
}

/** The Rust side's refusal to sign or make a key, as a word: the person closed the sheet, there is no way to ask, or the
 *  shell refused. */
export function refusalOf(error: unknown): "cancelled" | "failed" {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  return text === "cancelled" ? "cancelled" : "failed";
}

/** The keychain's own, in memory, for tests and the browser preview, which has no keychain. It keeps the item as the
 *  shell would (`doc()`, the passkey's key included) and answers as the shell does: the page's read has no key, a machine
 *  is added only inside an open window and only with the key made in it, a passkey is made and signed only after the
 *  stand-in person said yes (`person`), and a challenge that is not 32 bytes is refused. */
export function memoryMachineKeyring(options: { person?: () => Promise<boolean> | boolean } = {}): Keyring & {
  doc(): { machines: (KeptMachine & { key: string })[]; spent: string[] };
  readonly window: { open: boolean };
  readonly made: string[];
  readonly signed: SignRequest[];
} {
  const machines: (KeptMachine & { key: string })[] = [];
  const spent: string[] = [];
  const window = { open: false };
  const made: string[] = [];
  const signed: SignRequest[] = [];
  let pending: { credential: string; rpId: string; key: string } | null = null;
  const person = options.person ?? (() => true);
  return {
    doc: () => ({ machines: machines.map((m) => ({ ...m })), spent: [...spent] }),
    window,
    made,
    signed,
    read: async () => (machines.length ? { v: 1, machines: machines.map(({ key: _key, ...rest }) => ({ ...rest })) } : null),
    setPairing: async (open) => {
      window.open = open;
      pending = null;
    },
    makePasskey: async (request) => {
      if (!window.open) throw new Error("no_pairing");
      if (fromBase64Url(request.challenge).length !== 32) throw new Error("invalid");
      if (!(await person())) throw new Error("cancelled");
      const credential = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      pending = { credential, rpId: request.rpId, key: toBase64Url(crypto.getRandomValues(new Uint8Array(32))) };
      made.push(credential);
      return { credentialId: credential, clientDataJSON: toBase64Url(new TextEncoder().encode(JSON.stringify({ type: "webauthn.create", origin: request.origin }))), authenticatorData: toBase64Url(new Uint8Array(164)) };
    },
    add: async (machine) => {
      const held = pending;
      const open = window.open;
      window.open = false;
      pending = null;
      if (!open || !held || held.credential !== machine.credential || held.rpId !== machine.rpId) throw new Error("no_pairing");
      if (machines.some((m) => m.host === machine.host)) throw new Error("exists");
      machines.push({ ...machine, key: held.key });
    },
    signPasskey: async (request) => {
      const machine = machines.find((m) => m.credential === request.credential);
      if (!machine) throw new Error("not_found");
      if (machine.rpId !== request.rpId) throw new Error("wrong_rp");
      if (fromBase64Url(request.challenge).length !== 32) throw new Error("invalid");
      if (!(await person())) throw new Error("cancelled");
      signed.push(request);
      return { credentialId: request.credential, clientDataJSON: "", authenticatorData: "", signature: "" };
    },
    setRoad: async (host, road) => {
      const at = machines.findIndex((m) => m.host === host);
      if (at === -1) throw new Error("not_found");
      const { road: _old, ...rest } = machines[at]!;
      machines[at] = road ? { ...rest, road } : rest;
    },
    remove: async (host) => {
      const at = machines.findIndex((m) => m.host === host);
      if (at !== -1) machines.splice(at, 1);
    },
    spend: async (door) => {
      if (spent.includes(door)) return false;
      spent.push(door);
      return true;
    },
  };
}
