// One session with the paired Mac (packages/machine-client/src/session.ts) and the relay socket under it (relay.ts): the phone's own
// door, the handshake proved with K, requests answered by their id, events apart, and every way a session ends, each of
// which closes the channel so the next session is a new handshake (packages/remote-channel/README.md).
import { type Channel, importSharedSecret, newPairingGrant, toBase64Url } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { endOf, relayUrl } from "../src/relay";
import { REQUEST_MAX_MS, REQUEST_MS, openSession } from "../src/session";
import type { PairedMac } from "../src/vault";
import { ManualClock, ORIGIN, type ScriptedSocket, Sockets, macSession, readJson, sayJson, settle } from "./kit";

async function pairedMac(): Promise<{ mac: PairedMac; secrets: Map<string, CryptoKey> }> {
  const grant = newPairingGrant();
  const hostId = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const k = await importSharedSecret(grant.secret.slice());
  const macK = await importSharedSecret(grant.secret);
  return {
    mac: { hostId, deviceId: grant.deviceId, doorToken: grant.doorToken, k, credentialId: new Uint8Array(16), rpId: "phone.manut.test", pairedAt: 0 },
    secrets: new Map([[grant.deviceId, macK]]),
  };
}

describe("the relay socket", () => {
  it("dials this page's own origin only, wss for https and ws only for this machine", () => {
    const host = "A".repeat(43);
    expect(relayUrl("https://dev.manut.xyz", host)).toBe(`wss://dev.manut.xyz/relay/v1/hosts/${host}/phone`);
    expect(relayUrl("http://localhost:5417", host)).toBe(`ws://localhost:5417/relay/v1/hosts/${host}/phone`);
    expect(relayUrl("http://dev.manut.xyz", host)).toBeNull();
    expect(relayUrl("https://dev.manut.xyz", "not a host id")).toBeNull();
  });

  it("reads every close code the relay uses as why", () => {
    expect(endOf(4401, null)).toEqual({ why: "unknown_door" });
    expect(endOf(4403, null)).toEqual({ why: "revoked" });
    expect(endOf(4404, "sleeping")).toEqual({ why: "mac_away", state: "sleeping" });
    expect(endOf(4404, null)).toEqual({ why: "mac_away", state: "offline" });
    expect(endOf(4409, null)).toEqual({ why: "replaced" });
    expect(endOf(4429, null)).toEqual({ why: "busy" });
    expect(endOf(4503, null)).toEqual({ why: "relay_off" });
    expect(endOf(1000, null)).toEqual({ why: "closed" });
    expect(endOf(1006, null)).toEqual({ why: "lost" });
  });
});

describe("a session with the Mac", () => {
  it("says hello at its own door, proves K, and matches each answer to its request, with events apart", async () => {
    const { mac, secrets } = await pairedMac();
    const sockets = new Sockets();
    const opening = openSession({ origin: ORIGIN, connect: sockets.connect }, mac);
    const socket = await sockets.next();
    expect(await socket.hello()).toEqual({ t: "hello", v: 1, device: mac.deviceId, token: toBase64Url(mac.doorToken) });
    socket.deliver(JSON.stringify({ t: "ready", v: 1 }));
    const channel = await macSession(socket, { hostId: mac.hostId, secrets });
    const opened = await opening;
    if (!opened.ok) throw new Error(opened.end.why);
    const session = opened.session;
    expect(session.road).toBe("relay");
    const events: unknown[] = [];
    session.onEvent = (message) => events.push(message);
    const list = session.request({ t: "list" });
    const open = session.request({ t: "open", chat: "buddy" });
    const first = await readJson(socket, channel);
    const second = await readJson(socket, channel);
    expect(first).toEqual({ t: "list", id: 1 });
    expect(second).toEqual({ t: "open", chat: "buddy", id: 2 });
    // Answered out of order, with an event between: each lands where it belongs.
    await sayJson(socket, channel, { t: "chat", id: 2, view: {}, cursor: null });
    await sayJson(socket, channel, { t: "event", chat: "buddy", event: { k: "state" }, cursor: { journal: "j", seq: 1 } });
    await sayJson(socket, channel, { t: "chats", id: 1, chats: [] });
    await sayJson(socket, channel, { t: "status", status: { name: "Mini" }, binding: "channel" });
    await settle();
    expect(events).toContainEqual({ t: "status", status: { name: "Mini" }, binding: "channel" });
    events.pop();
    expect(await list).toEqual({ t: "chats", id: 1, chats: [] });
    expect(await open).toMatchObject({ t: "chat", id: 2 });
    expect(events).toEqual([{ t: "event", chat: "buddy", event: { k: "state" }, cursor: { journal: "j", seq: 1 } }]);
    // The relay's `pong`, and a `host` before a close, are not frames.
    socket.deliver("pong");
    await settle();
    expect(session.ended).toBeNull();
    session.close();
    expect(session.ended).toEqual({ why: "closed" });
    expect(socket.closed).not.toBeNull();
  });

  it("ends on a record that does not open, on the relay closing the stream, and on an answer that never comes", async () => {
    const { mac, secrets } = await pairedMac();
    const open = async (clock?: ManualClock) => {
      const sockets = new Sockets();
      const opening = openSession({ origin: ORIGIN, connect: sockets.connect, ...(clock ? { timers: clock } : {}) }, mac);
      const socket = await sockets.next();
      await socket.hello();
      socket.deliver(JSON.stringify({ t: "ready", v: 1 }));
      const channel = await macSession(socket, { hostId: mac.hostId, secrets });
      const opened = await opening;
      if (!opened.ok) throw new Error(opened.end.why);
      const ends: string[] = [];
      opened.session.onEnd = (end) => ends.push(end.why);
      return { session: opened.session, socket, channel, ends };
    };

    // A record changed on the way: the channel refuses it, and the session ends.
    const tampered = await open();
    const pending = tampered.session.request({ t: "list" });
    await readJson(tampered.socket, tampered.channel);
    tampered.socket.deliver(Uint8Array.of(0x30, ...crypto.getRandomValues(new Uint8Array(40))));
    expect(await pending).toBeNull();
    expect(tampered.ends).toEqual(["refused"]);
    expect(tampered.socket.closed).not.toBeNull();

    // The relay closes the stream: the Mac unpaired this phone.
    const revoked = await open();
    revoked.socket.shut(4403, "revoked");
    await settle();
    expect(revoked.ends).toEqual(["revoked"]);
    expect(await revoked.session.request({ t: "list" })).toBeNull();

    // The Mac never answers: what it would have said is unknown, so the session ends.
    const clock = new ManualClock();
    const quiet = await open(clock);
    const waiting = quiet.session.request({ t: "list" });
    await readJson(quiet.socket, quiet.channel);
    clock.advance(20_000);
    expect(await waiting).toBeNull();
    expect(quiet.ends).toEqual(["lost"]);
  });

  it("reads a Mac that turns the hello away as refused, and the relay's refusals as theirs", async () => {
    const { mac } = await pairedMac();
    const sockets = new Sockets();
    const turned = openSession({ origin: ORIGIN, connect: sockets.connect }, mac);
    const socket = await sockets.next();
    await socket.hello();
    socket.deliver(JSON.stringify({ t: "ready", v: 1 }));
    await socket.frame();
    socket.shut(1000, "closed");
    expect(await turned).toEqual({ ok: false, end: { why: "refused" } });

    const away = openSession({ origin: ORIGIN, connect: sockets.connect }, mac);
    const second = await sockets.next();
    await second.hello();
    second.deliver(JSON.stringify({ t: "host", v: 1, state: "sleeping" }));
    second.shut(4404, "unavailable");
    expect(await away).toEqual({ ok: false, end: { why: "mac_away", state: "sleeping" } });
  });
});

// A slow answer keeps the session (docs/multi-machine.md, part 13): silence ends a session, slowness does not. Every test
// here runs on a clock it moves by hand, with the Mac's end of the channel scripted, so a minute costs no time.
describe("a slow answer keeps the session", () => {
  async function slowSession() {
    const { mac, secrets } = await pairedMac();
    const clock = new ManualClock();
    const sockets = new Sockets();
    const opening = openSession({ origin: ORIGIN, connect: sockets.connect, timers: clock }, mac);
    const socket = await sockets.next();
    await socket.hello();
    socket.deliver(JSON.stringify({ t: "ready", v: 1 }));
    const channel = await macSession(socket, { hostId: mac.hostId, secrets });
    const opened = await opening;
    if (!opened.ok) throw new Error(opened.end.why);
    const ends: string[] = [];
    opened.session.onEnd = (end) => ends.push(end.why);
    return { session: opened.session, socket, channel, clock, ends };
  }

  /// Whether a request has been answered, or given up on, yet: read without waiting for it, so a test that expects it to
  /// still be waiting fails on the line that says so, and does not hang.
  function watch(request: Promise<unknown>): { done: boolean } {
    const state = { done: false };
    void request.then(() => {
      state.done = true;
    });
    return state;
  }

  /// The Mac says something that is not the answer: a frame, which is all the phone can tell of it from far away.
  async function heard(socket: ScriptedSocket, channel: Channel): Promise<void> {
    await sayJson(socket, channel, { t: "status", status: { name: "Mini" }, binding: "channel" });
    await settle();
  }

  it("keeps a request waiting while the Mac's frames come every 10 seconds, for 2 minutes in all and no longer", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const waiting = session.request({ t: "open", chat: "buddy" });
    const state = watch(waiting);
    await readJson(socket, channel);
    // The Mac never answers, but it is sending: each frame starts the 20 seconds again, 11 of them in 110 seconds.
    for (let at = 10; at <= 110; at += 10) {
      clock.advance(10_000);
      await heard(socket, channel);
      expect(state.done, `still waiting at ${at} seconds`).toBe(false);
      expect(session.ended, `session still open at ${at} seconds`).toBeNull();
    }
    // The last frame came at 110 seconds, so 20 seconds of silence would not be up until 130. The 2 minutes in all are:
    // still waiting a moment before them, and not at them, though frames were still coming.
    clock.advance(REQUEST_MAX_MS - 110_000 - 1);
    await settle();
    expect(state.done).toBe(false);
    clock.advance(1);
    await settle();
    expect(state.done).toBe(true);
    expect(await waiting).toBeNull();
    expect(ends).toEqual(["lost"]);
    expect(socket.closed).not.toBeNull();
  });

  it("ends the session after 20 seconds with no frame from the Mac, counted from the last one", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const waiting = session.request({ t: "list" });
    const state = watch(waiting);
    await readJson(socket, channel);
    clock.advance(10_000);
    await heard(socket, channel);
    // 20 seconds from the frame, not from the request: 30 in all.
    clock.advance(REQUEST_MS - 1);
    await settle();
    expect(state.done).toBe(false);
    expect(session.ended).toBeNull();
    clock.advance(1);
    await settle();
    expect(state.done).toBe(true);
    expect(await waiting).toBeNull();
    expect(ends).toEqual(["lost"]);

    // And with no frame at all, 20 seconds from the request, as before.
    const quiet = await slowSession();
    const asked = quiet.session.request({ t: "list" });
    const asking = watch(asked);
    await readJson(quiet.socket, quiet.channel);
    quiet.clock.advance(REQUEST_MS - 1);
    await settle();
    expect(asking.done).toBe(false);
    quiet.clock.advance(1);
    await settle();
    expect(await asked).toBeNull();
    expect(quiet.ends).toEqual(["lost"]);
  });

  it("does not count the relay's own words: it answers a ping without asking the Mac, so a pong proves nothing of the Mac", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const waiting = session.request({ t: "list" });
    const state = watch(waiting);
    await readJson(socket, channel);
    clock.advance(10_000);
    socket.deliver("pong");
    socket.deliver(JSON.stringify({ t: "host", v: 1, state: "sleeping" }));
    await settle();
    clock.advance(REQUEST_MS - 10_000 - 1);
    socket.deliver("pong");
    await settle();
    expect(state.done).toBe(false);
    // 20 seconds after the request, whatever the relay said meanwhile.
    clock.advance(1);
    await settle();
    expect(state.done).toBe(true);
    expect(await waiting).toBeNull();
    expect(ends).toEqual(["lost"]);
    expect(session.ended).toEqual({ why: "lost" });
  });

  it("counts each piece of an answer that crosses in several frames, so a long chat over a weak signal arrives", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const waiting = session.request({ t: "open", chat: "buddy" });
    await readJson(socket, channel);
    // About 200 KB is four records of the channel's 64 KiB. None of the first three is a message yet (the channel hands
    // over nothing until the last), and each comes 15 seconds after the one before: 60 seconds in all, 20 would not last.
    const answer = { t: "chat", id: 1, view: { chat: "buddy", filler: "x".repeat(200_000) }, cursor: null };
    const frames = await channel.seal(new TextEncoder().encode(JSON.stringify(answer)));
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (const frame of frames) {
      clock.advance(15_000);
      socket.deliver(frame);
      await settle();
    }
    expect(await waiting).toMatchObject({ t: "chat", id: 1 });
    expect(session.ended).toBeNull();
    expect(ends).toEqual([]);
  });

  it("leaves a request with an allowance of its own as it was: no 20 seconds of silence, and no frame stretches it", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    // What a simulator booting is asked with (SIM_LIST_MS): the Mac says nothing for a minute, and that is expected.
    const waiting = session.request({ t: "sim_list" }, 90_000);
    const state = watch(waiting);
    await readJson(socket, channel);
    clock.advance(60_000);
    await heard(socket, channel);
    expect(state.done).toBe(false);
    expect(session.ended).toBeNull();
    // 90 seconds from the request, and the frame 30 seconds ago did not push them back.
    clock.advance(29_999);
    await settle();
    expect(state.done).toBe(false);
    clock.advance(1);
    await settle();
    expect(state.done).toBe(true);
    expect(await waiting).toBeNull();
    expect(ends).toEqual(["lost"]);
  });

  it.each([["stop", { t: "stop", chat: "buddy" }], ["revoke", { t: "revoke", device: "D1" }]])("ends a %s at 20 seconds however many frames the Mac sends meanwhile, since remote.ts gives it REQUEST_MS", async (_name, message) => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const waiting = session.request(message, REQUEST_MS);
    const state = watch(waiting);
    await readJson(socket, channel);
    // Frames at 5, 10 and 15 seconds would each move a request that follows them; this one is not moved.
    for (let at = 5; at <= 15; at += 5) {
      clock.advance(5_000);
      await heard(socket, channel);
      expect(state.done, `still waiting at ${at} seconds`).toBe(false);
    }
    clock.advance(REQUEST_MS - 15_000 - 1);
    await settle();
    expect(state.done).toBe(false);
    clock.advance(1);
    await settle();
    expect(state.done).toBe(true);
    expect(await waiting).toBeNull();
    expect(ends).toEqual(["lost"]);
  });

  it("lets a Stop give up at 20 seconds even while frames are keeping an ordinary request alive beside it", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const ordinary = session.request({ t: "open", chat: "buddy" });
    const stop = session.request({ t: "stop", chat: "buddy" }, REQUEST_MS);
    const ordinaryState = watch(ordinary);
    const stopState = watch(stop);
    await readJson(socket, channel);
    await readJson(socket, channel);
    // The frames keep the ordinary request alive past 20 seconds, which is the point of part 13 and is checked in full above:
    // here only that the Stop is the one to give up first, and that it is not stretched by the frames that kept the other.
    clock.advance(10_000);
    await heard(socket, channel);
    clock.advance(REQUEST_MS - 10_000);
    await settle();
    expect(stopState.done).toBe(true);
    expect(await stop).toBeNull();
    // A Stop that gets no answer ends the session as it did before 278d, and that takes the ordinary request with it.
    expect(ordinaryState.done).toBe(true);
    expect(ends).toEqual(["lost"]);
  });

  it("gives an ordinary request more than 20 seconds while the Mac keeps sending", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    const ordinary = session.request({ t: "open", chat: "buddy" });
    const state = watch(ordinary);
    await readJson(socket, channel);
    for (let at = 10; at <= 40; at += 10) {
      clock.advance(10_000);
      await heard(socket, channel);
    }
    expect(state.done).toBe(false);
    expect(ends).toEqual([]);
  });

  it("leaves no timer behind once the Mac has answered or the session has ended, however long it goes on", async () => {
    const { session, socket, channel, clock, ends } = await slowSession();
    // The socket's own keepalive is the one timer a session holds with nothing asked.
    const idle = clock.pending().length;
    const waiting = session.request({ t: "list" });
    await readJson(socket, channel);
    expect(clock.pending()).toHaveLength(idle + 2);
    clock.advance(5_000);
    await sayJson(socket, channel, { t: "chats", id: 1, chats: [] });
    expect(await waiting).toEqual({ t: "chats", id: 1, chats: [] });
    // Neither the 20 seconds of silence nor the 2 minutes of the request that was answered are left to run.
    expect(clock.pending()).toHaveLength(idle);
    clock.advance(10 * 60_000);
    await settle();
    expect(session.ended).toBeNull();
    expect(ends).toEqual([]);

    // A request with an allowance of its own holds one timer, and the session ending lets go of every one.
    const own = session.request({ t: "sim_list" }, 90_000);
    const other = session.request({ t: "list" });
    await readJson(socket, channel);
    await readJson(socket, channel);
    expect(clock.pending()).toHaveLength(idle + 3);
    session.close();
    expect(await own).toBeNull();
    expect(await other).toBeNull();
    expect(clock.pending()).toEqual([]);
  });
});
