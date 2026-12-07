// The Mac's one socket to the relay (link.ts) against a bare fake socket: the hello signed as the relay's shared vectors
// pin it, the devices said again at every `ready`, the ping, the capped retry, the slow retry while the relay is off, and
// stream frames with their four-byte number.
import { describe, expect, it } from "vitest";
import vectors from "../../../api/test/fixtures/relay-v1-vectors.json";
import { toBase64Url } from "@manut/remote-channel";
import { hostIdentity } from "./keys";
import { HELLO_TIMEOUT_MS, OFF_RETRY_MS, PING_MS, type RelaySocket, RelayLink, challengeMessage, relayFromHealth, relaySocketUrl } from "./link";
import { ManualClock, settle } from "./testkit/clock";

const HOST = vectors.hostKey.hostID;
const NONCE = vectors.hostChallenge.nonce;
const DEVICE = vectors.deviceToken.device;
const HASH = vectors.deviceToken.tokenHash;
const OTHER = "00000000-0000-4000-8000-000000000001";

class FakeSocket implements RelaySocket {
  binaryType = "blob";
  onmessage: RelaySocket["onmessage"] = null;
  onclose: RelaySocket["onclose"] = null;
  onerror: RelaySocket["onerror"] = null;
  readonly sent: (string | Uint8Array)[] = [];
  closedWith: number | null = null;

  send(data: string | Uint8Array): void {
    this.sent.push(typeof data === "string" ? data : data.slice());
  }
  close(code = 1000): void {
    this.closedWith = code;
  }
  /** The relay sends something. */
  receive(data: string | Record<string, unknown> | Uint8Array): void {
    this.onmessage?.({ data: data instanceof Uint8Array ? data.slice().buffer : typeof data === "string" ? data : JSON.stringify(data) });
  }
  /** The relay or the network closes it. */
  drop(code: number): void {
    this.onclose?.({ code, reason: "" });
  }
  texts(): Record<string, unknown>[] {
    return this.sent.filter((d): d is string => typeof d === "string" && d !== "ping").map((d) => JSON.parse(d) as Record<string, unknown>);
  }
}

async function vectorIdentity() {
  // The shell signs with the private half (remote_keys.rs); here Web Crypto stands in for it.
  const { d, x, y } = vectors.hostKey.privateJwk;
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d, x, y, ext: false }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return hostIdentity({ x, y }, async (message) => toBase64Url(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(message)))));
}

async function setup(probe: "on" | "off" | "unknown" = "on") {
  const clock = new ManualClock();
  const sockets: FakeSocket[] = [];
  const events: string[] = [];
  const frames: [number, number[]][] = [];
  const identity = await vectorIdentity();
  const link = new RelayLink({
    url: `wss://dev.manut.xyz/relay/v1/hosts/${HOST}/socket`,
    identity,
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    probe: async () => probe,
    timers: clock,
    events: {
      onOpen: (stream, device) => events.push(`open ${stream} ${device}`),
      onFrame: (stream, payload) => frames.push([stream, [...payload]]),
      onClose: (stream, reason) => events.push(`close ${stream} ${reason}`),
      onState: (state) => events.push(state),
      onPushGone: (device, kind) => events.push(kind === "webpush" ? `gone ${device}` : `gone ${kind} ${device}`),
      onActivityRefused: () => events.push("activity refused"),
      onHooks: (ids) => events.push(`hooks ${ids === null ? "none" : ids.join(",")}`),
      onDelivery: (d) => events.push(`delivery ${d.hook} ${d.id} ${d.event} ${d.at}`),
      onHookAnswer: (id, answer, ask) => events.push(`answer ${id} ${answer}${ask === null ? "" : ` ${ask}`}`),
      onConfirmed: (id, ask) => events.push(`confirmed ${id} ${ask}`),
      onReverted: (id, ask) => events.push(`reverted ${id} ${ask}`),
      onUnreadable: (ids) => events.push(`unreadable ${ids.join(",")}`),
    },
  });
  const last = () => sockets.at(-1)!;
  /** Answers the newest socket's challenge and waits for its hello, then says `ready` with `devices` (and, item 109, the
   *  webhook addresses the relay keeps, when it takes any, and anything else the test adds). */
  const handshake = async (devices: string[] = [], hooks?: unknown, more: Record<string, unknown> = {}) => {
    last().receive({ t: "challenge", v: 1, nonce: NONCE });
    for (let i = 0; i < 50 && last().sent.length === 0; i++) await settle(1);
    last().receive({ t: "ready", v: 1, devices, ...(hooks === undefined ? {} : { hooks }), ...more });
  };
  return { clock, sockets, events, frames, identity, link, last, handshake };
}

describe("the relay link", () => {
  it("is the vectors' host, and signs the relay's challenge as the relay checks it", async () => {
    const identity = await vectorIdentity();
    expect(identity.hostId).toBe(vectors.hostKey.hostID);
    expect(identity.publicKey).toBe(vectors.hostKey.publicKeyX963);
    expect(challengeMessage(HOST, NONCE)).toBe(vectors.hostChallenge.message);
    const s = await setup();
    s.link.start();
    expect(s.events).toEqual(["connecting"]);
    expect(s.last().binaryType).toBe("arraybuffer");
    await s.handshake();
    const hello = s.last().texts()[0]!;
    expect(Object.keys(hello).sort()).toEqual(["key", "sig", "t", "v"]);
    expect(hello).toMatchObject({ t: "hello", v: 1, key: vectors.hostKey.publicKeyX963 });
    // ECDSA signatures differ each time, so the vectors' own one is not repeated; this one verifies as the relay verifies.
    const raw = Uint8Array.from(atob(String(hello.key).replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    const sig = Uint8Array.from(atob(String(hello.sig).replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new TextEncoder().encode(vectors.hostChallenge.message))).toBe(true);
    expect(s.link.state).toBe("ready");
  });

  it("says again at every ready which devices may come in, revokes the rest, and repeats its presence", async () => {
    const s = await setup();
    s.link.allowDevice(DEVICE, HASH);
    s.link.setPresence("available", 1_789_000_000);
    s.link.start();
    await s.handshake([DEVICE, OTHER]);
    expect(s.last().texts().slice(1)).toEqual([
      { t: "device", v: 1, id: DEVICE, tokenHash: HASH },
      { t: "revoke", v: 1, id: OTHER },
      { t: "status", v: 1, state: "available", at: 1_789_000_000 },
    ]);
    // While up, each change goes at once.
    s.link.revokeDevice(DEVICE);
    expect(s.last().texts().at(-1)).toEqual({ t: "revoke", v: 1, id: DEVICE });
    // Messages in the vectors' own words.
    expect(vectors.messages.hostOutbound).toContainEqual({ t: "device", v: 1, id: DEVICE, tokenHash: HASH });
  });

  it("gives each phone's push address again at every ready, pushes only while up, and hears an address the relay lost", async () => {
    const APPLE = "https://web.push.apple.com/abc";
    const s = await setup();
    s.link.allowDevice(DEVICE, HASH);
    s.link.setWebPush(DEVICE, APPLE);
    // Not up yet: a push is news of now, and is not kept for later.
    expect(s.link.push([DEVICE])).toBe(false);
    s.link.start();
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1)).toEqual([
      { t: "device", v: 1, id: DEVICE, tokenHash: HASH },
      { t: "webpush", v: 1, id: DEVICE, endpoint: APPLE },
    ]);
    expect(s.link.push([DEVICE, "not a device"])).toBe(true);
    expect(s.last().texts().at(-1)).toEqual({ t: "push", v: 1, kind: "decision", devices: [DEVICE] });
    // The relay forgot it: it is not given again at the next ready.
    s.last().receive({ t: "webpush", v: 1, id: DEVICE, endpoint: null });
    expect(s.events.at(-1)).toBe(`gone ${DEVICE}`);
    s.last().drop(1006);
    s.clock.advance(1_000);
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1).map((m) => m.t)).toEqual(["device"]);
    // Taken away by the Mac, or with the device's revoke, it is never sent again either.
    s.link.setWebPush(DEVICE, APPLE);
    s.link.revokeDevice(DEVICE);
    expect(s.last().texts().slice(-2)).toEqual([
      { t: "webpush", v: 1, id: DEVICE, endpoint: APPLE },
      { t: "revoke", v: 1, id: DEVICE },
    ]);
    s.link.allowDevice(DEVICE, HASH);
    s.last().drop(1006);
    s.clock.advance(1_000);
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1).map((m) => m.t)).toEqual(["device"]);
  });

  it("gives the app's Live Activity tokens with its token, and its counts only while up (item 242)", async () => {
    const TOKEN = "a1".repeat(32);
    const START = "b2".repeat(32);
    const s = await setup();
    s.link.allowDevice(DEVICE, HASH);
    s.link.setApnsToken(DEVICE, { token: TOKEN, env: "sandbox", start: START, activity: null });
    // Counts are news of now: none is kept for a link that is not up.
    expect(s.link.activity({ needsYou: 1, working: 0 })).toBe(false);
    s.link.start();
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1)).toEqual([
      { t: "device", v: 1, id: DEVICE, tokenHash: HASH },
      { t: "pushToken", v: 1, id: DEVICE, token: TOKEN, env: "sandbox", start: START },
    ]);
    expect(s.link.activity({ needsYou: 0, working: 2 })).toBe(true);
    expect(s.last().texts().at(-1)).toEqual({ t: "activity", v: 1, needsYou: 0, working: 2 });
    // Counts the relay did not take, or whose push did not go out, are said so; another error is not about them.
    const before = s.events.length;
    s.last().receive({ t: "error", v: 1, code: "activity_limit" });
    s.last().receive({ t: "error", v: 1, code: "activity_failed" });
    s.last().receive({ t: "error", v: 1, code: "push_limit" });
    expect(s.events.slice(before)).toEqual(["activity refused", "activity refused"]);
  });

  it("gives each iPhone app's APNs token again at every ready, and hears a token the relay lost (item 241)", async () => {
    const TOKEN = "a1".repeat(32);
    const s = await setup();
    s.link.allowDevice(DEVICE, HASH);
    s.link.setApnsToken(DEVICE, { token: TOKEN, env: "sandbox" });
    s.link.start();
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1)).toEqual([
      { t: "device", v: 1, id: DEVICE, tokenHash: HASH },
      { t: "pushToken", v: 1, id: DEVICE, token: TOKEN, env: "sandbox" },
    ]);
    // Taken away while up, it goes at once with no token, and is not given at the next ready.
    s.link.setApnsToken(DEVICE, null);
    expect(s.last().texts().at(-1)).toEqual({ t: "pushToken", v: 1, id: DEVICE, token: null });
    s.link.setApnsToken(DEVICE, { token: TOKEN, env: "production" });
    // The relay forgot it, because APNs no longer knows it: it is not given again at the next ready.
    s.last().receive({ t: "pushToken", v: 1, id: DEVICE, token: null });
    expect(s.events.at(-1)).toBe(`gone pushToken ${DEVICE}`);
    s.last().drop(1006);
    s.clock.advance(1_000);
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1).map((m) => m.t)).toEqual(["device"]);
    // Given again, then the device revoked: never sent again either.
    s.link.setApnsToken(DEVICE, { token: TOKEN, env: "production" });
    s.link.revokeDevice(DEVICE);
    s.link.allowDevice(DEVICE, HASH);
    s.last().drop(1006);
    s.clock.advance(1_000);
    await s.handshake([DEVICE]);
    expect(s.last().texts().slice(1).map((m) => m.t)).toEqual(["device"]);
  });

  it("pings every 50 seconds while up", async () => {
    const s = await setup();
    s.link.start();
    await s.handshake();
    s.clock.advance(PING_MS - 1);
    expect(s.last().sent.filter((d) => d === "ping")).toHaveLength(0);
    s.clock.advance(1);
    s.clock.advance(PING_MS);
    expect(s.last().sent.filter((d) => d === "ping")).toHaveLength(2);
  });

  it("waits twice as long after each failed dial, up to 60 seconds, and from one second again after a good one", async () => {
    const s = await setup("on");
    s.link.start();
    const waits: number[] = [];
    for (let i = 0; i < 9; i++) {
      s.last().drop(1006);
      await settle(2);
      waits.push(s.clock.pending()[0]!);
      s.clock.advance(waits.at(-1)!);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    await s.handshake();
    s.last().drop(1006);
    await settle(2);
    expect(s.clock.pending()).toEqual([1_000]);
  });

  it("says not available and tries only every 15 minutes while the relay is switched off", async () => {
    const off = await setup("off");
    off.link.start();
    off.last().drop(1006);
    await settle(2);
    expect(off.link.state).toBe("unavailable");
    expect(off.clock.pending()).toEqual([OFF_RETRY_MS]);
    // Switched off under an open socket (4503), or out of today's budget (4429): the same slow wait, with no probe.
    for (const code of [4503, 4429]) {
      const s = await setup("on");
      s.link.start();
      await s.handshake();
      s.last().drop(code);
      await settle(2);
      expect(s.link.state).toBe("unavailable");
      expect(s.clock.pending()).toEqual([OFF_RETRY_MS]);
    }
    expect(relayFromHealth({ ok: true, relay: "off" })).toBe("off");
    expect(relayFromHealth({ ok: true, relay: "on" })).toBe("on");
    for (const odd of [null, "off", { relay: true }, { ok: true }]) expect(relayFromHealth(odd)).toBe("unknown");
  });

  it("drops a relay that does not challenge first, or says ready before the hello, or never answers", async () => {
    for (const first of [{ t: "ready", v: 1, devices: [] }, { t: "challenge", v: 2, nonce: NONCE }, { t: "challenge", v: 1, nonce: "short" }, "not json"]) {
      const s = await setup();
      s.link.start();
      s.last().receive(first);
      await settle(2);
      expect(s.last().closedWith).toBe(1000);
      expect(s.link.state).toBe("waiting");
    }
    const s = await setup();
    s.link.start();
    s.clock.advance(HELLO_TIMEOUT_MS);
    await settle(2);
    expect(s.sockets[0]!.closedWith).toBe(1000);
    expect(s.link.state).toBe("waiting");
  });

  it("carries frames by stream number, both ways, and only for streams the relay opened", async () => {
    const s = await setup();
    s.link.start();
    await s.handshake();
    const frame = vectors.streamFrames[0]!;
    s.last().receive({ t: "open", v: 1, stream: frame.stream, device: DEVICE });
    s.last().receive(Uint8Array.from(frame.frame.match(/../g)!.map((h) => parseInt(h, 16))));
    s.last().receive(Uint8Array.of(0, 0, 0, 9, 1, 2));
    s.last().receive(Uint8Array.of(1, 2));
    expect(s.frames).toEqual([[frame.stream, [0x09, 0x08]]]);
    expect(s.link.sendFrame(frame.stream, Uint8Array.of(0x09, 0x08))).toBe(true);
    expect([...(s.last().sent.at(-1) as Uint8Array)]).toEqual(frame.frame.match(/../g)!.map((h) => parseInt(h, 16)));
    expect(s.link.sendFrame(9, Uint8Array.of(1))).toBe(false);
    s.link.closeStream(frame.stream);
    expect(s.last().texts().at(-1)).toEqual({ t: "close", v: 1, stream: frame.stream });
    // The relay closing a stream, and the socket dropping, each end what was open.
    s.last().receive({ t: "open", v: 1, stream: 5, device: DEVICE });
    s.last().receive({ t: "open", v: 1, stream: 6, device: DEVICE });
    s.last().receive({ t: "close", v: 1, stream: 5, reason: "replaced" });
    s.last().drop(1006);
    expect(s.events.filter((e) => e.startsWith("close"))).toEqual(["close 5 replaced", "close 6 closed"]);
  });

  it("closes for good on stop, and dials nothing more", async () => {
    const s = await setup();
    s.link.start();
    await s.handshake();
    s.link.stop();
    expect(s.sockets[0]!.closedWith).toBe(1000);
    expect(s.link.state).toBe("stopped");
    s.clock.advance(OFF_RETRY_MS * 4);
    expect(s.sockets).toHaveLength(1);
  });

  it("carries webhook addresses (item 109): the relay's list at ready, a hook's answer, deliveries, and what the Mac says back", async () => {
    const ID = "A".repeat(42) + "w";
    const ASK = "Q".repeat(21) + "w";
    const t = await setup();
    // a hook asked for before the socket is up is not sent, and not kept to send later: the secret goes once or not at all
    expect(t.link.keepHook(ID, "github", "test-only-secret-0123456789", ASK)).toBe(false);
    t.link.start();
    await t.handshake([], [ID, "not-an-address"]);
    expect(t.events).toContain(`hooks ${ID}`);
    // the list comes after the link is up, so an address the Mac no longer keeps can be let go at once
    expect(t.events.indexOf(`hooks ${ID}`)).toBeGreaterThan(t.events.indexOf("ready"));
    expect(t.link.keepHook(ID, "github", "test-only-secret-0123456789", ASK)).toBe(true);
    expect(t.link.keepHook("short", "github", "test-only-secret-0123456789", ASK)).toBe(false);
    expect(t.link.keepHook(ID, "github", "test-only-secret-0123456789", "not a version")).toBe(false);
    expect(t.link.dropHook(ID)).toBe(true);
    t.link.taken(ID, "evt_1");
    expect(t.last().texts().slice(-3)).toEqual([
      { t: "hook", v: 1, id: ID, kind: "github", secret: "test-only-secret-0123456789", ask: ASK },
      { t: "unhook", v: 1, id: ID },
      { t: "taken", v: 1, hook: ID, id: "evt_1" },
    ]);
    // item 109b: an answer names the ask it answers; one that names none it could have made is heard with none
    t.last().receive({ t: "hook", v: 1, id: ID, ask: ASK });
    t.last().receive({ t: "hook", v: 1, id: ID, ask: "not a version" });
    t.last().receive({ t: "error", v: 1, code: "hook_limit", id: ID });
    // an error that names no address, or one this link does not know, is not a hook's answer
    t.last().receive({ t: "error", v: 1, code: "device_limit" });
    t.last().receive({ t: "error", v: 1, code: "anything_else", id: ID });
    t.last().receive({ t: "delivery", v: 1, hook: ID, id: "evt_1", event: "stripe.payment_intent.succeeded", at: 1_800_000_000 });
    // a delivery that is not exactly one is dropped
    t.last().receive({ t: "delivery", v: 1, hook: ID, id: "evt 2", event: "stripe.payment_intent.succeeded", at: 1 });
    t.last().receive({ t: "delivery", v: 1, hook: ID, id: "evt_3", event: "github.push", at: 1 });
    expect(t.events.filter((e) => e.startsWith("answer") || e.startsWith("delivery"))).toEqual([
      `answer ${ID} kept ${ASK}`,
      `answer ${ID} kept`,
      `answer ${ID} hook_limit`,
      `delivery ${ID} evt_1 stripe.payment_intent.succeeded 1800000000`,
    ]);
  });

  it("hears no list of addresses from a relay that takes none, and sends nothing for them while down", async () => {
    const t = await setup();
    t.link.start();
    await t.handshake([]);
    expect(t.events).toContain("hooks none");
    t.last().drop(1006);
    const before = t.last().sent.length;
    expect(t.link.dropHook("A".repeat(42) + "w")).toBe(false);
    t.link.taken("A".repeat(42) + "w", "evt_1");
    expect(t.link.confirmHook("A".repeat(42) + "w", "Q".repeat(21) + "w")).toBe(false);
    expect(t.link.revertHook("A".repeat(42) + "w", "Q".repeat(21) + "w")).toBe(false);
    expect(t.last().sent.length).toBe(before);
  });

  it("reverts a new secret nobody was shown, and hears the relay's word that it is done (item 109c)", async () => {
    const ID = "A".repeat(42) + "w";
    const ASK = "Q".repeat(21) + "w";
    const t = await setup();
    t.link.start();
    await t.handshake([], [ID]);
    expect(t.link.revertHook(ID, ASK)).toBe(true);
    expect(t.link.revertHook("short", ASK)).toBe(false);
    expect(t.link.revertHook(ID, "not a version")).toBe(false);
    expect(t.last().texts().filter((m) => m.t === "revert")).toEqual([{ t: "revert", v: 1, id: ID, ask: ASK }]);
    // only a word naming an address and a version the Mac could have made is heard, and it is not taken for a confirm's
    t.last().receive({ t: "reverted", v: 1, id: ID, ask: ASK });
    t.last().receive({ t: "reverted", v: 1, id: ID, ask: "not a version" });
    t.last().receive({ t: "reverted", v: 1, id: "short", ask: ASK });
    expect(t.events.filter((e) => e.startsWith("reverted") || e.startsWith("confirmed"))).toEqual([`reverted ${ID} ${ASK}`]);
  });

  it("hears which addresses' secrets the server cannot open, at ready and whenever that changes, and confirms a new secret (item 109b)", async () => {
    const ID = "A".repeat(42) + "w";
    const OTHER_ID = "B".repeat(42) + "g";
    const ASK = "Q".repeat(21) + "w";
    const t = await setup();
    // not up: the link keeps no confirm to send later; the host does, until the relay says it was settled (host.ts)
    expect(t.link.confirmHook(ID, ASK)).toBe(false);
    t.link.start();
    await t.handshake([], [ID, OTHER_ID], { unreadable: [ID, "not-an-address"] });
    const said = () => t.events.filter((e) => e.startsWith("unreadable"));
    expect(said()).toEqual([`unreadable ${ID}`]);
    // after the list of addresses, which it names a part of
    expect(t.events.indexOf(`unreadable ${ID}`)).toBeGreaterThan(t.events.indexOf(`hooks ${ID},${OTHER_ID}`));
    // the relay says the whole list again when it changes; anything that is no address is left out, and no list is no word
    t.last().receive({ t: "unreadable", v: 1, ids: [OTHER_ID, 7] });
    t.last().receive({ t: "unreadable", v: 1, ids: [] });
    t.last().receive({ t: "unreadable", v: 1 });
    expect(said()).toEqual([`unreadable ${ID}`, `unreadable ${OTHER_ID}`, "unreadable "]);
    expect(t.link.confirmHook(ID, ASK)).toBe(true);
    expect(t.link.confirmHook("short", ASK)).toBe(false);
    expect(t.link.confirmHook(ID, "not a version")).toBe(false);
    expect(t.last().texts().filter((m) => m.t === "confirm")).toEqual([{ t: "confirm", v: 1, id: ID, ask: ASK }]);
    // item 109b: the relay's word that the address's object settled a confirm names the version it settled, and only a
    // word naming an address and a version the Mac could have made is heard
    t.last().receive({ t: "confirmed", v: 1, id: ID, ask: ASK });
    t.last().receive({ t: "confirmed", v: 1, id: ID, ask: "not a version" });
    t.last().receive({ t: "confirmed", v: 1, id: "short", ask: ASK });
    t.last().receive({ t: "confirmed", v: 1, id: ID });
    expect(t.events.filter((e) => e.startsWith("confirmed"))).toEqual([`confirmed ${ID} ${ASK}`]);
    // every ready says it again, none when it names none, and a relay that takes no addresses names none it cannot open
    t.last().drop(1006);
    t.clock.advance(1_000);
    await t.handshake([], [ID]);
    expect(said().at(-1)).toBe("unreadable ");
    t.last().drop(1006);
    t.clock.advance(2_000);
    await t.handshake([], undefined, { unreadable: [ID] });
    expect(said().at(-1)).toBe("unreadable ");
    expect(said()).toHaveLength(5);
  });

  it("reaches only the API origin's relay, at the addresses the app's content policy allows", () => {
    expect(relaySocketUrl("https://dev.manut.xyz", HOST)).toBe(`wss://dev.manut.xyz/relay/v1/hosts/${HOST}/socket`);
    expect(relaySocketUrl("https://manut.xyz", HOST)).toBe(`wss://manut.xyz/relay/v1/hosts/${HOST}/socket`);
    expect(relaySocketUrl("http://localhost:8787", HOST)).toBe(`ws://localhost:8787/relay/v1/hosts/${HOST}/socket`);
    for (const origin of ["https://evil.example", "https://dev.manut.xyz:8443", "http://dev.manut.xyz", "https://manut.xyz.evil.example", "not a url"]) {
      expect(relaySocketUrl(origin, HOST)).toBeNull();
    }
    expect(relaySocketUrl("https://dev.manut.xyz", "../../x")).toBeNull();
  });
});
