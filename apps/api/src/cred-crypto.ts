/// Broker-only credential cryptography. AES-GCM with a per-secret random IV;
/// the key itself lives in the operator secret store, never in code, logs,
/// or model context. Pure functions over explicit keys so rotation fallback
/// qualifies without touching a live store.

export type SealedSecret = {
  keyTag: string;
  iv: string;
  data: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));

type KeyEntry = { key: CryptoKey; tag: string };

/// Bounded cache of imported AES-GCM keys and their 12-hex tags so sealing,
/// opening, and vault resealing skip repeated key imports and SHA-256 digests.
const keyCache = new Map<string, Promise<KeyEntry>>();
const MAX_KEY_CACHE = 8;

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("key");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function unbase64(input: string): Uint8Array {
  const binary = atob(input);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function keyEntry(hex: string): Promise<KeyEntry> {
  // Validate key shape before touching the cache so malformed inputs never evict valid entries.
  const raw = hexToBytes(hex);
  const cacheKey = hex.toLowerCase();
  const existing = keyCache.get(cacheKey);
  if (existing) return existing;
  if (keyCache.size >= MAX_KEY_CACHE) {
    const oldest = keyCache.keys().next().value;
    if (oldest !== undefined) keyCache.delete(oldest);
  }
  const pending = Promise.all([
    crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
    crypto.subtle.digest("SHA-256", raw),
  ]).then(([key, digest]) => {
    let tag = "";
    for (const byte of new Uint8Array(digest, 0, 6)) tag += HEX[byte]!;
    return { key, tag };
  }).catch((error) => {
    if (keyCache.get(cacheKey) === pending) keyCache.delete(cacheKey);
    throw error;
  });
  keyCache.set(cacheKey, pending);
  return pending;
}

export async function keyTag(hex: string): Promise<string> {
  return (await keyEntry(hex)).tag;
}

export async function sealSecret(plaintext: string, hex: string): Promise<SealedSecret> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const { key, tag } = await keyEntry(hex);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  return { keyTag: tag, iv: base64(iv), data: base64(new Uint8Array(ciphertext)) };
}

/// Decrypts with whichever configured key matches the seal's tag: current
/// first, then the previous one after a rotation. A setting that is missing
/// or not a key matches nothing, so a current key set wrongly never keeps the
/// previous one from opening what it sealed (item 109a). An unknown tag fails
/// closed without attempting decryption.
export async function openSecret(
  sealed: SealedSecret,
  currentHex: string,
  previousHex?: string,
): Promise<string> {
  const entryOf = (hex: string) => keyEntry(hex).catch(() => null);
  let matched: KeyEntry | null = null;
  const current = await entryOf(currentHex);
  if (current && sealed.keyTag === current.tag) matched = current;
  else if (previousHex) {
    const previous = await entryOf(previousHex);
    if (previous && sealed.keyTag === previous.tag) matched = previous;
  }
  if (!matched) throw new Error("key");
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unbase64(sealed.iv) },
      matched.key,
      unbase64(sealed.data),
    );
    return decoder.decode(plaintext);
  } catch {
    throw new Error("decrypt");
  }
}
