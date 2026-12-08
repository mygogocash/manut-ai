// The Mac's one socket to the relay (docs/remote-access.md, "The architecture"; docs/relay-protocol-v1.md, sections 5 to
// 11). It dials `/relay/v1/hosts/<hostID>/socket` on the API origin the app is already connected to, signs the relay's
// challenge with the Mac's relay key as `apps/api/test/fixtures/relay-v1-vectors.json` pins it, and then carries three
// things only: the Mac's own messages (`device`, `revoke`, `status`, `close`, since item 78d `webpush` and `push`, and since
// item 241 `pushToken`), the relay's (`open`, `close`, `error`, `webpush`, `pushToken`), and
// binary stream frames, whose first four bytes are the stream number. It reads no frame: the channel inside each one is
// the package's (`@manut/remote-channel`), and the relay cannot read it either.
//
// It keeps the socket up: a ping every 50 seconds (the relay answers it without waking, section 11), and after a drop a
// wait that doubles from one second up to 60. While the relay answers that it is switched off (`RELAY_ENABLED`, a 503
// `relay_disabled`, or a socket closed with 4503), it says so and tries again only every 15 minutes, so a Mac whose
// relay is not on yet costs nothing.
//
// Which devices the relay lets in is the Mac's to say, and the Mac says it again at every `ready`: each paired phone and
// any open pairing door is registered (the relay ignores a hash it already holds), and every device the relay lists that
// the Mac no longer has is revoked. That is how Unpair works while the relay cannot be reached: the Mac forgets the phone
// at once, and the relay hears `revoke` the next time the socket is up.
//
// Push (item 78d): each phone's push address goes to the relay as `webpush`, now while the socket is up and again at every
// `ready`, as the devices do; `push` asks the relay to wake the phones it names; and the relay's own `webpush` with no
// address says it forgot one whose push service said it is gone. The iPhone app's APNs token (item 241) travels the same
// way as `pushToken`, and the relay's own `pushToken` with no token says APNs called it no longer active.
//
// Webhook addresses (item 109, docs/remote-access.md "Threads started by a webhook"): `hook` asks the relay to keep one of
// this Mac's addresses with its secret (sent once, never kept here), `unhook` lets one go, and `taken` says a delivery was
// handled. The relay's `ready` lists the addresses it keeps while webhooks are on there (no list: it takes none now), its
// `delivery` hands over one it held, and it answers a `hook` with `hook` or an `error` naming the address. Since item
// 109b each `hook` names a version (`ask`), which its answer names too; the Mac sends `confirm` with it once the person
// was shown a new secret the relay kept, so the server stops taking the one before it, and the relay answers
// `confirmed` once it has done what it can with that; and the relay says which addresses' cards should ask for a
// secret: in `ready` (`unreadable`, only when there is one) and in an `unreadable` message of its own whenever that
// changes, the whole list each time. Since item 109c the Mac sends `revert` for a new secret nobody was shown, so the
// server goes back to the one before it, which the relay answers `reverted`; and the relay acknowledges either only once
// the server gave an answer no try again changes, so the Mac sends it again until then (remote/host.ts).
//
// Nothing here touches the DOM, the store or the shell, so the API's tests run it against the real relay object in
// workerd, and the desktop's tests against a fake socket.
//
// Since item 206d the desktop app does not use this class: the shell holds the socket (src-tauri/src/remote_relay.rs,
// driven through shellRelay.ts), so a phone's session outlives a reload of the page. It stays for the web build's preview
// and the tests that hand in no shell, and its message handling (`dispatchRelayMessage`, `readyLists`) is shared.

import type { ApnsTarget } from "@manut/remote-channel";
import type { LiveCounts } from "./live";
import { HOOK_ASK, HOOK_ID, parseDelivery, type HookAnswer, type HookDelivery, type HookKind } from "../workflows/hooks";

/** What a socket needs to be for the link: the page's `WebSocket`, or a test's stand-in. */
export interface RelaySocket {
  binaryType: string;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type SocketFactory = (url: string) => RelaySocket;

/** The relay's words for an address it did not keep (apps/api/src/relay-object.ts `keepHook`). */
const HOOK_ERRORS: ReadonlySet<string> = new Set(["hooks_off", "hook_limit", "hook_taken", "hook_failed"]);

/** The Mac's relay key: its host id (the SHA-256 of the public key, base64url), the public key the relay hashes to it,
 *  and a signature with the private half, which script cannot read back (identity.ts). */
export interface HostIdentity {
  readonly hostId: string;
  /** The uncompressed P-256 public key (X9.63), base64url. */
  readonly publicKey: string;
  /** A raw P-256 ECDSA signature over `message` (UTF-8), base64url, as the relay verifies it. */
  sign(message: string): Promise<string>;
}

/** Whether the relay is switched on, asked without a socket: a refused upgrade reaches a page only as a close with no
 *  reason, so the API's public health answer says it (`relay: "off"`). The page asks through the shell, because its
 *  content policy lets it open sockets to the API origin but send it no plain request. */
export type RelayProbe = () => Promise<"off" | "on" | "unknown">;

export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Where the link stands, for the Settings page: not started, dialling, up, waiting to dial again, or the relay switched
 *  off or out of today's budget (`unavailable`, "not available yet"). */
export type LinkState = "stopped" | "connecting" | "ready" | "waiting" | "unavailable";

export type RelayPresence = "available" | "paused" | "sleeping" | "off";

export interface LinkEvents {
  /** The relay opened a stream for a phone. `device` is the relay's word for who it is, which proves nothing: the Mac
   *  takes who is speaking only from the channel's own handshake. */
  onOpen(stream: number, device: string): void;
  /** One binary frame on a stream, without its stream number. */
  onFrame(stream: number, payload: Uint8Array): void;
  /** The relay ended a stream, or the socket went down with every stream on it. */
  onClose(stream: number, reason: string): void;
  onState(state: LinkState): void;
  /** The relay forgot a device's push address because its push service said it is gone (item 78d), or its APNs token
   *  because APNs said it is no longer active (item 241): `kind` names which, by the relay's message. */
  onPushGone?(device: string, kind: "webpush" | "pushToken"): void;
  /** Item 242: the relay did not take the last counts for the Live Activity (`activity_limit`), or a push they asked for
   *  did not go out (`activity_failed`), so they count as not sent (live.ts `refused`). */
  onActivityRefused?(): void;
  /** Item 109: the webhook addresses the relay keeps for this Mac, at each `ready`; null while it takes none. */
  onHooks?(ids: readonly string[] | null): void;
  /** Item 109: one webhook delivery the relay held for this Mac: its address, the sender's id, its event and when it came. */
  onDelivery?(delivery: HookDelivery): void;
  /** Item 109: the relay's answer for an address the Mac asked it to keep, with the version of the ask it answers (item
   *  109b; null when it names none). */
  onHookAnswer?(id: string, answer: HookAnswer, ask: string | null): void;
  /** Item 109b: the relay has done what it can with the Mac's `confirm` of address `id` at version `ask`: it need not be
   *  sent again. */
  onConfirmed?(id: string, ask: string): void;
  /** Item 109c: the relay has done what it can with the Mac's `revert` of address `id` at version `ask`: it need not be sent
   *  again. */
  onReverted?(id: string, ask: string): void;
  /** Item 109b: the addresses whose secret the server can no longer open, so they turn every delivery away until they are
   *  given one again: at each `ready` (empty when it names none) and whenever the relay says the list changed. */
  onUnreadable?(ids: readonly string[]): void;
}

/** The relay's own messages and limits (docs/relay-protocol-v1.md; `apps/api/src/relay-object.ts`). */
export const PING_MS = 50_000;
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** How often a Mac whose relay is switched off, or out of today's budget, tries again. */
export const OFF_RETRY_MS = 15 * 60_000;
/** A Mac socket that is not through its hello within this is closed by the relay (`RelayObject.authTimeoutMs`); the
 *  link gives up a little later on its own, so a socket that never answered does not hang it. */
export const HELLO_TIMEOUT_MS = 15_000;
const STREAM_HEADER_BYTES = 4;
const DEVICE_ID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const DIGEST = /^[A-Za-z0-9_-]{43}$/;
const CLOSE = { unauthenticated: 4401, replaced: 4409, overBudget: 4429, disabled: 4503 } as const;

/** The relay's socket address for `hostId` on the API at `origin`, or null where the page may open no socket. The packaged
 *  app's `connect-src` names `wss://manut.xyz` and `wss://*.manut.xyz` at the default port, as for the feed
 *  (`runtime/http/feed.ts`); `wrangler dev` on this computer is the one plain address taken, for development. */
export function relaySocketUrl(origin: string, hostId: string): string | null {
  if (!DIGEST.test(hostId)) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = `/relay/v1/hosts/${hostId}/socket`;
  if (url.protocol === "https:" && (host === "manut.xyz" || host.endsWith(".manut.xyz")) && url.port === "") return `wss://${host}${path}`;
  if (url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) return `ws://${url.host}${path}`;
  return null;
}

/** What the API's public health answer says of its relay (`relay: "on" | "off"`), for the probe. */
export function relayFromHealth(body: unknown): "on" | "off" | "unknown" {
  const relay = body !== null && typeof body === "object" ? (body as { relay?: unknown }).relay : undefined;
  return relay === "on" || relay === "off" ? relay : "unknown";
}

function readJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The relay's `pushToken` for `id` (item 241): its token and environment, or no token to take it away; since item 242
 *  with the app's Live Activity tokens it has, a relay before which ignores them. */
export function pushTokenMessage(id: string, target: ApnsTarget | null): Record<string, unknown> {
  if (target === null) return { t: "pushToken", v: 1, id, token: null };
  return { t: "pushToken", v: 1, id, token: target.token, env: target.env, ...(target.start ? { start: target.start } : {}),
    ...(target.activity ? { activity: target.activity } : {}) };
}

const isStream = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;

/** The webhook address ids in a list the relay sent; anything else in it is left out, and a value that is no list is none. */
const hookIds = (value: unknown): string[] => (Array.isArray(value) ? value.filter((h): h is string => typeof h === "string" && HOOK_ID.test(h)) : []);
/** Item 109b: the version an answer names, or null when it names none it could have made. */
const askOf = (value: unknown): string | null => (typeof value === "string" && HOOK_ASK.test(value) ? value : null);

/** What a `ready` says of webhook addresses (items 109 and 109b): no list says the relay takes none now, and no
 *  `unreadable` says none is. Shared with the shell's socket (item 206d, shellRelay.ts), which hands the page its `ready`. */
export function readyLists(message: Record<string, unknown>): { hooks: string[] | null; unreadable: string[] } {
  const hooks = Array.isArray(message.hooks) ? hookIds(message.hooks) : null;
  return { hooks, unreadable: hooks ? hookIds(message.unreadable) : [] };
}

/** The relay's messages that are neither a stream's nor the hello's, to `events`: a push address or token it forgot,
 *  a delivery, the unreadable list, a webhook answer, an acknowledgement and a Live Activity refusal. Shared with the
 *  shell's socket (item 206d, shellRelay.ts), which hands the page each of these as the relay sent it. */
export function dispatchRelayMessage(message: Record<string, unknown>, events: LinkEvents): void {
  if (message.v !== 1) return;
  if (message.t === "webpush" && message.endpoint === null && typeof message.id === "string" && DEVICE_ID.test(message.id)) {
    events.onPushGone?.(message.id, "webpush");
  } else if (message.t === "pushToken" && message.token === null && typeof message.id === "string" && DEVICE_ID.test(message.id)) {
    events.onPushGone?.(message.id, "pushToken");
  } else if (message.t === "delivery") {
    const delivery = parseDelivery(message);
    if (delivery) events.onDelivery?.(delivery);
  } else if (message.t === "unreadable" && Array.isArray(message.ids)) {
    events.onUnreadable?.(hookIds(message.ids));
  } else if (message.t === "hook" && typeof message.id === "string" && HOOK_ID.test(message.id)) {
    events.onHookAnswer?.(message.id, "kept", askOf(message.ask));
  } else if (message.t === "error" && typeof message.id === "string" && HOOK_ID.test(message.id) && typeof message.code === "string" &&
      HOOK_ERRORS.has(message.code)) {
    events.onHookAnswer?.(message.id, message.code as HookAnswer, askOf(message.ask));
  } else if (message.t === "confirmed" && typeof message.id === "string" && HOOK_ID.test(message.id) && askOf(message.ask) !== null) {
    events.onConfirmed?.(message.id, message.ask as string);
  } else if (message.t === "reverted" && typeof message.id === "string" && HOOK_ID.test(message.id) && askOf(message.ask) !== null) {
    events.onReverted?.(message.id, message.ask as string);
  } else if (message.t === "error" && (message.code === "activity_limit" || message.code === "activity_failed")) {
    // Item 242: counts that did not reach the phone would leave its Live Activity as it was, an end included, so they go
    // again later.
    events.onActivityRefused?.();
  }
  // `error` (`device_limit`, `push_address`, `push_token`, `push_limit`) and anything newer are not acted on: the Mac
  // keeps at most seven phones and a door, checks an address or a token before it sends one, and pushes far less often
  // than the relay allows.
}

/** What the host asks of the relay's road, whichever holds the socket: the page (`RelayLink`) or the shell (item 206d,
 *  `ShellRelayLink` in shellRelay.ts). */
export interface RelayRoad {
  readonly state: LinkState;
  readonly isReady: boolean;
  start(): void;
  stop(): void;
  allowDevice(id: string, tokenHash: string): void;
  revokeDevice(id: string): void;
  setWebPush(id: string, endpoint: string | null): void;
  setApnsToken(id: string, target: ApnsTarget | null): void;
  push(devices: readonly string[]): boolean;
  activity(counts: LiveCounts): boolean;
  setPresence(state: RelayPresence, at: number): void;
  keepHook(id: string, kind: HookKind, secret: string, ask: string): boolean;
  dropHook(id: string): boolean;
  confirmHook(id: string, ask: string): boolean;
  revertHook(id: string, ask: string): boolean;
  taken(hook: string, id: string): void;
  sendFrame(stream: number, payload: Uint8Array): boolean;
  closeStream(stream: number): void;
  /** One whole message for a phone's session the shell answers (item 206d); the page's own link has none. */
  sendMessage?(stream: number, session: number, message: Uint8Array): Promise<void>;
}

/** The string the Mac signs for the relay's challenge, exactly as `verifyHostHello` in `apps/api/src/relay.ts` checks it. */
export function challengeMessage(hostId: string, nonce: string): string {
  return `gospark-relay-v1|host|${hostId}|${nonce}`;
}

export class RelayLink implements RelayRoad {
  readonly #url: string;
  readonly #identity: HostIdentity;
  readonly #connect: SocketFactory;
  readonly #probe: RelayProbe;
  readonly #timers: Timers;
  readonly #events: LinkEvents;
  /** Every device the relay should let in, with its token hash: the paired phones and an open pairing door. */
  readonly #wanted = new Map<string, string>();
  /** Each paired phone's push address the relay should hold (item 78d). */
  readonly #webPush = new Map<string, string>();
  /** Each paired iPhone app's APNs token and environment the relay should hold (item 241). */
  readonly #apns = new Map<string, ApnsTarget>();
  readonly #streams = new Set<number>();
  #socket: RelaySocket | null = null;
  #state: LinkState = "stopped";
  #running = false;
  #ready = false;
  #failures = 0;
  #retry: unknown = null;
  #ping: unknown = null;
  #helloTimer: unknown = null;
  #presence: { state: RelayPresence; at: number } | null = null;

  constructor(params: { url: string; identity: HostIdentity; connect: SocketFactory; probe: RelayProbe; events: LinkEvents; timers?: Timers }) {
    this.#url = params.url;
    this.#identity = params.identity;
    this.#connect = params.connect;
    this.#probe = params.probe;
    this.#events = params.events;
    this.#timers = params.timers ?? systemTimers;
  }

  get state(): LinkState {
    return this.#state;
  }

  get isReady(): boolean {
    return this.#ready;
  }

  /** Starts dialling, and keeps the socket up until `stop`. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#failures = 0;
    this.#dial();
  }

  /** Closes the socket for good and ends every stream on it. Nothing is dialled again until `start`. */
  stop(): void {
    this.#running = false;
    this.#clearTimers();
    this.#drop(1000, "stopped");
    this.#setState("stopped");
  }

  /** Lets `id` in with the token whose hash this is: sent now while the socket is up, and again at every `ready`. */
  allowDevice(id: string, tokenHash: string): void {
    if (!DEVICE_ID.test(id) || !DIGEST.test(tokenHash)) throw new Error("not a device");
    this.#wanted.set(id, tokenHash);
    if (this.#ready) this.#sendJson({ t: "device", v: 1, id, tokenHash });
  }

  /** Shuts `id` out: `revoke` now while the socket is up; otherwise the next `ready` revokes it, since the relay will still
   *  list it then and the Mac no longer wants it. */
  revokeDevice(id: string): void {
    if (!DEVICE_ID.test(id)) return;
    this.#wanted.delete(id);
    // The relay's `revoke` deletes the device with its push address and its token, so nothing is sent for it again.
    this.#webPush.delete(id);
    this.#apns.delete(id);
    if (this.#ready) this.#sendJson({ t: "revoke", v: 1, id });
  }

  /** Gives `id` its push address, or takes it away with null: sent now while the socket is up, and an address again at
   *  every `ready`. The relay keeps it only on a known push service. */
  setWebPush(id: string, endpoint: string | null): void {
    if (!DEVICE_ID.test(id)) return;
    if (endpoint === null) this.#webPush.delete(id);
    else this.#webPush.set(id, endpoint);
    if (this.#ready) this.#sendJson({ t: "webpush", v: 1, id, endpoint });
  }

  /** Gives `id` its APNs device token with its environment (item 241), or takes it away with null: sent now while the
   *  socket is up, and a token again at every `ready`, as a push address is. */
  setApnsToken(id: string, target: ApnsTarget | null): void {
    if (!DEVICE_ID.test(id)) return;
    if (target === null) this.#apns.delete(id);
    else this.#apns.set(id, target);
    if (this.#ready) this.#sendJson(pushTokenMessage(id, target));
  }

  /** Asks the relay to wake `devices` with a push that carries nothing. Only while the socket is up: a push is news of
   *  now, so one that cannot go is not kept for later. */
  push(devices: readonly string[]): boolean {
    const named = devices.filter((d) => DEVICE_ID.test(d));
    if (!this.#ready || named.length === 0) return false;
    this.#sendJson({ t: "push", v: 1, kind: "decision", devices: named });
    return true;
  }

  /** Gives the relay this Mac's counts for the iPhone app's Live Activity (item 242, live.ts): how many chats need the
   *  person and how many are working, and nothing else. Only while the socket is up: counts are news of now, and the
   *  next change or the next beat sends them again. */
  activity(counts: LiveCounts): boolean {
    if (!this.#ready) return false;
    this.#sendJson({ t: "activity", v: 1, needsYou: counts.needsYou, working: counts.working });
    return true;
  }

  /** The Mac's presence, kept and sent again at every `ready`. */
  setPresence(state: RelayPresence, at: number): void {
    this.#presence = { state, at: Math.floor(at) };
    if (this.#ready) this.#sendJson({ t: "status", v: 1, state, at: this.#presence.at });
  }

  /** Item 109: asks the relay to keep webhook address `id` of `kind` with `secret`, now, while the socket is up, naming the
   *  ask's version `ask` (item 109b), which the answer names too. The secret is not kept: an address the relay lost is made
   *  again by the person. Says whether it was sent. */
  keepHook(id: string, kind: HookKind, secret: string, ask: string): boolean {
    if (!this.#ready || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#sendJson({ t: "hook", v: 1, id, kind, secret, ask });
    return true;
  }

  /** Item 109: lets webhook address `id` go at the relay, while the socket is up; otherwise the next `ready`, which lists it
   *  while this Mac no longer keeps it, lets it go (remote/host.ts). Says whether it was sent (item 271d). */
  dropHook(id: string): boolean {
    if (!this.#ready || !HOOK_ID.test(id)) return false;
    this.#sendJson({ t: "unhook", v: 1, id });
    return true;
  }

  /** Item 109b: the person was shown the new secret the relay kept for address `id` at version `ask`, so the server stops
   *  taking the one before it. Unsent while the socket is down: the host sends it again at the next `ready`, and on its
   *  timer (item 109c), until the relay says `confirmed` (remote/host.ts). Says whether it was sent. */
  confirmHook(id: string, ask: string): boolean {
    if (!this.#ready || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#sendJson({ t: "confirm", v: 1, id, ask });
    return true;
  }

  /** Item 109c: nobody was shown the new secret the relay kept for address `id` at version `ask`, so the server goes back to
   *  the secret before it. Sent again as `confirm` is, until the relay says `reverted`. Says whether it was sent. */
  revertHook(id: string, ask: string): boolean {
    if (!this.#ready || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#sendJson({ t: "revert", v: 1, id, ask });
    return true;
  }

  /** Item 109: the delivery was handled, so the relay sends it no more. Unsent while the socket is down: the relay sends it
   *  again after the next `ready`, and the workflows know it was taken (workflows/hooks.ts `noteDelivery`). */
  taken(hook: string, id: string): void {
    if (this.#ready) this.#sendJson({ t: "taken", v: 1, hook, id });
  }

  /** Sends one frame to the phone on `stream`. Dropped while the stream is not open on this socket. */
  sendFrame(stream: number, payload: Uint8Array): boolean {
    if (!this.#ready || !this.#streams.has(stream) || this.#socket === null) return false;
    const frame = new Uint8Array(STREAM_HEADER_BYTES + payload.length);
    new DataView(frame.buffer).setUint32(0, stream);
    frame.set(payload, STREAM_HEADER_BYTES);
    this.#socket.send(frame);
    return true;
  }

  /** Ends one stream: the relay closes that phone's socket, and nothing comes back for it. */
  closeStream(stream: number): void {
    if (!this.#streams.delete(stream)) return;
    if (this.#ready) this.#sendJson({ t: "close", v: 1, stream });
  }

  #setState(state: LinkState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#events.onState(state);
  }

  #sendJson(message: Record<string, unknown>): void {
    this.#socket?.send(JSON.stringify(message));
  }

  #clearTimers(): void {
    for (const handle of [this.#retry, this.#ping, this.#helloTimer]) if (handle !== null) this.#timers.clear(handle);
    this.#retry = null;
    this.#ping = null;
    this.#helloTimer = null;
  }

  /** Forgets the socket and every stream on it, telling the host each stream ended. */
  #drop(code: number, reason: string): void {
    const socket = this.#socket;
    this.#socket = null;
    this.#ready = false;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close(code, reason);
      } catch {
        // Already closed.
      }
    }
    const streams = [...this.#streams];
    this.#streams.clear();
    for (const stream of streams) this.#events.onClose(stream, reason);
  }

  #dial(): void {
    if (!this.#running || this.#socket !== null) return;
    this.#setState("connecting");
    let socket: RelaySocket;
    try {
      socket = this.#connect(this.#url);
    } catch {
      this.#afterFailure(null);
      return;
    }
    this.#socket = socket;
    socket.binaryType = "arraybuffer";
    // Before `ready` the relay sends its challenge, and then `ready` once the hello holds; anything else, or the two out
    // of order, is not this relay, and the socket is dropped.
    let helloSent = false;
    socket.onmessage = (event) => {
      if (this.#socket !== socket) return;
      const data = event.data;
      if (!this.#ready) {
        const message = typeof data === "string" ? readJson(data) : null;
        if (!helloSent) {
          if (message?.t !== "challenge" || message.v !== 1 || typeof message.nonce !== "string" || !DIGEST.test(message.nonce)) {
            return this.#fail(socket, null);
          }
          helloSent = true;
          void this.#hello(socket, message.nonce);
          return;
        }
        const devices = message?.devices;
        if (message?.t !== "ready" || message.v !== 1 || !Array.isArray(devices)) return this.#fail(socket, null);
        // Item 109: no list says the relay takes no webhook addresses now. Item 109b: no `unreadable` says none is.
        const { hooks, unreadable } = readyLists(message);
        return this.#onReady(devices.filter((d): d is string => typeof d === "string" && DEVICE_ID.test(d)), hooks, unreadable);
      }
      if (typeof data === "string") return this.#relayMessage(data);
      if (data instanceof ArrayBuffer) return this.#frame(new Uint8Array(data));
      if (ArrayBuffer.isView(data)) return this.#frame(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    };
    socket.onclose = (event) => {
      if (this.#socket !== socket) return;
      this.#afterFailure(event.code);
    };
    socket.onerror = () => {
      // A close always follows; the wait starts there.
    };
    this.#helloTimer = this.#timers.set(() => {
      this.#helloTimer = null;
      if (this.#socket === socket && !this.#ready) this.#fail(socket, null);
    }, HELLO_TIMEOUT_MS);
  }

  async #hello(socket: RelaySocket, nonce: string): Promise<void> {
    let sig: string;
    try {
      sig = await this.#identity.sign(challengeMessage(this.#identity.hostId, nonce));
    } catch {
      return this.#fail(socket, null);
    }
    if (this.#socket !== socket) return;
    socket.send(JSON.stringify({ t: "hello", v: 1, key: this.#identity.publicKey, sig }));
  }

  #onReady(listed: string[], hooks: string[] | null, unreadable: string[]): void {
    if (this.#helloTimer !== null) this.#timers.clear(this.#helloTimer);
    this.#helloTimer = null;
    this.#ready = true;
    this.#failures = 0;
    for (const [id, tokenHash] of this.#wanted) this.#sendJson({ t: "device", v: 1, id, tokenHash });
    for (const id of listed) if (!this.#wanted.has(id)) this.#sendJson({ t: "revoke", v: 1, id });
    for (const [id, endpoint] of this.#webPush) if (this.#wanted.has(id)) this.#sendJson({ t: "webpush", v: 1, id, endpoint });
    for (const [id, target] of this.#apns) if (this.#wanted.has(id)) this.#sendJson(pushTokenMessage(id, target));
    if (this.#presence) this.#sendJson({ t: "status", v: 1, ...this.#presence });
    this.#ping = this.#timers.set(() => this.#pingNow(), PING_MS);
    this.#setState("ready");
    // After the state, so whoever hears it can already send `unhook` for an address this Mac no longer keeps.
    this.#events.onHooks?.(hooks);
    this.#events.onUnreadable?.(unreadable);
  }

  #pingNow(): void {
    this.#ping = null;
    if (!this.#ready || this.#socket === null) return;
    this.#socket.send("ping");
    this.#ping = this.#timers.set(() => this.#pingNow(), PING_MS);
  }

  #relayMessage(text: string): void {
    if (text === "pong") return;
    const message = readJson(text);
    if (message?.v !== 1) return;
    if (message.t === "open" && isStream(message.stream) && typeof message.device === "string" && DEVICE_ID.test(message.device)) {
      this.#streams.add(message.stream);
      this.#events.onOpen(message.stream, message.device);
    } else if (message.t === "close" && isStream(message.stream)) {
      if (this.#streams.delete(message.stream)) this.#events.onClose(message.stream, typeof message.reason === "string" ? message.reason : "closed");
    } else {
      // The relay forgot an address its push service said is gone, or a token APNs said is no longer active: it is not
      // sent again.
      if (message.t === "webpush" && message.endpoint === null && typeof message.id === "string") this.#webPush.delete(message.id);
      if (message.t === "pushToken" && message.token === null && typeof message.id === "string") this.#apns.delete(message.id);
      dispatchRelayMessage(message, this.#events);
    }
  }

  #frame(bytes: Uint8Array): void {
    if (bytes.length < STREAM_HEADER_BYTES) return;
    const stream = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (!this.#streams.has(stream)) return;
    this.#events.onFrame(stream, bytes.slice(STREAM_HEADER_BYTES));
  }

  #fail(socket: RelaySocket, code: number | null): void {
    if (this.#socket !== socket) return;
    this.#afterFailure(code);
  }

  /** The socket is gone, or never came up: forget it, and dial again after the right wait. */
  #afterFailure(code: number | null): void {
    const wasReady = this.#ready;
    this.#clearTimers();
    this.#drop(1000, "closed");
    if (!this.#running) return;
    if (code === CLOSE.disabled || code === CLOSE.overBudget) return this.#waitOff();
    if (code === CLOSE.replaced) {
      // Another copy of this Mac's key took the relay. Trying at once would take it back and forth, so wait the longest.
      this.#failures = Math.max(this.#failures, 6);
    }
    if (!wasReady) {
      // A socket that never came up may be a relay that is switched off: the upgrade's 503 cannot be read from a socket,
      // so it is asked for in plain words before dialling fast again.
      void this.#probe().then(
        (answer) => (answer === "off" ? this.#waitOff() : this.#waitRetry()),
        () => this.#waitRetry(),
      );
      return;
    }
    this.#waitRetry();
  }

  #waitRetry(): void {
    if (!this.#running || this.#socket !== null || this.#retry !== null) return;
    const wait = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** this.#failures);
    this.#failures = Math.min(this.#failures + 1, 16);
    this.#setState("waiting");
    this.#retry = this.#timers.set(() => {
      this.#retry = null;
      this.#dial();
    }, wait);
  }

  #waitOff(): void {
    if (!this.#running || this.#socket !== null || this.#retry !== null) return;
    this.#setState("unavailable");
    this.#retry = this.#timers.set(() => {
      this.#retry = null;
      this.#dial();
    }, OFF_RETRY_MS);
  }
}
