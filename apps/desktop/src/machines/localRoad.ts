// The desktop's road order with the local network in it (item 108j, docs/multi-machine.md part 3, "Which road a client
// takes"): the local road first, the tailnet beside it, and the relay 1.5 seconds behind, as 78f-2c's phone is. Desktop only:
// the browser page has no way to dial a local address, and neither content policy names one (R10).
//
// A local address is a hint, and the key says who the machine is (R10):
// - It is learned only inside the opened channel, from the machine's `road` message, so nothing on the network can tell the
//   desktop where a machine is. It is kept in memory for this run of the app and never written down: a stale address on
//   another network costs a failed dial, never a wrong machine.
// - A road wins only after the machine on it has proved K and this paired machine's host id. The hello that opens a road
//   is all that is sent before then; a socket that says `ready` and cannot prove K is dropped and the other roads go on, so
//   a stranger at a stale address can neither carry a session nor hold the relay back.
// - The door token never goes on the local road, which is not encrypted: anyone on the network could take it there and use
//   it at the door and at the relay. Its hello is the shell's, a proof made with the token's SHA-256 (`localKey`), which is
//   all this page hands the shell for it. The tailnet's and the relay's hellos carry the token, as they did, inside TLS.
// - A road never changes a level: the machine reads the level from the channel's device id, whichever road it came by.
import { dialRelay, proveSession, relayUrl, tailnetUrl, systemTimers, type PairedMac, type PhoneConnect, type RelayPipe, type SessionEnd, type Timers, type MacSession } from "@manut/machine-client";
import { toBase64Url } from "@manut/remote-channel";
import { localConnect, type LocalSocketShell } from "./localSocket";

/** What the shell needs to say a machine's local hello for this device: base64url of the door token's SHA-256, which is the
 *  hash the machine's door holds and the key of the proof (src-tauri/src/remote_door.rs, `local_proof`). */
export async function localKey(doorToken: Uint8Array): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", doorToken.slice())));
}

/** The relay starts this long after the faster roads, as 78f-2c's phone starts it after the tailnet. */
export const RELAY_HEAD_START_MS = 1_500;

/** The native boundary checks these again before it connects. The only port is 47101, the one a local door listens on (`PORT` in
 *  src-tauri/src/local_door.rs), written into both patterns below. Zone numbers belong only to IPv6 link-local addresses. */
export function privateEndpoint(value: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):47101$/.exec(value);
  if (v4) {
    const parts = v4.slice(1).map(Number);
    // No leading zeros (a number a lookup could read another way) and nothing above 255.
    if (v4.slice(1).some((p) => String(Number(p)) !== p) || parts.some((n) => n > 255)) return false;
    const [a, b] = parts;
    return a === 10 || a === 172 && b! >= 16 && b! <= 31 || a === 192 && b === 168 || a === 169 && b === 254;
  }
  const v6 = /^\[([a-fA-F0-9:]+)(?:%([1-9][0-9]{0,9}))?\]:47101$/.exec(value);
  if (!v6) return false;
  try {
    const ip = new URL(`http://[${v6[1]}]`).hostname;
    const link = /^\[fe[89ab]/i.test(ip);
    // fd7a:115c:a1e0::/48 is Tailscale's own range: the tailnet's, and not a private network of this machine's (local_door.rs)
    const unique = /^\[fd/i.test(ip) && !/^\[fd7a:115c:a1e0:/i.test(ip);
    return (link || unique) && (!v6[2] || link);
  } catch { return false; }
}

/** What each paired machine last said of its local door, in memory only. */
export class LocalHints {
  readonly #byHost = new Map<string, readonly string[]>();

  get(host: string): readonly string[] {
    return this.#byHost.get(host) ?? [];
  }

  /** The `local` of a `road` message from an opened channel: a list of addresses, or null when the door is off. Anything
   *  else, and a list with one address that is not a private one on the port, changes nothing. */
  heard(host: string, value: unknown): void {
    if (value === null) this.#byHost.delete(host);
    else if (Array.isArray(value) && value.length > 0 && value.length <= 16
      && value.every((a) => typeof a === "string" && a.length <= 128 && privateEndpoint(a))) this.#byHost.set(host, [...value]);
  }
}

type Opened = { ok: true; session: MacSession } | { ok: false; end: SessionEnd };

/** Local first and the tailnet beside it, then the relay `RELAY_HEAD_START_MS` later, or at once when the others have all
 *  turned the desktop away. The first road that proves K carries the session and the others are closed. Turned away by
 *  every road, the relay's reason is the one said, since it names what the machine decided. */
export async function openDesktopSession(p: { origin: string; connect: PhoneConnect; shell: LocalSocketShell; hints: LocalHints; timers?: Timers }, mac: PairedMac): Promise<Opened> {
  const timers = p.timers ?? systemTimers;
  const tail = mac.tailnet ? tailnetUrl(mac.tailnet, mac.hostId) : null;
  const relay = relayUrl(p.origin, mac.hostId);
  // Made before any road starts, so the roads still start in their order: local, then the tailnet, then the relay. Without
  // it there is no local hello to say, and the other roads are taken as for a machine with no local door.
  const known = p.hints.get(mac.hostId);
  const key = known.length > 0 ? await localKey(mac.doorToken).catch(() => null) : null;
  const local = key === null ? [] : known.map((address) => ({ address, key }));
  const hello = { device: mac.deviceId, token: toBase64Url(mac.doorToken) };
  return new Promise((resolve) => {
    let done = false, pending = 0, relayStarted = false;
    let head: unknown = null;
    let relayEnd: SessionEnd | null = null, otherEnd: SessionEnd | null = null;
    const pipes = new Set<RelayPipe>();
    const finish = (result: Opened) => {
      done = true;
      if (head !== null) timers.clear(head);
      resolve(result);
    };
    const start = (url: string, connect: PhoneConnect, road: "local" | "tailnet" | "relay") => {
      pending++;
      let own: RelayPipe | null = null;
      void (async (): Promise<Opened> => {
        // On the local road the shell says the hello, with the proof: this page sends nothing before `ready`.
        const dialled = await dialRelay({ connect, url, hello: road === "local" ? null : hello, timers });
        if (!dialled.ok) return dialled;
        if (done) { dialled.pipe.close(); return { ok: false, end: { why: "closed" } }; }
        own = dialled.pipe;
        pipes.add(dialled.pipe);
        return proveSession(mac, dialled.pipe, timers, road, (value) => p.hints.heard(mac.hostId, value));
      })().catch((): Opened => ({ ok: false, end: { why: "lost" } })).then((result) => {
        pending--;
        if (done) { if (result.ok) result.session.close(); return; }
        if (result.ok) {
          for (const pipe of pipes) if (pipe !== own) pipe.close();
          return finish(result);
        }
        if (road === "relay") relayEnd = result.end;
        else otherEnd = result.end;
        if (pending > 0) return;
        if (!relayStarted && relay) { if (head !== null) timers.clear(head); startRelay(); }
        else finish({ ok: false, end: relayEnd ?? otherEnd ?? { why: "lost" } });
      });
    };
    const startRelay = () => {
      if (done || relayStarted || !relay) return;
      relayStarted = true;
      start(relay, p.connect, "relay");
    };
    for (const { address, key } of local) start(address, localConnect(p.shell, address, mac.hostId, mac.deviceId, key), "local");
    if (tail) start(tail, p.connect, "tailnet");
    if (pending && relay) head = timers.set(startRelay, RELAY_HEAD_START_MS);
    else if (relay) startRelay();
    else if (!pending) finish({ ok: false, end: { why: "lost" } });
  });
}
