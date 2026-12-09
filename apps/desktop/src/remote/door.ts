// The phone's second road on the page's side (item 78f-2b, docs/remote-access.md, "The second road: Tailscale"): the
// shell's door (`src-tauri/src/remote_door.rs`, 127.0.0.1 behind `tailscale serve`) seen as a link, with the same methods
// the relay's link has, so the host serves a phone that came by the tailnet exactly as one that came by the relay.
//
// The shell holds the door. It is told which devices may come in (the same ids and token hashes the relay is told) and what
// a new phone hears about the Mac. Since item 206g (src-tauri/src/remote_door_link.rs) it also answers every paired phone's
// session itself, as it does on the relay: the page is handed the session once it is open (`session`) and each whole
// message (`message`), and hands back each whole message to send (`DoorShell.message`); it never holds a frame of a phone's
// session, its K or the session's keys. Since item 206h the pairing door's stream ends in the shell too
// (src-tauri/src/remote_pairing.rs), so a shell sends no `open` or `frame`, and the page sends it no frame. A reload of the
// page leaves the door and its sessions running: the next page's `on` attaches to it and is handed the sessions still open
// and what waited (`openInOrder`). Bytes cross the Tauri channel in standard base64.
//
// `DoorShell` is the shell's side behind one interface, so the tests drive the link with a stand-in. A stand-in with no
// `message` is the page-session path the web build's preview and the host's tests use: every stream comes as frames, and
// the page's own sessions answer them.
import type { LinkEvents, RelayPresence } from "./link";
import type { HostRoadEvents } from "./roads";

/** What the shell hands the page over the door's channel. */
export type DoorEvent =
  | { t: "open"; stream: number; device: string }
  | { t: "frame"; stream: number; data: string }
  | { t: "session"; stream: number; device: string; session: number }
  | { t: "message"; stream: number; message: string }
  | { t: "close"; stream: number; reason: string };

/** What the shell hands back with a door it opened or a page attached to: the phones' sessions still open on a door a reload
 *  left running, and the events that waited for the page. */
export interface DoorAttached {
  sessions?: unknown;
  queued?: unknown;
}

/** The start of the shell's answer when Tailscale refused to serve a door a reload left running (`DOOR_KEPT` in
 *  `remote_door_link.rs`). That door and its sessions are still running, so the host must not stop them. */
export const DOOR_KEPT = "door_kept: ";

/** A refused reuse of the running door: the door stays, and only this page's attempt is over. */
export class DoorKeptError extends Error {}

/** The shell's door commands (`tailscale_door_on` and the rest). */
export interface DoorShell<Served = { name: string; port: number }> {
  /** Starts the door and has Tailscale serve it; the Mac's tailnet name and the door's port. Rejects with why it did not. */
  on(hostId: string, origin: string, onEvent: (e: DoorEvent) => void): Promise<Served>;
  off(): Promise<void>;
  devices(list: { id: string; tokenHash: string }[]): Promise<boolean>;
  status(state: RelayPresence): Promise<boolean>;
  /** A raw frame for `stream`: only a stand-in for the page-session path has it, since no stream of the shell's takes one. */
  send?(stream: number, data: string): Promise<boolean>;
  close(stream: number): Promise<boolean>;
  /** One whole message (standard base64) for the phone whose session `session` the shell holds open on `stream`, sealed in
   *  the shell. Rejects with the shell's word when it was not sent. A stand-in without it holds no session in a shell. */
  message?(stream: number, session: number, data: string): Promise<void>;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const DEVICE_ID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const isStream = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
const isSession = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** Opens the shell's door with `open`, which is handed the channel's listener, and gives `onEvent` what the shell's answer
 *  carries (each session still open, then each event that waited) before the events that came over the channel while the
 *  answer was on its way, in the order they came; after that, each as it comes. So a message never reaches the page before
 *  the session it belongs to. */
export async function openInOrder<T extends { attached?: DoorAttached }>(open: (listen: (e: unknown) => void) => Promise<T>, onEvent: (e: DoorEvent) => void): Promise<T> {
  let early: unknown[] | null = [];
  let answer: T;
  try {
    answer = await open((e) => {
      if (early) early.push(e);
      else onEvent(e as DoorEvent);
    });
  } catch (error) {
    early = null;
    throw error;
  }
  const attached = isObject(answer.attached) ? answer.attached : {};
  for (const s of Array.isArray(attached.sessions) ? attached.sessions : []) if (isObject(s)) onEvent({ ...s, t: "session" } as DoorEvent);
  for (const q of Array.isArray(attached.queued) ? attached.queued : []) onEvent(q as DoorEvent);
  const waiting = early;
  early = null;
  for (const e of waiting) onEvent(e as DoorEvent);
  return answer;
}

export const toBase64 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export const fromBase64 = (s: string): Uint8Array | null => {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
};

/** The events the host hands a road: a stream opened, a frame on it, and its close. */
export type RoadEvents = Pick<LinkEvents, "onOpen" | "onFrame" | "onClose">;

/** What a door hands the host: a road's events, and a session the shell holds with each whole message on it. */
type DoorRoadEvents = RoadEvents & Pick<HostRoadEvents, "onSession" | "onMessage">;

export class DoorLink<Served = { name: string; port: number }> {
  readonly #shell: DoorShell<Served>;
  readonly #hostId: string;
  readonly #origin: string;
  readonly #events: DoorRoadEvents;
  readonly #devices = new Map<string, string>();
  /** The sessions the shell holds on this door, by stream, so a message names exactly the session it was meant for. */
  readonly #sessions = new Map<number, number>();
  #presence: RelayPresence = "available";
  #open = false;
  /** From the start of `open` until `stop`: the events of a door being opened or attached to are read, those after its stop
   *  are not. */
  #live = false;
  /** Set when the shell's door was left running on purpose, so `stop` does not turn it off. */
  #kept = false;

  constructor(p: { shell: DoorShell<Served>; hostId: string; origin: string; events: DoorRoadEvents }) {
    this.#shell = p.shell;
    this.#hostId = p.hostId;
    this.#origin = p.origin;
    this.#events = p.events;
  }

  /** Starts the door and Tailscale's serving of it, then tells it the devices and the Mac's state as they are now. */
  async open(): Promise<Served> {
    this.#live = true;
    const served = await this.#shell.on(this.#hostId, this.#origin, (e) => this.#heard(e));
    this.#open = true;
    await this.#shell.devices(this.#list());
    await this.#shell.status(this.#presence);
    return served;
  }

  #heard(event: DoorEvent): void {
    // Anything not of the shell's shapes is dropped: a stream number, a device id and a session id are each checked.
    const e = event as unknown;
    if (!this.#live || !isObject(e) || !isStream(e.stream)) return;
    const stream = e.stream;
    // Raw streams come only on the page-session path, a stand-in with no shell sessions: a shell sends none since item 206h.
    const raw = !this.#shell.message;
    if (raw && e.t === "open" && typeof e.device === "string") this.#events.onOpen(stream, e.device);
    else if (raw && e.t === "frame" && typeof e.data === "string") {
      const bytes = fromBase64(e.data);
      if (bytes) this.#events.onFrame(stream, bytes);
    } else if (e.t === "session" && typeof e.device === "string" && DEVICE_ID.test(e.device) && isSession(e.session)) {
      this.#sessions.set(stream, e.session);
      this.#events.onSession?.(stream, e.device, e.session);
    } else if (e.t === "message" && typeof e.message === "string" && this.#sessions.has(stream)) {
      const bytes = fromBase64(e.message);
      if (bytes) this.#events.onMessage?.(stream, bytes);
      else {
        // Not base64: the shell never sends that, so the stream is ended rather than guessed at.
        this.closeStream(stream);
        this.#events.onClose(stream, "closed");
      }
    } else if (e.t === "close") {
      this.#sessions.delete(stream);
      this.#events.onClose(stream, typeof e.reason === "string" ? e.reason : "closed");
    }
  }

  #list(): { id: string; tokenHash: string }[] {
    return [...this.#devices].map(([id, tokenHash]) => ({ id, tokenHash }));
  }

  start(): void {}

  /** Lets go of a door the shell keeps running (a refused reuse): the next `stop` ends this link only. */
  keep(): void {
    this.#kept = true;
  }

  /** Tailscale stops serving the door, and the door closes every phone. */
  stop(): void {
    this.#open = false;
    this.#live = false;
    this.#sessions.clear();
    if (!this.#kept) void this.#shell.off().catch(() => undefined);
  }

  allowDevice(id: string, tokenHash: string): void {
    this.#devices.set(id, tokenHash);
    if (this.#open) void this.#shell.devices(this.#list()).catch(() => undefined);
  }

  revokeDevice(id: string): void {
    this.#devices.delete(id);
    if (this.#open) void this.#shell.devices(this.#list()).catch(() => undefined);
  }

  setPresence(state: RelayPresence, _at: number): void {
    this.#presence = state;
    if (this.#open) void this.#shell.status(state).catch(() => undefined);
  }

  sendFrame(stream: number, payload: Uint8Array): boolean {
    if (!this.#open || !this.#shell.send) return false;
    void this.#shell.send(stream, toBase64(payload)).catch(() => undefined);
    return true;
  }

  /** One whole message for the phone whose session `session` the shell holds open on `stream`. Rejects when it was not
   *  sent (another session on that number, a door with no shell sessions, or the shell's refusal), and the host then ends
   *  the stream. */
  async sendMessage(stream: number, session: number, message: Uint8Array): Promise<void> {
    // While the door opens too: a reload's sessions come with the shell's answer, before `on` resolves.
    if (!this.#live || !this.#shell.message || this.#sessions.get(stream) !== session) throw new Error("closed");
    await this.#shell.message(stream, session, toBase64(message));
  }

  closeStream(stream: number): void {
    this.#sessions.delete(stream);
    // While the door opens too, so a stream the host refuses as it is handed over is closed at the shell.
    if (this.#live) void this.#shell.close(stream).catch(() => undefined);
  }
}
