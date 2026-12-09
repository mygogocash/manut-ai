// The relay's road when the shell holds the socket (item 206d, src-tauri/src/remote_relay.rs). The host talks to it as it
// talks to the page's own `RelayLink`, but the socket, the hello signed with the relay key, the devices, push addresses
// and presence the relay must hear at every `ready`, and every phone's session live in the shell. The page is handed a
// paired phone's session already open, and each of its messages whole (`onSession`, `onMessage`), and hands back each
// message to send (`sendMessage`); it never holds a frame of a phone's session, its K or the session's keys. Since item
// 206h the pairing door's streams end in the shell too (src-tauri/src/remote_pairing.rs): the page never hears of them.
//
// A reload of the page leaves the shell's socket and its sessions running. The page that starts next attaches to it and is
// handed the sessions still open and what arrived while no page was attached, so a paired phone's session goes on.
import type { ApnsTarget } from "@manut/remote-channel";
import { dispatchRelayMessage, pushTokenMessage, readyLists, type LinkEvents, type LinkState, type RelayPresence, type RelayRoad } from "./link";
import type { LiveCounts } from "./live";
import { fromBase64, toBase64 } from "./coreChannel";
import { HOOK_ASK, HOOK_ID, type HookKind } from "../workflows/hooks";

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** The link's mode, as host.ts's `RemoteMode` says it: the whole link, or the webhook-only one (item 274). Written here,
 *  not imported from host.ts, so the web app, which imports the gate, does not pull the host into its build. */
export type RelayMode = "phones" | "hooks";

/** What the shell's socket tells the host beyond what a page's socket does: a phone's session opened in the shell, with the
 *  id every message for it names, and each whole message on it. */
export interface ShellRelayEvents extends LinkEvents {
  onSession(stream: number, device: string, session: number): void;
  onMessage(stream: number, message: Uint8Array): void;
}

export interface ShellRelayDeps {
  invoke: Invoke;
  /** The channel the shell's events come over (Tauri's `Channel`, which the app imports when it is first needed), made
   *  around `onEvent`, or a test's stand-in. */
  channel(onEvent: (event: unknown) => void): unknown;
  mode: RelayMode;
  events: ShellRelayEvents;
}

const DEVICE_ID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const STATES: ReadonlySet<string> = new Set(["stopped", "connecting", "ready", "waiting", "unavailable"]);

const isStream = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
const isSession = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The last start or stop each `invoke` was sent, so the next waits for it. The shell runs one socket for the process, and
 *  a start and a stop that crossed could leave it running for a page that stopped it, or stopped under a page that just
 *  started it (a mode change makes a new road while the old one stops). */
const lastControl = new WeakMap<Invoke, Promise<unknown>>();

function inTurn<T>(invoke: Invoke, run: () => Promise<T>): Promise<T> {
  const done = (lastControl.get(invoke) ?? Promise.resolve()).then(run);
  lastControl.set(invoke, done.catch(() => undefined));
  return done;
}

export class ShellRelayLink implements RelayRoad {
  readonly #deps: ShellRelayDeps;
  readonly #events: ShellRelayEvents;
  /** What the shell must keep for the relay, said again when the link starts: the shell keeps them across a reload of the
   *  page, but a link made before it started has said none of them yet. */
  readonly #wanted = new Map<string, string>();
  readonly #webPush = new Map<string, string>();
  readonly #apns = new Map<string, ApnsTarget>();
  #presence: { state: RelayPresence; at: number } | null = null;
  /** The phones' sessions, by stream. */
  readonly #sessions = new Map<number, number>();
  #state: LinkState = "stopped";
  #running = false;
  /** Bumped at each start and stop, so an answer or an event from an earlier start changes nothing. */
  #generation = 0;
  /** Events that came over the channel before the start's own answer, handled after it in the order they came. */
  #early: unknown[] | null = null;
  /** The devices the start named (item 206k), which a link the shell made for it wants from its first `ready`. One revoked
   *  before the start's answer is revoked again once the shell has it, since nothing is said to the shell meanwhile. */
  #startedWith: ReadonlySet<string> = new Set();

  constructor(deps: ShellRelayDeps) {
    this.#deps = deps;
    this.#events = deps.events;
  }

  get state(): LinkState {
    return this.#state;
  }

  get isReady(): boolean {
    return this.#state === "ready";
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    const generation = ++this.#generation;
    this.#early = [];
    const channel = this.#deps.channel((event) => {
      if (generation !== this.#generation) return;
      if (this.#early) this.#early.push(event);
      else this.#handle(event);
    });
    this.#setState("connecting");
    void inTurn(this.#deps.invoke, async () => {
      // Stopped before its turn came: nothing is started for it.
      if (generation !== this.#generation) return null;
      const events = await channel;
      if (generation !== this.#generation) return null;
      // Every device the page holds now, so a link the shell makes anew revokes none of them at its first `ready`, before
      // `#attached` says them again (item 206k). The webhook-only mode holds none, and names an empty list.
      const devices = [...this.#wanted].map(([id, tokenHash]) => ({ id, tokenHash }));
      this.#startedWith = new Set(this.#wanted.keys());
      return this.#deps.invoke<unknown>("remote_relay_start", { mode: this.#deps.mode, devices, events });
    }).then(
      (attached) => {
        if (generation !== this.#generation) return;
        const early = this.#early ?? [];
        this.#early = null;
        this.#attached(attached);
        for (const event of early) this.#handle(event);
      },
      () => {
        // Refused (the switch off, no origin kept): the shell keeps nothing, so the road stays down and says so.
        if (generation !== this.#generation) return;
        this.#early = null;
        this.#running = false;
        this.#setState("stopped");
      },
    );
  }

  stop(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#generation += 1;
    this.#early = null;
    void inTurn(this.#deps.invoke, () => this.#deps.invoke("remote_relay_stop")).catch(() => undefined);
    this.#dropStreams("stopped");
    this.#setState("stopped");
  }

  allowDevice(id: string, tokenHash: string): void {
    this.#wanted.set(id, tokenHash);
    this.#send({ t: "device", v: 1, id, tokenHash });
  }

  revokeDevice(id: string): void {
    this.#wanted.delete(id);
    this.#webPush.delete(id);
    this.#apns.delete(id);
    this.#send({ t: "revoke", v: 1, id });
  }

  setWebPush(id: string, endpoint: string | null): void {
    if (endpoint === null) this.#webPush.delete(id);
    else this.#webPush.set(id, endpoint);
    this.#send({ t: "webpush", v: 1, id, endpoint });
  }

  setApnsToken(id: string, target: ApnsTarget | null): void {
    if (target === null) this.#apns.delete(id);
    else this.#apns.set(id, target);
    this.#send(pushTokenMessage(id, target));
  }

  push(devices: readonly string[]): boolean {
    const named = devices.filter((d) => DEVICE_ID.test(d));
    if (!this.isReady || named.length === 0) return false;
    this.#send({ t: "push", v: 1, kind: "decision", devices: named });
    return true;
  }

  activity(counts: LiveCounts): boolean {
    if (!this.isReady) return false;
    this.#send({ t: "activity", v: 1, needsYou: counts.needsYou, working: counts.working });
    return true;
  }

  setPresence(state: RelayPresence, at: number): void {
    this.#presence = { state, at: Math.floor(at) };
    this.#send({ t: "status", v: 1, ...this.#presence });
  }

  keepHook(id: string, kind: HookKind, secret: string, ask: string): boolean {
    if (!this.isReady || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#send({ t: "hook", v: 1, id, kind, secret, ask });
    return true;
  }

  dropHook(id: string): boolean {
    if (!this.isReady || !HOOK_ID.test(id)) return false;
    this.#send({ t: "unhook", v: 1, id });
    return true;
  }

  confirmHook(id: string, ask: string): boolean {
    if (!this.isReady || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#send({ t: "confirm", v: 1, id, ask });
    return true;
  }

  revertHook(id: string, ask: string): boolean {
    if (!this.isReady || !HOOK_ID.test(id) || !HOOK_ASK.test(ask)) return false;
    this.#send({ t: "revert", v: 1, id, ask });
    return true;
  }

  taken(hook: string, id: string): void {
    if (this.isReady) this.#send({ t: "taken", v: 1, hook, id });
  }

  /** No stream of the shell's takes a raw frame from the page: a phone's session takes whole messages (`sendMessage`), and
   *  the pairing door's stream is the shell's alone (item 206h). */
  sendFrame(_stream: number, _payload: Uint8Array): boolean {
    return false;
  }

  /** One whole message for the phone whose session `session` is open on `stream`, sealed in the shell. Rejects with the
   *  shell's word when it was not sent. */
  async sendMessage(stream: number, session: number, message: Uint8Array): Promise<void> {
    if (this.#sessions.get(stream) !== session) throw new Error("closed");
    await this.#deps.invoke("remote_relay_message", { stream, session, message: toBase64(message) });
  }

  closeStream(stream: number): void {
    const known = this.#sessions.delete(stream);
    if (known) void this.#deps.invoke("remote_relay_close", { stream }).catch(() => undefined);
  }

  /** Says a message to the shell while the link runs; one said before the start is said again by `#attached`. */
  #send(message: Record<string, unknown>): void {
    if (!this.#running || this.#early) return;
    void this.#deps.invoke("remote_relay_send", { message }).catch(() => undefined);
  }

  #setState(state: LinkState): void {
    if (this.#state === state) return;
    this.#state = state;
    this.#events.onState(state);
  }

  /** The shell's answer to the start: what the relay must hear, then the state, the sessions still open (a reload's) and
   *  what waited for this page. */
  #attached(attached: unknown): void {
    const a = isObject(attached) ? attached : {};
    for (const id of this.#startedWith) if (!this.#wanted.has(id)) this.#send({ t: "revoke", v: 1, id });
    this.#startedWith = new Set();
    for (const [id, tokenHash] of this.#wanted) this.#send({ t: "device", v: 1, id, tokenHash });
    for (const [id, endpoint] of this.#webPush) this.#send({ t: "webpush", v: 1, id, endpoint });
    for (const [id, target] of this.#apns) this.#send(pushTokenMessage(id, target));
    if (this.#presence) this.#send({ t: "status", v: 1, ...this.#presence });
    if (typeof a.state === "string" && STATES.has(a.state)) this.#setState(a.state as LinkState);
    for (const s of Array.isArray(a.sessions) ? a.sessions : []) {
      if (isObject(s)) this.#handle({ t: "session", ...s });
    }
    for (const event of Array.isArray(a.queued) ? a.queued : []) this.#handle(event);
  }

  #handle(event: unknown): void {
    if (!isObject(event) || !this.#running) return;
    const stream = event.stream;
    switch (event.t) {
      case "state":
        if (typeof event.state === "string" && STATES.has(event.state)) this.#setState(event.state as LinkState);
        if (event.state !== "ready") this.#dropStreams("closed");
        return;
      case "ready": {
        const { hooks, unreadable } = readyLists(event);
        this.#setState("ready");
        this.#events.onHooks?.(hooks);
        this.#events.onUnreadable?.(unreadable);
        return;
      }
      case "relay":
        if (isObject(event.message)) dispatchRelayMessage(event.message, this.#events);
        return;
      case "session":
        if (!isStream(stream) || typeof event.device !== "string" || !DEVICE_ID.test(event.device) || !isSession(event.session)) return;
        this.#sessions.set(stream, event.session);
        this.#events.onSession(stream, event.device, event.session);
        return;
      case "message":
        if (!isStream(stream) || !this.#sessions.has(stream) || typeof event.message !== "string") return;
        try {
          this.#events.onMessage(stream, fromBase64(event.message));
        } catch {
          // Not base64: the shell never sends that, so the stream is ended rather than guessed at.
          this.closeStream(stream);
          this.#events.onClose(stream, "closed");
        }
        return;
      case "close":
        if (!isStream(stream)) return;
        if (this.#sessions.delete(stream)) {
          this.#events.onClose(stream, typeof event.reason === "string" ? event.reason : "closed");
        }
        return;
      default:
        return;
    }
  }

  /** Every stream the page knows ends, as a page socket's do when it drops. */
  #dropStreams(reason: string): void {
    const streams = [...this.#sessions.keys()];
    this.#sessions.clear();
    for (const stream of streams) this.#events.onClose(stream, reason);
  }
}
