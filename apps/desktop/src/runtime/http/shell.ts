// What the connected runtime needs from the desktop shell (src-tauri/src/api_link.rs, shop_cache.rs): a way to reach the
// API, a place to keep the session, and a file of the app's own for the last good read of the shop.
//
// Requests go through a Rust command rather than the webview's own fetch. The webview is held to CORS, and the API's
// session routes answer no CORS on purpose (docs/pilot-api.md); the packaged app's content security policy also
// allows no outside origin. The fork already reaches the outside through programs the shell runs (`gh` for GitHub),
// so the command runs the system's `curl` with the request on its standard input, and adds no HTTP library.
//
// The session (access and refresh tokens) is kept in the operating system's keychain, one item that only this app's
// commands name, never in localStorage, a log or an address. On a computer whose shell has no keychain support yet
// (anything but macOS today) the vault answers `VaultUnavailable` and Connected cannot sign in.
//
// The last good read of the shop is kept in one file under the app's own folder (`~/.manut/shop-cache/`), written and
// read by three more Rust commands that name a file only by a key of 64 hex digits (cache.ts makes it), never by a
// path. It holds no token and nothing from the keychain (cache.ts says what it does hold), and it is sealed with a key a
// third keychain item holds, which two more commands give and delete (src-tauri/src/shop_cache_key.rs, seal.ts).
//
// Each takes a plain shape (`fetch`'s, a three-call vault, a five-call store), so the runtime's tests hand in fakes and
// never need the shell.
import { NoKeychain, type CacheStore } from "./cache";

interface FetchInit {
  /** A PUT reaches only the shop's consent: the shell refuses one to any other path (api_link.rs, `PUT_PATHS`). */
  method: "GET" | "POST" | "PUT" | "DELETE";
  headers: Record<string, string>;
  body?: string;
}
interface FetchAnswer {
  status: number;
  text(): Promise<string>;
}
/** `fetch`, narrowed to what the runtime uses. A request that gets no answer at all rejects, as `fetch` does. */
export type FetchLike = (url: string, init: FetchInit) => Promise<FetchAnswer>;

/** Why a request got no answer: the host could not be reached or did not answer (`offline`), the shell could not make the
 *  request (no `curl`, an address it refuses: `failed`), or there is no desktop shell at all, as in the browser preview
 *  (`unsupported`). `unsent`: the shell says the host was never reached, so nothing of the request left this computer
 *  (item 383c3b). Without it an `offline` request may have arrived, with only its answer lost. */
export class LinkDown extends Error {
  constructor(
    readonly kind: "offline" | "failed" | "unsupported",
    readonly unsent = false,
  ) {
    super(kind);
    this.name = "LinkDown";
  }
}

/** The keychain item that holds the session: read it (null when there is none), replace it, remove it. */
export interface SessionVault {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}

/** This computer's shell keeps no keychain item (not macOS, or not the desktop app). */
export class VaultUnavailable extends Error {
  constructor(message = "no keychain") {
    super(message);
    this.name = "VaultUnavailable";
  }
}

const inShell = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/** The end of a request the shell made, from its own word for it (`LinkError` in src-tauri/src/api_link.rs). A word this
 *  page does not know is `failed`, which claims the least. */
export const linkDown = (word: unknown): LinkDown =>
  word === "unsent" ? new LinkDown("offline", true) : new LinkDown(word === "offline" ? "offline" : "failed");

/** The bearer token of an `Authorization` header, which the shell takes apart from the address and the body. */
function bearerOf(headers: Record<string, string>): string | null {
  const value = headers.authorization ?? headers.Authorization;
  return value?.startsWith("Bearer ") ? value.slice("Bearer ".length) : null;
}

/** `fetch` through the shell's `api_request` command. The shell itself refuses any address but an https origin (or
 *  plain http on this computer) and any path outside `/v1/`, whatever the page asks. */
export function shellFetch(): FetchLike {
  return async (url, init) => {
    if (!inShell()) throw new LinkDown("unsupported");
    let answer: { status: number; body: string };
    try {
      answer = await invoke("api_request", { url, method: init.method, bearer: bearerOf(init.headers), body: init.body ?? null });
    } catch (e) {
      throw linkDown(e);
    }
    return { status: answer.status, text: async () => answer.body };
  };
}

/** The session's keychain item through the shell's `api_session_read`, `api_session_write` and `api_session_clear`. */
export function shellVault(): SessionVault {
  const call = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    if (!inShell()) throw new VaultUnavailable("no desktop shell");
    try {
      return await invoke<T>(cmd, args);
    } catch (e) {
      // Only the shell's own "unavailable" means there is no keychain; a refusal (a locked keychain, a denied
      // prompt) is a plain failure, so the person is told the keychain said no rather than that it is missing.
      throw e === "unavailable" ? new VaultUnavailable() : new Error("keychain");
    }
  };
  return {
    read: () => call<string | null>("api_session_read"),
    write: (value) => call<void>("api_session_write", { value }),
    clear: () => call<void>("api_session_clear"),
  };
}

/** The saved read of the shop through the shell's `shop_cache_write`, `shop_cache_read` and `shop_cache_clear`, and the
 *  key it is sealed with through `shop_cache_seal_key` and `shop_cache_seal_key_clear`. Outside the desktop app there is
 *  no disk to keep it on, so every call fails, which the cache reads as nothing kept. */
export function shellCacheStore(): CacheStore {
  const call = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    if (!inShell()) throw new Error("no desktop shell");
    return invoke<T>(cmd, args);
  };
  return {
    write: (key, text) => call<void>("shop_cache_write", { key, text }),
    read: (key) => call<string | null>("shop_cache_read", { key }),
    clear: () => call<void>("shop_cache_clear"),
    sealKey: async (make) => {
      try {
        return await call<string | null>("shop_cache_seal_key", { make });
      } catch (e) {
        // Only the shell's own "unavailable" means this computer has no keychain, where no copy is ever kept; a refusal
        // (a locked keychain, a denied prompt) is a plain failure, and nothing is kept or deleted that time.
        throw e === "unavailable" ? new NoKeychain() : new Error("keychain");
      }
    },
    dropSealKey: () => call<void>("shop_cache_seal_key_clear"),
  };
}

/** How the shell's streamed request ended (src-tauri/src/api_stream.rs, `End`). `limit`: it passed a line's bytes, an
 *  answer's bytes or the total time, and the shell stopped it there; `idle`: nothing came for too long; `broken`: the
 *  connection broke part way; `stopped`: Stop. */
export type StreamHow = "done" | "stopped" | "limit" | "idle" | "broken" | "offline" | "failed";

/** What the shell's streamed request tells the page, in order: one status, the body's pieces, one end. */
export type StreamEvent = { event: "status"; status: number } | { event: "text"; text: string } | { event: "end"; how: StreamHow };

/** The shell's streaming request command: start one (its id comes back at once, for Stop) and stop one. A second stop, or a
 *  stop of one already ended, does nothing. */
export interface StreamShell {
  start(url: string, bearer: string, body: string, onEvent: (event: StreamEvent) => void): Promise<number>;
  stop(id: number): Promise<void>;
}

/** The shell's `api_stream` and `api_stream_stop` commands. The shell reaches only the allowance's stream path, whatever
 *  the page sends; outside the desktop app there is no shell, and a start is refused as `unsupported`. */
export function shellStream(): StreamShell {
  return {
    async start(url, bearer, body, onEvent) {
      if (!inShell()) throw new LinkDown("unsupported");
      const core = await import("@tauri-apps/api/core");
      const channel = new core.Channel<StreamEvent>();
      channel.onmessage = onEvent;
      return core.invoke<number>("api_stream", { url, bearer, body, onEvent: channel });
    },
    async stop(id) {
      if (!inShell()) return;
      await invoke("api_stream_stop", { id });
    },
  };
}

/** The most of a refusal's body kept to read its code: the API's refusals are a line of JSON. Past it, the rest is dropped and
 *  the refusal read without a code. */
export const STREAM_REFUSAL_CHARS = 16 * 1024;

/** `fetch` for one streamed answer, for the session layer to send (`OwnerLink.writeVia`), so a session opened or renewed
 *  first, and the second try after a 401, go as every request of the workspace goes, with the same body (and so the same
 *  request id). Each call starts one request through `streams`, and answers once its status has come. A 2xx answer's body
 *  goes to `onBody` piece by piece as it comes, and its text is `{}` once it ends, with `onEnd` told how; `onBody` answering
 *  false stops the request. Any other status's body comes back whole as its text, for the session layer to read as it reads
 *  any refusal. A request that ended before its status rejects, as `fetch` does: `offline`, or `failed`.
 *
 *  Stop (`signal`) stops the request in the shell, at once or as soon as its id comes back; nothing that comes after it, or
 *  after its end, reaches `onBody`. */
export function streamingFetch(streams: StreamShell, signal: AbortSignal, onBody: (text: string) => boolean, onEnd: (how: StreamHow) => void): FetchLike {
  return (url, init) =>
    new Promise((resolve, reject) => {
      const bearer = bearerOf(init.headers);
      if (init.method !== "POST" || init.body === undefined || !bearer) {
        reject(new LinkDown("failed"));
        return;
      }
      let id: number | null = null;
      let ok = false;
      let status: number | null = null;
      let ended = false;
      let refusal = "";
      let finish: (text: string) => void = () => {};
      const text = new Promise<string>((done) => (finish = done));
      // Each stop is asked once: a second press, or Stop after the end, does nothing more. One wanted before the id came back
      // is asked as soon as it comes.
      let stopWanted = false;
      let stopAsked = false;
      const stop = () => {
        stopWanted = true;
        if (stopAsked || id === null || ended) return;
        stopAsked = true;
        void streams.stop(id).catch(() => undefined);
      };
      const onAbort = () => stop();
      const end = () => {
        ended = true;
        signal.removeEventListener("abort", onAbort);
      };
      const onEvent = (event: StreamEvent) => {
        if (ended) return;
        if (event.event === "status") {
          if (status !== null) return;
          status = event.status;
          ok = status >= 200 && status < 300;
          resolve({ status, text: () => text });
          return;
        }
        if (event.event === "text") {
          if (status === null) return;
          if (!ok) {
            if (refusal.length < STREAM_REFUSAL_CHARS) refusal = (refusal + event.text).slice(0, STREAM_REFUSAL_CHARS);
          } else if (!signal.aborted && !onBody(event.text)) stop();
          return;
        }
        end();
        if (status === null) {
          reject(new LinkDown(event.how === "offline" ? "offline" : "failed"));
          return;
        }
        if (ok) onEnd(event.how);
        finish(ok ? "{}" : refusal);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      streams.start(url, bearer, init.body, onEvent).then(
        (got) => {
          id = got;
          // Stop that came while the request was starting, or a reader that wanted no more, reaches it now.
          if (stopWanted || signal.aborted) stop();
        },
        (e: unknown) => {
          if (ended) return;
          end();
          reject(e instanceof LinkDown ? e : new LinkDown("failed"));
        },
      );
    });
}
