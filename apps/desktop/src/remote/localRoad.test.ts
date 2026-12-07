// The local-network road on the machine's side (item 108j, docs/multi-machine.md part 3, rules R9 and R10): the road is made
// only by the person's own switch after its sheet, on a main switch that is on; it is told what the relay is told and no
// more; its address reaches a paired device only inside the channel; turning it off, or the main switch off, closes what
// came by it; and a device's level is the same on it as on the relay. The shell's door is `testkit/localDoor.ts`, whose
// every call a test can read; the door's own limits are tested in Rust (`local_door.rs`, `remote_door.rs`).
import { DESKTOP_NAME } from "@manut/machine-client";
import { fromBase64Url, readPairingLink } from "@manut/remote-channel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryKeyring } from "./keys";
import { LOCAL_KEY, CONSENT_VERSION, LOCAL_CONSENT_VERSION, acceptLocalAndTurnOn, readLocalChoice, remoteMac, resetRemoteForTests, resumeRemote, turnLocalOff, turnLocalOn, turnOff, turnOn as turnMainOn, writeChoice } from "./state";
import { settle } from "./testkit/clock";
import { FakeChats } from "./testkit/chats";
import { type Harness, macHarness, ORIGIN, pairPhone, RP, turnOn, waitFor } from "./testkit/harness";
import { FakeLocalDoor } from "./testkit/localDoor";
import { localHello } from "./testkit/localHello";
import { FakeRelay } from "./testkit/relay";
import { TestAuthenticator, TestPhone } from "./testkit/phone";
import type { MachineWork } from "./work";

const ADDRESS = "192.168.1.20:47101";
const NOW = 1_800_000_000_000;

function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}

const contains = (hay: Uint8Array, needle: string) => {
  const want = new TextEncoder().encode(needle);
  outer: for (let i = 0; i + want.length <= hay.length; i++) {
    for (let j = 0; j < want.length; j++) if (hay[i + j] !== want[j]) continue outer;
    return true;
  }
  return false;
};
const bytesOf = (data: string | Uint8Array) => (typeof data === "string" ? new TextEncoder().encode(data) : data);

/** One paired desktop that can reach the machine by the relay and by the local door, as the desktop does: by the door it
 *  says the local hello, a proof made with its token, as the desktop's shell says it, and never the token. */
async function paired(h: Harness, door: FakeLocalDoor) {
  let road: "relay" | "local" = "relay";
  const phone = new TestPhone({ name: DESKTOP_NAME, connect: (hostId) => (road === "relay" ? h.relay.connectPhone(hostId) : door.connectPhone(hostId)),
    hello: async ({ hostId, device, token }) => (road === "local" ? localHello(hostId, device, fromBase64Url(token), Math.floor(Date.now() / 1000)) : null) });
  expect(await h.remote.startPairing()).toBe(true);
  const view = h.remote.snapshot().pairing;
  if (view.phase !== "showing") throw new Error(view.phase);
  expect(await phone.pair(view.link, (code) => h.remote.typeCode(code), { rp: RP })).toBe("paired");
  await waitFor(() => h.remote.snapshot().pairing.phase === "paired" && h.relay.devices.has(phone.deviceId!));
  return { phone, by: (next: "relay" | "local") => { road = next; return phone.connect(); } };
}

describe("the local road is made only by its own switch (R9)", () => {
  it("makes no door while it is off, whether or not the main switch is on or a device is paired", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
    // with the main switch off the road will not start, and the shell is asked for nothing
    expect(await h.remote.turnLocalOn()).toBe(false);
    expect(door.calls).toEqual([]);
    await turnOn(h);
    await pairPhone(h);
    await settle();
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
    // an off that was never on asks the shell for nothing, and neither does the main switch going off
    h.remote.turnLocalOff();
    h.remote.turnOff();
    await settle();
    expect(door.calls).toEqual([]);
    expect(door.isOpen).toBe(false);
  });

  it("makes no door where the shell has none (a browser), and says it did not open", async () => {
    const h = macHarness();
    await turnOn(h);
    expect(await h.remote.turnLocalOn()).toBe(false);
    expect(h.remote.snapshot().local).toEqual({ state: "failed" });
  });

  it("is on only after its switch, says where it listens, and is told the devices and the state the relay is told", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { phone } = await paired(h, door);
    const id = phone.deviceId!;
    expect(await h.remote.turnLocalOn()).toBe(true);
    expect(h.remote.snapshot().local).toEqual({ state: "on", addresses: [ADDRESS] });
    expect(door.calls[0]).toBe("on");
    expect(door.calls).toContain(`devices ${id}`);
    expect(door.calls).toContain("status available");
    // asked twice it stays the one door
    expect(await h.remote.turnLocalOn()).toBe(true);
    expect(door.calls.filter((c) => c === "on")).toHaveLength(1);
    // Unpair reaches the door too: the device can no longer come in by it
    await h.remote.unpair(id);
    await waitFor(() => door.calls.at(-1) === "devices ");
    expect(door.calls.at(-1)).toBe("devices ");
    // off asks the shell to close, and the relay's road goes on as it was
    h.remote.turnLocalOff();
    await waitFor(() => door.calls.at(-1) === "off");
    expect(door.calls.at(-1)).toBe("off");
    expect(h.remote.snapshot()).toMatchObject({ local: { state: "off" }, link: "ready" });
    // the host holds no road for it any more: a device paired afterwards is told to the relay and never to the shell's door
    const before = door.calls.length;
    await pairPhone(h);
    await settle();
    expect(door.calls).toHaveLength(before);
  });

  it("says when the door did not start, and closes whatever the shell may have half made", async () => {
    const door = new FakeLocalDoor();
    door.failWith = "no private address for the local door";
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    expect(await h.remote.turnLocalOn()).toBe(false);
    expect(h.remote.snapshot().local).toEqual({ state: "failed" });
    expect(door.calls).toEqual(["on", "off"]);
    expect(door.isOpen).toBe(false);
    // and it can be tried again
    door.failWith = null;
    expect(await h.remote.turnLocalOn()).toBe(true);
    expect(door.isOpen).toBe(true);
  });

  it("is not left on by a start that the person turned off while it was still under way", async () => {
    const door = new FakeLocalDoor();
    let release!: () => void;
    door.hold = new Promise<void>((resolve) => (release = resolve));
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const starting = h.remote.turnLocalOn();
    await settle(1);
    expect(h.remote.snapshot().local).toEqual({ state: "starting" });
    h.remote.turnLocalOff();
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
    release();
    expect(await starting).toBe(false);
    // the road was never set, the page reads it as off, and the shell was told to close after the start it had begun
    // (the real shell runs the two in the order they were asked, `shellLocalDoor` in state.ts)
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
    expect(door.calls.slice(0, 2)).toEqual(["on", "off"]);
  });
});

describe("the choice and its consent are kept by the page (R9)", () => {
  function app() {
    const door = new FakeLocalDoor();
    const relay = new FakeRelay();
    const chats = new FakeChats();
    remoteMac({ keyring: memoryKeyring(), origin: ORIGIN, connect: relay.connectMac, probe: async () => "on", chats, actions: chats.actions, now: () => NOW, localDoor: door.shell });
    return { door, relay };
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetRemoteForTests();
  });

  it("makes no door without the sheet's consent, and one only after it, on a main switch that is on", async () => {
    const { door, relay } = app();
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    // no consent, or consent to words since changed: refused, and nothing asked of the shell
    expect(await turnLocalOn()).toBe(false);
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ on: true, consent: { at: NOW, version: LOCAL_CONSENT_VERSION - 1 } }));
    expect(await turnLocalOn()).toBe(false);
    localStorage.setItem(LOCAL_KEY, "not json");
    expect(await turnLocalOn()).toBe(false);
    expect(readLocalChoice()).toEqual({ on: false, consent: null });
    expect(door.calls).toEqual([]);
    // the sheet accepted with the main switch off: the road still does not start
    expect(await acceptLocalAndTurnOn(NOW)).toBe(false);
    expect(door.calls).toEqual([]);
    expect(await turnMainOn()).toBe(true);
    await waitFor(() => relay.macConnected && remoteMac().snapshot().link === "ready");
    expect(await acceptLocalAndTurnOn(NOW)).toBe(true);
    expect(door.calls[0]).toBe("on");
    expect(readLocalChoice()).toEqual({ on: true, consent: { at: NOW, version: LOCAL_CONSENT_VERSION } });
  });

  it("goes with the main switch and stays off when that comes back, but keeps the consent", async () => {
    const { door, relay } = app();
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    expect(await turnMainOn()).toBe(true);
    await waitFor(() => relay.macConnected && remoteMac().snapshot().link === "ready");
    expect(await acceptLocalAndTurnOn(NOW)).toBe(true);
    turnOff();
    await waitFor(() => door.calls.at(-1) === "off");
    expect(door.calls.at(-1)).toBe("off");
    expect(door.isOpen).toBe(false);
    // the person's own press is what opens the door again: the main switch on again does not
    expect(readLocalChoice()).toEqual({ on: false, consent: { at: NOW, version: LOCAL_CONSENT_VERSION } });
    expect(await turnMainOn()).toBe(true);
    await waitFor(() => relay.macConnected && remoteMac().snapshot().link === "ready");
    await settle();
    expect(door.calls.filter((c) => c === "on")).toHaveLength(1);
    expect(remoteMac().snapshot().local).toEqual({ state: "off" });
    // with the consent kept the switch needs no sheet
    expect(await turnLocalOn()).toBe(true);
    expect(door.calls.filter((c) => c === "on")).toHaveLength(2);
    turnLocalOff();
    expect(readLocalChoice().on).toBe(false);
  });

  it("comes back at launch only for a person who turned it on under the sheet as it reads now", async () => {
    const { door, relay } = app();
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    // turned on once, but under words since changed: the main switch resumes and the local road does not
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ on: true, consent: { at: NOW, version: LOCAL_CONSENT_VERSION - 1 } }));
    resumeRemote();
    await waitFor(() => relay.macConnected && remoteMac().snapshot().link === "ready");
    await settle();
    expect(door.calls).toEqual([]);
    // turned off by the person: not resumed either
    turnOff();
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ on: false, consent: { at: NOW, version: LOCAL_CONSENT_VERSION } }));
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    resumeRemote();
    await waitFor(() => relay.macConnected && remoteMac().snapshot().link === "ready");
    await settle();
    expect(door.calls).toEqual([]);
    // on, under the sheet as it reads now: resumed
    turnOff();
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ on: true, consent: { at: NOW, version: LOCAL_CONSENT_VERSION } }));
    writeChoice({ on: true, consent: { at: NOW, version: CONSENT_VERSION } });
    resumeRemote();
    await waitFor(() => door.calls[0] === "on");
    // with the main switch off at launch, nothing starts at all
    turnOff();
    door.calls.length = 0;
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ on: true, consent: { at: NOW, version: LOCAL_CONSENT_VERSION } }));
    writeChoice({ on: false, consent: { at: NOW, version: CONSENT_VERSION } });
    resumeRemote();
    await settle();
    expect(door.calls).toEqual([]);
  });
});

describe("what comes by the local road (R9, R10)", () => {
  it("tells a paired device its address only inside the channel, never in the clear and never in the pairing code", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { by } = await paired(h, door);
    const session = await by("relay");
    expect(await session.roadsHeard(1)).toEqual([{ t: "road", name: null, local: null }]);
    await h.remote.turnLocalOn();
    expect((await session.roadsHeard(2))[1]).toEqual({ t: "road", name: null, local: [ADDRESS] });
    // a session that begins now hears it at once
    const next = await by("relay");
    expect(await next.roadsHeard(1)).toEqual([{ t: "road", name: null, local: [ADDRESS] }]);
    // nothing the relay or the door carried holds it, and neither does a pairing code
    for (const { data } of h.relay.carried) {
      expect(contains(bytesOf(data), "192.168"), "relay").toBe(false);
      expect(contains(bytesOf(data), ":47101"), "relay").toBe(false);
    }
    const local = await by("local");
    await local.request({ t: "list" });
    for (const data of door.carried) {
      expect(contains(bytesOf(data), "192.168"), "door").toBe(false);
      expect(contains(bytesOf(data), ":47101"), "door").toBe(false);
    }
    expect(await h.remote.startPairing()).toBe(true);
    const view = h.remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error(view.phase);
    // the code names the relay's door and, while Tailscale is on, the tailnet's: never a local address
    expect(view.link).not.toContain("192.168");
    expect(Object.keys(readPairingLink(view.link)).filter((key) => /local|address/i.test(key))).toEqual([]);
    // off: the open sessions hear there is none any more
    h.remote.turnLocalOff();
    expect((await next.roadsHeard(2))[1]).toEqual({ t: "road", name: null, local: null });
  });

  it("tells only a paired desktop where the local door is: a phone hears the road with no local field at all", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { by } = await paired(h, door);
    // a passkey of its own: the machine refuses a second device that signs with the desktop's (`taken`)
    const { phone, outcome } = await pairPhone(h, { authenticator: new TestAuthenticator(0xc2) });
    expect(outcome).toBe("paired");
    expect(phone.name).not.toBe(DESKTOP_NAME);
    await h.remote.turnLocalOn();
    const fromPhone = await phone.connect();
    expect(await fromPhone.roadsHeard(1)).toEqual([{ t: "road", name: null }]);
    const fromDesktop = await by("relay");
    expect(await fromDesktop.roadsHeard(1)).toEqual([{ t: "road", name: null, local: [ADDRESS] }]);
    // off: each hears the road again, the desktop that the door is gone and the phone still nothing of it
    h.remote.turnLocalOff();
    expect((await fromDesktop.roadsHeard(2))[1]).toEqual({ t: "road", name: null, local: null });
    expect((await fromPhone.roadsHeard(2))[1]).toEqual({ t: "road", name: null });
  });

  it("serves a device that comes by the door as one that comes by the relay, and a device the door was not told of gets nothing", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { phone, by } = await paired(h, door);
    await h.remote.turnLocalOn();
    const viaDoor = await by("local");
    await waitFor(() => door.openDevices === 1);
    expect(await viaDoor.request({ t: "list" })).toMatchObject({ t: "chats", chats: [{ chat: "buddy" }, { chat: "kit" }] });
    // the device came in by its proof: nothing the door carried holds its token
    const token = phone.secrets().token!;
    for (const data of door.carried) expect(contains(bytesOf(data), token), "door").toBe(false);
    // and the relay's hello, even with that device's own token, is not taken on this road
    const old = door.connectPhone(h.remote.hostId!);
    let oldEnd: number | null = null;
    old.onclose = (event) => (oldEnd = event.code);
    old.send(JSON.stringify({ t: "hello", v: 1, device: phone.deviceId, token }));
    await waitFor(() => oldEnd !== null);
    expect(oldEnd).toBe(1006);
    // a stranger's hello is not answered, and the machine never hears of it
    const stranger = door.connectPhone(h.remote.hostId!);
    const heard: unknown[] = [];
    let closed: number | null = null;
    stranger.onmessage = (event) => heard.push(event.data);
    stranger.onclose = (event) => (closed = event.code);
    stranger.send(JSON.stringify({ t: "hello", v: 1, device: "11111111-2222-4333-8444-555555555555", token: "A".repeat(43) }));
    await waitFor(() => closed !== null);
    expect({ heard, closed }).toEqual({ heard: [], closed: 1006 });
    expect(door.openDevices).toBe(1);
  });

  it("keeps one device's level the same on the relay and on the door, and a change applies to both at once", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { phone, by } = await paired(h, door);
    await h.remote.turnLocalOn();
    const id = phone.deviceId!;
    const viaRelay = await by("relay");
    const viaDoor = await by("local");
    await waitFor(() => door.openDevices === 1);
    for (const session of [viaRelay, viaDoor]) await session.request({ t: "open", chat: "buddy" });
    const allow = { t: "allow", chat: "buddy", ask: "req-1", revision: 1 };
    const stop = { t: "stop", chat: "buddy" };
    // Answer, as every pairing begins: an Allow starts its challenge on both roads
    for (const session of [viaRelay, viaDoor]) expect(await session.request(allow), "answer").toMatchObject({ t: "challenge" });
    // Watch: the same refusal on both, and a Stop, which only holds back, is not refused for its level on either (the first
    // one ends the turn, so the second finds none to end)
    await h.remote.setLevel(id, "watch");
    for (const session of [viaRelay, viaDoor]) expect(await session.request(allow), "watch").toMatchObject({ t: "refused", reason: "level" });
    expect(await viaRelay.request(stop), "watch stop by the relay").toMatchObject({ t: "done" });
    expect(await viaDoor.request(stop), "watch stop by the door").toMatchObject({ t: "refused", reason: "no_turn" });
    // narrowed and widened again: still the same on both, with the level read from the device's record each time
    await h.remote.setLevel(id, "answer");
    for (const session of [viaRelay, viaDoor]) expect(await session.request(allow), "answer again").toMatchObject({ t: "challenge" });
    // a level a request claims for itself changes nothing, on either road
    await h.remote.setLevel(id, "watch");
    for (const session of [viaRelay, viaDoor]) expect(await session.request({ ...allow, level: "work", grant: { level: "work", terminal: true, manage: true } }), "claimed").toMatchObject({ t: "refused" });
    expect(h.chats.done).toEqual([{ action: "stop", chat: "buddy" }]);
  });

  it("sends each of one device's channels every event of its own chat in front and only the other's state (item 278b)", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { by } = await paired(h, door);
    await h.remote.turnLocalOn();
    const viaRelay = await by("relay");
    const viaDoor = await by("local");
    await waitFor(() => door.openDevices === 1);
    await viaRelay.request({ t: "open", chat: "buddy" });
    await viaDoor.request({ t: "open", chat: "kit" });
    h.chats.update("buddy", (items) => [...items, { kind: "message", id: "m3", role: "assistant", text: "Sent", ts: 1_800_000_400 }], { working: false, step: null });
    h.chats.update("kit", (items) => [...items, { kind: "message", id: "k2", role: "assistant", text: "Counting the stock", ts: 1_800_000_400 }], { working: true, step: "Counting" });
    h.remote.publish();
    const kinds = (messages: Record<string, unknown>[]) => messages.map((m) => [m.chat, (m.event as { k: string }).k]);
    expect(kinds(await viaRelay.pushed(3)), "by the relay").toEqual([["buddy", "state"], ["buddy", "message"], ["kit", "state"]]);
    expect(kinds(await viaDoor.pushed(3)), "by the door").toEqual([["buddy", "state"], ["kit", "state"], ["kit", "message"]]);
    // Nothing else reached either: the other chat's message was held back from each.
    // Let any in-flight encrypted frames arrive under real timers before advancing the 200 ms receive timeouts with fake timers.
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    try {
      const checks = [viaRelay, viaDoor].map((session) => session.pushed(1, 200).catch(() => []));
      await vi.advanceTimersByTimeAsync(200);
      expect(await Promise.all(checks)).toEqual([[], []]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("reports the road in its status, which is read inside the channel", async () => {
    const work: MachineWork = { start: async () => ({ ok: false, why: "no" }), status: async () => ({ name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] }),
      projects: async () => [], send: async () => null, picture: async () => null };
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell, work });
    await turnOn(h);
    const { phone, by } = await paired(h, door);
    await h.remote.setLevel(phone.deviceId!, "work");
    const session = await by("relay");
    expect((await session.request({ t: "status" })).status).toMatchObject({ roads: { relay: true, tailnet: false, local: false } });
    await h.remote.turnLocalOn();
    expect((await session.request({ t: "status" })).status).toMatchObject({ roads: { relay: true, tailnet: false, local: true } });
  });
});

describe("turning the road off, or the main switch, closes what came by it (R9)", () => {
  it("ends every stream that came by the door and asks the shell to close every socket, and leaves the relay's own", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { by } = await paired(h, door);
    await h.remote.turnLocalOn();
    const viaRelay = await by("relay");
    const viaDoor = await by("local");
    await waitFor(() => door.openDevices === 1);
    expect(await viaDoor.request({ t: "list" })).toMatchObject({ t: "chats" });
    // a socket still waiting for its hello is held by the door too
    const waiting = door.connectPhone(h.remote.hostId!);
    let waitingEnd: number | null = null;
    waiting.onclose = (event) => (waitingEnd = event.code);
    expect(door.sockets).toBe(2);
    h.remote.turnLocalOff();
    await waitFor(() => door.calls.at(-1) === "off" && !door.isOpen && door.sockets === 0);
    expect(door.calls.at(-1)).toBe("off");
    expect(door.isOpen).toBe(false);
    expect(door.sockets).toBe(0);
    expect(door.openDevices).toBe(0);
    await viaDoor.inbox.whenClosed();
    await waitFor(() => waitingEnd !== null);
    // the relay's session still works
    expect(await viaRelay.request({ t: "list" })).toMatchObject({ t: "chats" });
    expect(h.remote.snapshot().phones[0]?.connected).toBe(true);
    // and nothing can come in by it any more
    const late = door.connectPhone(h.remote.hostId!);
    let code: number | null = null;
    late.onclose = (event) => (code = event.code);
    await waitFor(() => code !== null);
    expect(code).toBe(1006);
  });

  it("is closed with the main switch, which is the one switch that ends everything", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { by } = await paired(h, door);
    await h.remote.turnLocalOn();
    const viaDoor = await by("local");
    await waitFor(() => door.openDevices === 1);
    expect(await viaDoor.request({ t: "list" })).toMatchObject({ t: "chats" });
    h.remote.turnOff();
    await waitFor(() => door.calls.at(-1) === "off" && !door.isOpen && door.sockets === 0);
    expect(door.calls.at(-1)).toBe("off");
    expect(door.isOpen).toBe(false);
    expect(door.sockets).toBe(0);
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
    await viaDoor.inbox.whenClosed();
    // the main switch on again does not bring the road back by itself
    await turnOn(h);
    await settle();
    expect(door.isOpen).toBe(false);
    expect(h.remote.snapshot().local).toEqual({ state: "off" });
  });
});
