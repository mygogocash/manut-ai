import { base64UrlDecode } from "./auth";

/// An encrypted Web Push payload (RFC 8291, "Message Encryption for Web Push", with RFC 8188's `aes128gcm` coding), for
/// the workspace's pushes (item 349, workspace-push.ts).
///
/// The relay's pushes carry nothing at all (web-push.ts), which is right while there is only one thing a push can mean.
/// Since item 349 a browser can be woken for two reasons, its Mac or its workspace, and one browser holds one push
/// subscription for both, so its service worker cannot tell them apart from an empty push. A workspace push therefore
/// carries a marker and one count, `{"v":1,"k":"workspace","n":3}`, and nothing else (workspace-push.ts builds it), and
/// RFC 8291 makes even that unreadable to the push service: only the browser that subscribed holds the key to open it.
///
/// The steps are the RFC's section 3.4, with WebCrypto's HKDF in place of its HMAC chain (HKDF-Extract then -Expand
/// with one block is exactly that chain):
/// 1. a fresh ECDH key pair for this one message, and the shared secret with the browser's key (`p256dh`);
/// 2. `IKM = HKDF(salt = auth secret, ikm = shared secret, info = "WebPush: info\0" || ua_public || as_public, 32)`;
/// 3. a fresh 16-byte salt, `CEK = HKDF(salt, IKM, "Content-Encoding: aes128gcm\0", 16)` and
///    `NONCE = HKDF(salt, IKM, "Content-Encoding: nonce\0", 12)`;
/// 4. one record: the plaintext, the last-record delimiter 0x02, sealed with AES-128-GCM;
/// 5. the body: salt, record size (4096, big-endian), key id length 65, our public key, then the record.
///
/// Nothing here logs a key or a payload.

/// The browser's subscription keys as `PushSubscription.toJSON()` gives them: `p256dh`, base64url of its 65-byte P-256
/// point, and `auth`, base64url of its 16-byte secret.
export type PushKeys = { readonly p256dh: string; readonly auth: string };

const RECORD_SIZE = 4096;
/// The most a payload may be: one record, less the delimiter and AES-GCM's 16-byte tag. A workspace payload is some 30.
const MAX_PLAINTEXT = RECORD_SIZE - 17;
/// Strict byte cap matching the service worker parser (apps/web/src/app/swPush.ts) so no customer text, approval body,
/// workspace name, or URL can ever be sealed into a Web Push body.
export const MAX_MINIMAL_PAYLOAD_BYTES = 64;
const MAX_WORKSPACE_PUSH_COUNT = 99;

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

/// Validates `plaintext` and returns the canonical bytes to seal: empty bytes for a relay nudge, or canonical
/// `{"v":1,"k":"workspace","n":<1..99>}` bytes reconstructed from the validated fields so duplicate JSON keys such as
/// `{"v":1,"k":"workspace","n":"private text","n":1}` can never slip private text past `JSON.parse` (RT-11, UX X03 #1127).
function canonicalMinimalPushPayload(plaintext: Uint8Array): Uint8Array | null {
  if (plaintext.byteLength === 0) return plaintext;
  if (plaintext.byteLength > MAX_MINIMAL_PAYLOAD_BYTES) return null;
  let text: string;
  try {
    text = decoder.decode(plaintext);
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(",") !== "k,n,v" || record.v !== 1 || record.k !== "workspace") return null;
  const count = record.n;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_WORKSPACE_PUSH_COUNT) return null;
  const canonical = JSON.stringify({ v: 1, k: "workspace", n: count });
  // Reject non-canonical encodings (including duplicate properties that JSON.parse silently overwrites).
  if (text !== canonical) return null;
  return encoder.encode(canonical);
}

/// Checks that `plaintext` is either an empty relay nudge or the exact canonical count-only workspace payload
/// `{"v":1,"k":"workspace","n":<1..99>}` with no extra properties, duplicate keys, or free-form text (RT-11, UX X03 #1127).
export function isMinimalPushPayload(plaintext: Uint8Array): boolean {
  return canonicalMinimalPushPayload(plaintext) !== null;
}

/// Builds the canonical minimal UTF-8 workspace push payload carrying only the schema version, marker, and clamped count.
export function encodeWorkspacePushPayload(count: number): Uint8Array {
  const safe = Number.isFinite(count) ? Math.trunc(count) : 1;
  const clamped = Math.max(1, Math.min(MAX_WORKSPACE_PUSH_COUNT, safe));
  return encoder.encode(JSON.stringify({ v: 1, k: "workspace", n: clamped }));
}

/// Whether `value` holds subscription keys of the right shape: a 65-byte uncompressed point and a 16-byte secret, in
/// base64url without padding.
export function pushKeysOk(value: unknown): value is PushKeys {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { p256dh, auth } = value as Record<string, unknown>;
  if (typeof p256dh !== "string" || typeof auth !== "string") return false;
  if (!/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return false;
  try {
    const point = base64UrlDecode(p256dh);
    return point.byteLength === 65 && point[0] === 0x04 && base64UrlDecode(auth).byteLength === 16;
  } catch {
    return false;
  }
}

const encoder = new TextEncoder();
const WEBPUSH_INFO_PREFIX = encoder.encode("WebPush: info\0");
const CONTENT_CEK_INFO = encoder.encode("Content-Encoding: aes128gcm\0");
const CONTENT_NONCE_INFO = encoder.encode("Content-Encoding: nonce\0");

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/// WebCrypto's types want an `ArrayBuffer`-backed view; every array here is one, and this says so once.
function bytes(view: Uint8Array): Uint8Array<ArrayBuffer> {
  return view as Uint8Array<ArrayBuffer>;
}

/// ECDH's derive parameters. WebCrypto names the other side's key `public`, which the Workers types spell `$public` since
/// `public` is a reserved word in their generator; the runtime reads the standard name, so the object is made with it.
export function ecdh(other: CryptoKey): SubtleCryptoDeriveKeyAlgorithm {
  return { name: "ECDH", public: other } as unknown as SubtleCryptoDeriveKeyAlgorithm;
}

/// HKDF-SHA-256 of `length` bytes.
export async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", bytes(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: bytes(salt), info: bytes(info) }, key,
    length * 8);
  return new Uint8Array(bits);
}

/// The content key and nonce for one message, from the shared secret, both public keys, the auth secret and the salt.
/// Exported so the tests can open what `encryptPayload` sealed, as a browser does, with the browser's own private key.
export async function contentKeys(sharedSecret: Uint8Array, auth: Uint8Array, uaPublic: Uint8Array, asPublic: Uint8Array,
  salt: Uint8Array): Promise<{ cek: Uint8Array; nonce: Uint8Array }> {
  const ikm = await hkdf(auth, sharedSecret, concat(WEBPUSH_INFO_PREFIX, uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, CONTENT_CEK_INFO, 16);
  const nonce = await hkdf(salt, ikm, CONTENT_NONCE_INFO, 12);
  return { cek, nonce };
}

/// `plaintext` sealed for the browser whose keys are `keys`, as the body of one `aes128gcm` push, or null when the keys
/// cannot be used, the plaintext is not a minimal count-only nudge, or it is too long for one record.
export async function encryptPayload(keys: PushKeys, plaintext: Uint8Array): Promise<Uint8Array | null> {
  if (!pushKeysOk(keys) || plaintext.byteLength > MAX_PLAINTEXT) return null;
  const canonical = canonicalMinimalPushPayload(plaintext);
  if (canonical === null) return null;
  try {
    const uaPublic = base64UrlDecode(keys.p256dh);
    const auth = base64UrlDecode(keys.auth);
    const browser = await crypto.subtle.importKey("raw", bytes(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const ours = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", ours.publicKey)) as ArrayBuffer);
    const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh(browser), ours.privateKey, 256));
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const { cek, nonce } = await contentKeys(shared, auth, uaPublic, asPublic, salt);
    const key = await crypto.subtle.importKey("raw", bytes(cek), "AES-GCM", false, ["encrypt"]);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: bytes(nonce) }, key,
      bytes(concat(canonical, new Uint8Array([2])))));
    const header = new Uint8Array(21);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, RECORD_SIZE);
    header[20] = asPublic.byteLength;
    return concat(header, asPublic, sealed);
  } catch {
    return null;
  }
}
