// The local road's hello in TypeScript, for the desktop's tests only (item 108j). The app makes a proof only in the shell
// (src-tauri/src/local_socket.rs) and checks one only in the machine's door (src-tauri/src/remote_door.rs,
// `local_hello_ok`); this copy lets the door in memory (`localDoor.ts`) keep the real door's rule, and a test device say a
// hello that door takes. `localHello.test.ts` holds it to the vector the Rust is held to, which was computed apart from
// both.
//
// proof = HMAC-SHA256(key = SHA-256(token), "manut local hello v1" | host | device | ts | nonce), each field after its
// length as 4 big-endian bytes, `ts` as 8 big-endian bytes and the nonce as its 32 bytes.

const WORDS = new TextEncoder().encode("manut local hello v1");
/** How far a hello's `ts` may be from the door's clock, either way, in seconds. */
export const HELLO_SKEW = 120;

const b64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
const unb64url = (text: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

/** The bytes a proof is made over. */
export function localHelloMessage(host: string, device: string, ts: number, nonce: Uint8Array): Uint8Array<ArrayBuffer> {
  const time = new Uint8Array(8);
  new DataView(time.buffer).setBigUint64(0, BigInt(ts));
  const fields = [WORDS, new TextEncoder().encode(host), new TextEncoder().encode(device), time, nonce];
  const out = new Uint8Array(fields.reduce((n, f) => n + 4 + f.length, 0));
  let at = 0;
  for (const field of fields) {
    new DataView(out.buffer).setUint32(at, field.length);
    out.set(field, at + 4);
    at += 4 + field.length;
  }
  return out;
}

const hmacKey = (key: Uint8Array) => crypto.subtle.importKey("raw", key.slice(), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** The proof, keyed with the token's SHA-256 (`key`). */
export async function localProof(key: Uint8Array, host: string, device: string, ts: number, nonce: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(key), localHelloMessage(host, device, ts, nonce)));
}

/** The hello a desktop's shell says for `device` with its raw door `token`, to the door of `host`, at `ts` seconds. */
export async function localHello(host: string, device: string, token: Uint8Array, ts: number, nonce = crypto.getRandomValues(new Uint8Array(32))): Promise<string> {
  const key = new Uint8Array(await crypto.subtle.digest("SHA-256", token.slice()));
  return JSON.stringify({ t: "hello", v: 1, device, ts, nonce: b64url(nonce), proof: b64url(await localProof(key, host, device, ts, nonce)) });
}

/** The device a hello names when the door of `host` takes it at `now` seconds, as the real door does: the proof form and
 *  nothing more (so never a token), a device in `hashes` (its token hash, base64url), in time, a good proof, and a nonce
 *  not in `seen`, which it then joins. Null for anything else. */
export async function readLocalHello(text: string, hashes: ReadonlyMap<string, string>, host: string, now: number, seen: Set<string>): Promise<string | null> {
  let hello: Record<string, unknown>;
  try {
    hello = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (hello === null || typeof hello !== "object" || Array.isArray(hello)) return null;
  const keys = Object.keys(hello).sort().join(",");
  if (keys !== "device,nonce,proof,t,ts,v" || hello.t !== "hello" || hello.v !== 1) return null;
  const { device, ts } = hello;
  if (typeof device !== "string" || typeof ts !== "number" || !Number.isSafeInteger(ts) || ts < 0 || Math.abs(now - ts) > HELLO_SKEW) return null;
  const hash = hashes.get(device);
  const nonce = typeof hello.nonce === "string" ? unb64url(hello.nonce) : null;
  const proof = typeof hello.proof === "string" ? unb64url(hello.proof) : null;
  const key = hash === undefined ? null : unb64url(hash);
  if (!key || !nonce || !proof) return null;
  if (!(await crypto.subtle.verify("HMAC", await hmacKey(key), proof, localHelloMessage(host, device, ts, nonce)))) return null;
  const once = `${device} ${hello.nonce as string}`;
  if (seen.has(once)) return null;
  seen.add(once);
  return device;
}
