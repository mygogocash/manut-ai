// The phone's roads to this Mac, as one link (item 78f-2b, docs/remote-access.md, "The second road: Tailscale"): the
// relay's (`link.ts`) and, while the person has it on, the tailnet's (`door.ts`). The host and the pairing door talk to this
// as they talked to the relay's link alone, so a phone is served the same whichever road it came by: one pairing, one K,
// one challenge for each ask.
//
// - Which devices may come in, and what a new phone hears about the Mac, go to every road, and to a road added later as
//   they are then.
// - Each road numbers its own streams, so two roads can use the same number. The host sees one number space: a stream
//   keeps its own number when no other stream has it, and otherwise is given one that is free. A frame or a close the host
//   sends goes back down the road its stream came by, under that road's own number.
// - A road taken away closes every stream that came by it, as its phones see their socket close.
// - A road whose streams end in the shell (the relay's since item 206d, shellRelay.ts, and the doors' since item 206g,
//   door.ts) hands the host a phone's session already open (`onSession`) and each whole message on it (`onMessage`), and
//   takes each message to send whole (`sendMessage`): its frames never reach the page. The pairing door's streams still
//   come as frames.
import type { ApnsTarget } from "@manut/remote-channel";
import type { LinkEvents, RelayPresence } from "./link";
import type { LiveCounts } from "./live";
import type { RoadEvents } from "./door";

/** What the host hears from the roads: every road's streams and frames, and the sessions a road answers in the shell. */
export interface HostRoadEvents extends RoadEvents {
  onSession?(stream: number, device: string, session: number): void;
  onMessage?(stream: number, message: Uint8Array): void;
}

/** What a road does for the host: the relay's link and the door both. */
export interface Road {
  start(): void;
  stop(): void;
  allowDevice(id: string, tokenHash: string): void;
  revokeDevice(id: string): void;
  setPresence(state: RelayPresence, at: number): void;
  sendFrame(stream: number, payload: Uint8Array): boolean;
  closeStream(stream: number): void;
  /** Push (items 78d and 241) is the relay's alone: the door has none of it. */
  setWebPush?(id: string, endpoint: string | null): void;
  setApnsToken?(id: string, target: ApnsTarget | null): void;
  push?(devices: readonly string[]): boolean;
  /** The Live Activity's counts (item 242), the relay's alone too. */
  activity?(counts: LiveCounts): boolean;
  /** One whole message for a session the road answers in the shell (item 206d); a road with none has no such session. */
  sendMessage?(stream: number, session: number, message: Uint8Array): Promise<void>;
}

export type RoadName = "relay" | "door" | "local";

export class Roads {
  readonly #events: HostRoadEvents;
  readonly #roads = new Map<RoadName, Road>();
  readonly #devices = new Map<string, string>();
  readonly #webPush = new Map<string, string>();
  readonly #apns = new Map<string, ApnsTarget>();
  #presence: [RelayPresence, number] | null = null;
  /** The host's number for each road's stream, and the way back. */
  readonly #local = new Map<string, number>();
  readonly #remote = new Map<number, { road: RoadName; stream: number }>();
  readonly #random: () => number;

  constructor(events: HostRoadEvents, random: () => number = () => Math.floor(Math.random() * 0x1_0000_0000)) {
    this.#events = events;
    this.#random = random;
  }

  /** The events a road is built with: its streams, under the host's numbers. */
  eventsFor(road: RoadName): Pick<LinkEvents, "onOpen" | "onFrame" | "onClose"> & Required<Pick<HostRoadEvents, "onSession" | "onMessage">> {
    return {
      onOpen: (stream, device) => {
        const local = this.#take(road, stream);
        this.#events.onOpen(local, device);
      },
      onSession: (stream, device, session) => {
        const local = this.#take(road, stream);
        this.#events.onSession?.(local, device, session);
      },
      onMessage: (stream, message) => {
        const local = this.#local.get(`${road}:${stream}`);
        if (local !== undefined) this.#events.onMessage?.(local, message);
      },
      onFrame: (stream, payload) => {
        const local = this.#local.get(`${road}:${stream}`);
        if (local !== undefined) this.#events.onFrame(local, payload);
      },
      onClose: (stream, reason) => {
        const key = `${road}:${stream}`;
        const local = this.#local.get(key);
        if (local === undefined) return;
        this.#local.delete(key);
        this.#remote.delete(local);
        this.#events.onClose(local, reason);
      },
    };
  }

  /** The host's number for `road`'s new `stream`: its own when free, else a free one. */
  #take(road: RoadName, stream: number): number {
    const key = `${road}:${stream}`;
    const had = this.#local.get(key);
    if (had !== undefined) {
      // a road that opens a number it already has open: the old stream is gone, as a replaced socket's is
      this.#remote.delete(had);
    }
    let local = stream;
    while (this.#remote.has(local)) local = this.#random() >>> 0;
    this.#local.set(key, local);
    this.#remote.set(local, { road, stream });
    return local;
  }

  /** Adds `road` (or puts it in place of the one of that name), telling it the devices and the Mac's state as they are. */
  setRoad(name: RoadName, road: Road): void {
    if (this.#roads.has(name)) this.removeRoad(name);
    this.#roads.set(name, road);
    for (const [id, hash] of this.#devices) road.allowDevice(id, hash);
    for (const [id, endpoint] of this.#webPush) road.setWebPush?.(id, endpoint);
    for (const [id, target] of this.#apns) road.setApnsToken?.(id, target);
    if (this.#presence) road.setPresence(...this.#presence);
  }

  /** Takes `name` away: every stream that came by it is closed to the host, then the road stops. */
  removeRoad(name: RoadName, reason = "closed"): void {
    const road = this.#roads.get(name);
    if (!road) return;
    this.#roads.delete(name);
    for (const [local, at] of [...this.#remote]) {
      if (at.road !== name) continue;
      this.#remote.delete(local);
      this.#local.delete(`${name}:${at.stream}`);
      this.#events.onClose(local, reason);
    }
    road.stop();
  }

  has(name: RoadName): boolean {
    return this.#roads.has(name);
  }

  /** The road the host's `stream` came by, or null for a stream this has not got (item 108i: a move over the relay is held to the
   *  relay's smaller limit, and the machine asks which road a channel is on rather than take anyone's word for it). */
  roadOf(stream: number): RoadName | null {
    return this.#remote.get(stream)?.road ?? null;
  }

  start(): void {
    for (const r of this.#roads.values()) r.start();
  }

  stop(): void {
    for (const name of [...this.#roads.keys()]) this.removeRoad(name);
  }

  allowDevice(id: string, tokenHash: string): void {
    this.#devices.set(id, tokenHash);
    for (const r of this.#roads.values()) r.allowDevice(id, tokenHash);
  }

  revokeDevice(id: string): void {
    this.#devices.delete(id);
    this.#webPush.delete(id);
    this.#apns.delete(id);
    for (const r of this.#roads.values()) r.revokeDevice(id);
  }

  /** A phone's push address, to every road that pushes (the relay's), and to one added later. */
  setWebPush(id: string, endpoint: string | null): void {
    if (endpoint === null) this.#webPush.delete(id);
    else this.#webPush.set(id, endpoint);
    for (const r of this.#roads.values()) r.setWebPush?.(id, endpoint);
  }

  /** A phone's APNs token (item 241), as its push address goes: to every road that pushes, and to one added later. */
  setApnsToken(id: string, target: ApnsTarget | null): void {
    if (target === null) this.#apns.delete(id);
    else this.#apns.set(id, target);
    for (const r of this.#roads.values()) r.setApnsToken?.(id, target);
  }

  /** Hands the Live Activity's counts to every road that pushes (item 242); true when one took them. */
  activity(counts: LiveCounts): boolean {
    let sent = false;
    for (const r of this.#roads.values()) sent = (r.activity?.(counts) ?? false) || sent;
    return sent;
  }

  /** Asks every road that pushes to wake `devices`; true when one took it. */
  push(devices: readonly string[]): boolean {
    let sent = false;
    for (const r of this.#roads.values()) sent = (r.push?.(devices) ?? false) || sent;
    return sent;
  }

  setPresence(state: RelayPresence, at: number): void {
    this.#presence = [state, at];
    for (const r of this.#roads.values()) r.setPresence(state, at);
  }

  /** A frame down the road `stream` came by, under that road's number. */
  sendFrame(stream: number, payload: Uint8Array): boolean {
    const at = this.#remote.get(stream);
    const road = at && this.#roads.get(at.road);
    return !!(at && road && road.sendFrame(at.stream, payload));
  }

  /** One whole message down the road `stream` came by, for a session that road answers in the shell. Rejects when the
   *  stream is gone or its road has no such session, so the host ends the stream as it does for a seal that failed. */
  async sendMessage(stream: number, session: number, message: Uint8Array): Promise<void> {
    const at = this.#remote.get(stream);
    const road = at && this.#roads.get(at.road);
    if (!at || !road?.sendMessage) throw new Error("closed");
    await road.sendMessage(at.stream, session, message);
  }

  /** The host closes `stream`: its road closes it, and the host hears nothing back for it. */
  closeStream(stream: number): void {
    const at = this.#remote.get(stream);
    if (!at) return;
    this.#remote.delete(stream);
    this.#local.delete(`${at.road}:${at.stream}`);
    this.#roads.get(at.road)?.closeStream(at.stream);
  }
}
