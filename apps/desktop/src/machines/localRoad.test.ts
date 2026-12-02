// The desktop's road order with the local network in it (item 108j, rules R9 and R10): the local road first, the tailnet
// beside it, and the relay 1.5 seconds behind; an address learned only inside the channel and kept in memory; a road that
// wins only after the machine on it proved K and this paired machine's host id; and a connection that is exactly the shared
// client's until a machine has said where its local door is. The sockets are scripted (packages/machine-client/test/kit.ts):
// the test is the machine on each road, and reads what the desktop sent to it.
import { acceptSession, importSharedSecret, newPairingGrant, toBase64Url } from "@manut/remote-channel";
import { PING_MS, type PairedMac } from "@manut/machine-client";
import { describe, expect, it } from "vitest";
import { ManualClock, ORIGIN, Sockets, macSession, readJson, sayJson, settle, ScriptedSocket } from "../../../../packages/machine-client/test/kit";
import { desktopBackend } from "./client";
import { memoryMachineKeyring } from "./keys";
import { LocalHints, localKey, openDesktopSession, privateEndpoint, RELAY_HEAD_START_MS } from "./localRoad";
import { fromBase64, toBase64 } from "../remote/door";
import type { LocalSocketShell } from "./localSocket";

async function setup() {
  const grant = newPairingGrant();
  const k = await importSharedSecret(grant.secret);
  const mac: PairedMac = { hostId: toBase64Url(crypto.getRandomValues(new Uint8Array(32))), deviceId: grant.deviceId,
    doorToken: grant.doorToken, k, credentialId: new Uint8Array(16), rpId: "phone.manut.test", pairedAt: 0 };
  const native = new Sockets(), page = new Sockets(), timers = new ManualClock(), hints = new LocalHints();
  const events: string[] = [];
  const dialled: string[] = [];
  /** What each local connect was handed, and every string the page handed the shell for the local road, as given. */
  const connects: { address: string; host: string; device: string; key: string }[] = [];
  const handed: string[] = [];
  const sockets = new Map<number, ScriptedSocket>();
  // The shell's side: what the page asks of it (connect, send, close) and what it tells the page back, over the same
  // scripted socket a machine's door would be. The shell's own hello, a proof (local_socket.rs), is the shell's and not
  // the page's: it is not on this scripted socket, which holds what the page sent through the shell.
  const shell: LocalSocketShell = {
    async connect(address, host, device, key, heard) {
      expect(host).toBe(mac.hostId);
      events.push("local");
      dialled.push(address);
      connects.push({ address, host, device, key });
      handed.push(address, host, device, key);
      const socket = native.connect(address), id = sockets.size + 1;
      sockets.set(id, socket);
      socket.onmessage = ({ data }) => heard(typeof data === "string" ? { t: "text", data } : { t: "binary", data: toBase64(new Uint8Array(data as ArrayBuffer)) });
      socket.onclose = ({ code }) => heard({ t: "close", code });
      return id;
    },
    async send(id, data, binary) { handed.push(data); sockets.get(id)!.send(binary ? fromBase64(data)! : data); return true; },
    async close(id) { sockets.get(id)!.close(); },
  };
  // a road is the tailnet's when its host is a `.ts.net` name, read from the parsed address and not by searching its text
  const connect = (url: string) => { events.push(new URL(url).hostname.endsWith(".ts.net") ? "tailnet" : "relay"); return page.connect(url); };
  const params = { origin: ORIGIN, shell, hints, timers, connect };
  return { mac, native, page, timers, hints, events, dialled, connects, handed, shell, connect, params, secrets: new Map([[mac.deviceId, k]]) };
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const holds = (hay: Uint8Array, needle: Uint8Array) => hay.some((_, i) => needle.every((n, j) => hay[i + j] === n));
const address = "192.168.1.20:47101";
const ready = JSON.stringify({ t: "ready", v: 1 });

describe("what an address must be to be dialled", () => {
  it("accepts only R9's private endpoints on the fixed port, as the shell does, including a scoped IPv6 link-local one", () => {
    for (const ip of [address, "10.0.0.1:47101", "10.255.255.255:47101", "172.16.0.1:47101", "172.31.255.255:47101", "192.168.0.0:47101", "169.254.1.1:47101",
      "[fd00::1]:47101", "[fd12:3456:789a::1]:47101", "[fe80::1%4]:47101", "[fe80::1]:47101", "[febf::1%12]:47101",
      // the ranges beside Tailscale's own fd7a:115c:a1e0::/48 stay private ones
      "[fd7a:115c:a1e1::1]:47101", "[fd7a:115d:a1e0::1]:47101", "[fd79:115c:a1e0::1]:47101"]) expect(privateEndpoint(ip), ip).toBe(true);
    for (const ip of ["0.0.0.0:47101", "[::]:47101", "8.8.8.8:47101", "127.0.0.1:47101", "[::1]:47101", "[fc00::1]:47101", "[fec0::1]:47101", "[::ffff:c0a8:101]:47101",
      "[2001:4860::1]:47101", "[fd00::1%4]:47101", "192.168.1.1:80", "192.168.1.1:47100", "192.168.1.1", "shop.local:47101", "172.15.255.255:47101", "172.32.0.1:47101",
      "192.168.1.999:47101", "010.0.0.1:47101", "10.0.0.1:047101", " 10.0.0.1:47101", "10.0.0.1:47101 ", "http://10.0.0.1:47101", "100.64.0.1:47101", "169.253.0.1:47101", "", "[fe80::1%0]:47101",
      // Tailscale's own two ranges are the tailnet's, not this machine's network
      "[fd7a:115c:a1e0::1]:47101", "[fd7a:115c:a1e0:ab12:4843:cd96:6200:1]:47101", "[FD7A:115C:A1E0::]:47101"]) {
      expect(privateEndpoint(ip), ip).toBe(false);
    }
  });

  it("keeps what a machine says of its door for that machine only, in memory, and ignores what does not read", () => {
    const hints = new LocalHints();
    hints.heard("one", [address]);
    expect(hints.get("one")).toEqual([address]);
    expect(hints.get("two")).toEqual([]);
    // none of these changes what is kept: a public address among good ones, a wrong type, an empty list, too many, too long
    for (const bad of [[address, "8.8.8.8:47101"], undefined, "192.168.1.20:47101", {}, [], Array.from({ length: 17 }, () => address), [address, 7], [`${"1".repeat(130)}:47101`]]) {
      hints.heard("one", bad);
      expect(hints.get("one"), JSON.stringify(bad)).toEqual([address]);
    }
    // a new list replaces the old, and null (the door is off) takes it away
    hints.heard("one", ["10.0.0.5:47101", "[fd12::5]:47101"]);
    expect(hints.get("one")).toEqual(["10.0.0.5:47101", "[fd12::5]:47101"]);
    hints.heard("one", null);
    expect(hints.get("one")).toEqual([]);
    expect(new LocalHints().get("one")).toEqual([]);
  });
});

describe("the desktop's native local road", () => {
  it("learns an address only from inside the opened channel, and not from a message sent before the channel is open", async () => {
    const h = await setup();
    const opening = openDesktopSession(h.params, h.mac);
    const relay = await h.page.next();
    await relay.hello();
    // before the channel: a `road` message in the clear, as anything on the path could send one, is not read
    relay.deliver(JSON.stringify({ t: "road", local: [address] }));
    await settle();
    expect(h.hints.get(h.mac.hostId)).toEqual([]);
    relay.deliver(ready);
    const channel = await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok).toBe(true);
    // inside it, the machine's word is taken, and a message of another type with a `local` field is not
    await sayJson(relay, channel, { t: "event", local: ["10.9.9.9:47101"] });
    await settle();
    expect(h.hints.get(h.mac.hostId)).toEqual([]);
    await sayJson(relay, channel, { t: "road", name: null, local: [address] });
    await settle();
    expect(h.hints.get(h.mac.hostId)).toEqual([address]);
    expect(h.hints.get("another-host")).toEqual([]);
    expect(new LocalHints().get(h.mac.hostId)).toEqual([]);
    await sayJson(relay, channel, { t: "road", name: null, local: null });
    await settle();
    expect(h.hints.get(h.mac.hostId)).toEqual([]);
    if (result.ok) result.session.close();
  });

  it("starts local with the tailnet beside it and the relay after 1500 ms, and a socket that only says ready wins nothing", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, { ...h.mac, tailnet: { name: "mini.tail1234.ts.net", port: 47100 } });
    const local = await h.native.next(), tail = await h.page.next();
    expect(h.events).toEqual(["local", "tailnet"]);
    // anything on the network can say ready; it must still answer the channel's hello with K to carry the session
    local.deliver(ready);
    await local.frame();
    h.timers.advance(RELAY_HEAD_START_MS - 1); expect(h.events).toEqual(["local", "tailnet"]);
    h.timers.advance(1); const relay = await h.page.next();
    expect(h.events).toEqual(["local", "tailnet", "relay"]);
    await relay.hello(); relay.deliver(ready);
    await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok && result.session.road).toBe("relay");
    await settle(); expect(local.closed).not.toBeNull();
    tail.shut(1006);
    if (result.ok) result.session.close();
  });

  it("sends nothing but the hello to a machine that has not proved K, and drops a road whose machine proves another host id, then falls back", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, h.mac);
    const local = await h.native.next();
    local.deliver(ready);
    const hello = await local.frame();
    // a door that holds the same K but answers as another machine
    const other = await acceptSession(hello, { hostId: toBase64Url(new Uint8Array(32).fill(4)), secretFor: (id) => h.secrets.get(id) });
    local.deliver(other.welcome);
    const relay = await h.page.next();
    await settle();
    // the channel's hello was all the page sent it (the door's hello is the shell's own): no finish, no request
    expect(local.sent).toHaveLength(1);
    expect(local.frames()).toHaveLength(1);
    expect(local.closed).not.toBeNull();
    await relay.hello(); relay.deliver(ready);
    await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening; expect(result.ok && result.session.road).toBe("relay");
    if (result.ok) result.session.close();
  });

  it("carries the session by the local road when its machine proves K, and never starts the relay", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, h.mac);
    const local = await h.native.next(); local.deliver(ready);
    await macSession(local, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening; expect(result.ok && result.session.road).toBe("local");
    h.timers.advance(RELAY_HEAD_START_MS); expect(h.page.opened).toHaveLength(0);
    expect(h.events).toEqual(["local"]);
    if (result.ok) result.session.close();
  });

  /** The blocker this road was fixed for (item 108j): the door token went in the local hello, in the clear. Everything the
   *  page hands the shell for a whole session by the local road (what it connects with, the channel's records both ways, a
   *  keepalive, the close) is read here, and none of it holds the token, as bytes or as base64url, base64 or hex, and the
   *  proof's key only where the shell is handed it. The shell sends nothing of its own but its proof hello
   *  (src-tauri/src/local_socket.rs, whose test reads the wire). */
  it("hands the shell the key of the proof and never the door token, for a whole session by the local road", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, h.mac);
    const local = await h.native.next();
    local.deliver(ready);
    const channel = await macSession(local, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    if (!result.ok) throw new Error("not opened");
    expect(result.session.road).toBe("local");
    const asking = result.session.request({ t: "list" });
    const request = await readJson(local, channel);
    await sayJson(local, channel, { t: "chats", id: request.id, chats: [] });
    expect(await asking).toMatchObject({ t: "chats" });
    h.timers.advance(PING_MS);
    await settle();
    result.session.close();
    await settle();
    const token = h.mac.doorToken;
    const forms = (b: Uint8Array) => [toBase64Url(b), toBase64(b), toBase64(b).replace(/=+$/, ""), hex(b), hex(b).toUpperCase()];
    expect(h.handed.length).toBeGreaterThan(4);
    for (const value of h.handed) for (const form of forms(token)) expect(value.includes(form), `handed ${value.slice(0, 40)}`).toBe(false);
    // The proof's key, the token's SHA-256, goes to the shell once, to make the hello with, and on no message after it:
    // whoever holds it can make a hello of their own, so on the wire it would open the door as the token did.
    const key = new Uint8Array(await crypto.subtle.digest("SHA-256", token.slice()));
    expect(h.handed.filter((value) => forms(key).some((form) => value.includes(form)))).toEqual([toBase64Url(key)]);
    for (const data of local.sent) {
      if (typeof data === "string") for (const form of [...forms(token), ...forms(key)]) expect(data.includes(form)).toBe(false);
      else for (const secret of [token, key]) expect(holds(data, secret), "a frame holds the token's or the key's bytes").toBe(false);
    }
    // what it handed is the token's SHA-256, the machine door's own key, and its only words were the keepalive
    expect(h.connects).toEqual([{ address, host: h.mac.hostId, device: h.mac.deviceId, key: await localKey(token) }]);
    expect(local.sent.filter((d) => typeof d === "string")).toEqual(["ping"]);
  });

  it("does not use the local road for a machine that has not said where its door is, and goes to the relay at once", async () => {
    const h = await setup();
    const opening = openDesktopSession(h.params, h.mac);
    const relay = await h.page.next();
    expect(h.events).toEqual(["relay"]);
    await relay.hello(); relay.deliver(ready);
    await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok && result.session.road).toBe("relay");
    expect(h.native.opened).toHaveLength(0);
    if (result.ok) result.session.close();
  });

  it("tries every address a machine gave, and the one that proves K carries the session", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address, "10.0.0.5:47101"]);
    const opening = openDesktopSession(h.params, h.mac);
    const first = await h.native.next(), second = await h.native.next();
    expect(h.dialled).toEqual([address, "10.0.0.5:47101"]);
    // the first is not the machine's door at all and says nothing; the second is
    second.deliver(ready);
    await macSession(second, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok && result.session.road).toBe("local");
    await settle();
    h.timers.advance(12_000);
    await settle();
    expect(first.closed).not.toBeNull();
    if (result.ok) result.session.close();
  });

  it("is turned away by every road with the relay's reason, which names what the machine decided", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, { ...h.mac, tailnet: { name: "mini.tail1234.ts.net", port: 47100 } });
    const local = await h.native.next(), tail = await h.page.next();
    // the local door ends the socket without a word, as it does for a device it does not know; the tailnet's says 4401
    local.shut(1006);
    await tail.hello(); tail.shut(4401, "unauthenticated");
    const relay = await h.page.next();
    await relay.hello(); relay.shut(4403, "revoked");
    expect(await opening).toEqual({ ok: false, end: { why: "revoked" } });
  });

  it("is not held back by a road that never answers: the relay starts at 1500 ms and the silent socket is let go after", async () => {
    const h = await setup(); h.hints.heard(h.mac.hostId, [address]);
    const opening = openDesktopSession(h.params, h.mac);
    const local = await h.native.next();
    await settle();
    h.timers.advance(RELAY_HEAD_START_MS);
    const relay = await h.page.next();
    await relay.hello(); relay.deliver(ready);
    await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok && result.session.road).toBe("relay");
    // the ready wait of 12 seconds lets go of the socket that never said it
    h.timers.advance(12_000); await settle();
    expect(local.closed).not.toBeNull();
    if (result.ok) result.session.close();
  });
});

describe("the desktop's backend", () => {
  async function backend() {
    const h = await setup();
    const keyring = memoryMachineKeyring();
    const made = desktopBackend({ origin: ORIGIN, keyring, inShell: true, relay: async () => "off", connect: h.connect, localSocket: h.shell, timers: h.timers });
    return { h, made };
  }

  it("is the shared client until a machine has said where its local door is, then dials the local road first", async () => {
    const { h, made } = await backend();
    expect(made.hasLocalRoad?.(h.mac.hostId)).toBe(false);
    // the first connection: the relay, as for any desktop, and inside it the machine says where its door is
    const first = made.connect(h.mac);
    const relay = await h.page.next();
    await relay.hello(); relay.deliver(ready);
    const channel = await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const opened = await first;
    expect(opened.ok && opened.link.road).toBe("relay");
    expect(h.native.opened).toHaveLength(0);
    await sayJson(relay, channel, { t: "road", name: null, local: [address] });
    await settle();
    expect(made.hasLocalRoad?.(h.mac.hostId)).toBe(true);
    if (opened.ok) opened.link.close();
    // the next one: the local road first
    const second = made.connect(h.mac);
    const local = await h.native.next();
    expect(h.events).toEqual(["relay", "local"]);
    local.deliver(ready);
    await macSession(local, { hostId: h.mac.hostId, secrets: h.secrets });
    const again = await second;
    expect(again.ok && again.link.road).toBe("local");
    expect(h.page.opened).toHaveLength(1);
    if (again.ok) again.link.close();
  });

  it("never dials the local road where it is not in the shell, and never hears of an address there", async () => {
    const h = await setup();
    const keyring = memoryMachineKeyring();
    const made = desktopBackend({ origin: ORIGIN, keyring, inShell: false, relay: async () => "on", connect: h.connect, localSocket: h.shell, timers: h.timers });
    expect(made.hasLocalRoad).toBeUndefined();
    const opening = made.connect(h.mac);
    const relay = await h.page.next();
    await relay.hello(); relay.deliver(ready);
    const channel = await macSession(relay, { hostId: h.mac.hostId, secrets: h.secrets });
    const result = await opening;
    expect(result.ok && result.link.road).toBe("relay");
    await sayJson(relay, channel, { t: "road", name: null, local: [address] });
    await settle();
    expect(h.native.opened).toHaveLength(0);
    if (result.ok) result.link.close();
  });
});
