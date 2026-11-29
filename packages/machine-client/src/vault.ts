/// What a client keeps for one paired machine, and the vault that keeps it (item 108d for the browser page, 108e for the
/// desktop). Only pairing material and proved roads persist. K is a key that cannot be exported; chats and machine state
/// live in memory only. The browser keeps its records in IndexedDB (apps/web/src/app/mac/vault.ts); the desktop keeps
/// them in its own keychain item, through the shell (apps/desktop/src/machines/keys.ts), and never in the page's storage.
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
  /// Keeps one machine's record. `secret` is K's bytes, handed over once at pairing for a vault that keeps K outside the
  /// page (the desktop's keychain item); the caller zeroes them as soon as `save` returns, and a vault that keeps K as a
  /// key (`mac.k`) ignores them.
  save(mac: PairedMac, secret?: Uint8Array): Promise<void>;
  road(hostId: string, road: Road | null): Promise<void>;
  forget(hostId?: string): Promise<void>;
  /// Marks a code's door as started on this phone, and says whether it was new. False means it was started before, so
  /// the code is spent here.
  spend(doorId: string): Promise<boolean>;
}

/// How many spent doors are kept. A code lasts two minutes on the Mac, so a few are plenty.
export const MAX_SPENT = 32;

/// Whether `value` is a record this build can use: the pairing fields in their forms, and K as a key that cannot be exported.
export function isPaired(value: unknown): value is PairedMac {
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

/// One explicit projection is used by every vault. No chat, state, name or request can enter a record.
export function pairedRecord(mac: PairedMac): PairedMac {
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
    save: async (mac) => { kept.set(mac.hostId, pairedRecord(mac)); },
    road: async (hostId, road) => {
      const mac = kept.get(hostId);
      if (!mac) return;
      const { tailnet: _old, ...rest } = mac;
      kept.set(hostId, pairedRecord(road ? { ...rest, tailnet: road } : rest));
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
