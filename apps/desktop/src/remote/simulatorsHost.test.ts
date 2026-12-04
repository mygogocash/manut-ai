// Item 110a: a phone's session survives a slow simulator act, through the real RemoteMac (host.ts), the real Server and the
// test phone. A phone ends its whole session when a request waits and the machine says nothing for 20 seconds (machine-client
// `REQUEST_MS`; a request with an allowance of its own has exactly that), and it polls `status` and `list` every 5, so a cold
// boot of minutes, or a shut down that waits a minute for adb, must hold neither those nor the device's other acts behind it.
// Item 110b: beside the line a session still runs one listing at a time, as it did in it. The simulators and the view host
// are stand-ins that finish when the test lets them: nothing real is started (docs/phone-simulators.md, "Tested how").
import { type Channel, decisionChallenge, fromBase64Url, toBase64Url } from "@manut/remote-channel";
import type { SimListing } from "@manut/machine-client";
import { expect, it, vi } from "vitest";
import { BESIDE_AT_ONCE } from "./host";
import { laneOf } from "./serve";
import type { MachineSimulators } from "./simulators";
import { ManualClock, settle } from "./testkit/clock";
import { macHarness, pairPhone, RP, turnOn, waitFor } from "./testkit/harness";
import type { PhoneSession, TestPhone } from "./testkit/phone";
import { MachineViews, type ViewTarget } from "./views";
import type { MachineWork } from "./work";

const IPHONE = "ios:0A1B2C3D-4E5F-4061-8293-A4B5C6D7E8F9";
const PIXEL = "android:Pixel_Test_API_36";
const LISTING: SimListing = {
  ios: "ready",
  android: "ready",
  devices: [
    { id: IPHONE, name: "iPhone 18 Pro", platform: "ios", system: "iOS 27.2", state: "on" },
    { id: PIXEL, name: "Pixel_Test_API_36", platform: "android", system: "Android", state: "off" },
  ],
};

async function proof(phone: TestPhone, challenge: Record<string, unknown>) {
  const signed = await decisionChallenge(fromBase64Url(String(challenge.nonce)), { deviceId: phone.deviceId!, requestId: String(challenge.binding), revision: 1, optionId: String(challenge.option) });
  const got = await phone.authenticator.get(RP, signed);
  return { challengeId: challenge.nonce, credentialId: toBase64Url(got.credentialId), clientDataJSON: toBase64Url(got.clientDataJSON), authenticatorData: toBase64Url(got.authenticatorData), signature: toBase64Url(got.signature) };
}

/** The Mac's answers to `count` requests on `session`, by id, in whatever order they came. */
async function answers(session: PhoneSession, count: number): Promise<Map<number, Record<string, unknown>>> {
  const got = new Map<number, Record<string, unknown>>();
  while (got.size < count) {
    const message = await session.receive();
    if (message === null) break;
    if (typeof message.id === "number") got.set(message.id, message);
  }
  return got;
}

/** A Mac with Work, the simulators and a view host that opens any simulator, and a phone paired at Work with a session
 *  open. A listing or an act is held until the test calls `finishAll` while `held` says so. */
async function setup() {
  const work: MachineWork = {
    start: async () => ({ ok: true, chat: "agent:s1" }), send: async () => null, picture: async () => null, projects: async () => [],
    status: async () => ({ name: "Mini", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] }),
  };
  const held = { power: false, list: false };
  const finishes: (() => void)[] = [];
  const hold = <T>(value: T, now: boolean): Promise<T> => (now ? new Promise<T>((resolve) => { finishes.push(() => resolve(value)); }) : Promise.resolve(value));
  const sims: MachineSimulators = {
    list: vi.fn(() => hold(LISTING, held.list)),
    power: vi.fn((_id: string, _action: string, may: () => string | null) => hold(null, held.power).then(() => may())),
  };
  const viewClock = new ManualClock();
  const host = { open: vi.fn(async (target: ViewTarget) => ({ view: "simulator" in target ? `${target.simulator}#1` : `port-${target.port}` })), picture: vi.fn(async () => null), control: vi.fn(async () => {}), input: vi.fn(async () => true), close: vi.fn(async () => {}) };
  const h = macHarness({ work, simulators: sims, views: new MachineViews(host, viewClock, () => viewClock.now) });
  await turnOn(h);
  const { phone } = await pairPhone(h);
  await h.remote.setLevel(phone.deviceId!, "work");
  const session = await phone.connect();
  await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
  const finishAll = () => { for (const finish of finishes.splice(0)) finish(); };
  return { h, phone, session, sims, host, held, finishes, finishAll, viewClock };
}

/** Opens Work's grace on the session with a passkey's Shut down, so the views and acts after it ask for none. */
async function graced(s: Awaited<ReturnType<typeof setup>>) {
  const shutdown = { t: "sim_power", simulator: IPHONE, action: "shutdown" };
  const challenge = await s.session.request(shutdown);
  expect(await s.session.request({ ...shutdown, passkey: await proof(s.phone, challenge) })).toMatchObject({ t: "done" });
}

const picture = (view: unknown) => ({ t: "view_input", view, action: { kind: "picture", frame: null, offset: 0 } });

/** Devices for slow acts that fill a session's places: one each, since the shell takes one press at a time for a device.
 *  Listings no longer fill them, since a session's listings share the one on its way (item 110b). */
const PLACED = Array.from({ length: 6 }, (_, i) => `android:Pixel_Place_${i + 1}`);
/** A slow Start of `PLACED[i]`, sent as request `id`. */
const slowAct = (session: PhoneSession, i: number, id: number) => session.sendRaw({ t: "sim_power", simulator: PLACED[i], action: "boot", id });
/** How many acts the shell was asked to do after `graced`'s Shut down. */
const actsBegun = (s: Awaited<ReturnType<typeof setup>>) => vi.mocked(s.sims.power).mock.calls.length - 1;

it("a slow Start leaves the session answering its status, its list and its other acts, and answers the Start when it ends", async () => {
  const s = await setup();
  // The first act asks for the passkey, which opens Work's grace on this session: the next acts ask for none.
  const shutdown = { t: "sim_power", simulator: IPHONE, action: "shutdown" };
  const challenge = await s.session.request(shutdown);
  expect(challenge).toMatchObject({ t: "challenge" });
  expect(await s.session.request({ ...shutdown, passkey: await proof(s.phone, challenge) })).toMatchObject({ t: "done" });
  // A Start the shell takes minutes over, as an iPhone simulator's first boot after an Xcode update does.
  s.held.power = true;
  await s.session.sendRaw({ t: "sim_power", simulator: PIXEL, action: "boot", id: 900 });
  await waitFor(() => vi.mocked(s.sims.power).mock.calls.length === 2);
  // Meanwhile the phone's own polls are answered, as they must be within 20 seconds or the phone ends the session.
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  expect(await s.session.request({ t: "list" }, 1_000)).toMatchObject({ t: "chats" });
  expect(await s.session.request({ t: "sim_list" }, 1_000)).toMatchObject({ t: "simulators", simulators: LISTING });
  // An act in Work's grace is not held behind the Start either: the device's chain holds the check, not the act.
  expect(await s.session.request({ t: "view_open", simulator: IPHONE }, 1_000)).toMatchObject({ t: "done", view: expect.any(String) });
  expect(s.host.open).toHaveBeenCalledWith({ simulator: IPHONE });
  // The Start is still going, and nothing has answered it.
  expect(s.finishes).toHaveLength(1);
  // It ends: its own answer comes then, on the same session, which was never closed.
  s.finishAll();
  expect((await answers(s.session, 1)).get(900)).toMatchObject({ t: "done", id: 900 });
  expect(s.session.inbox.closed).toBeNull();
  expect(s.h.remote.snapshot().phones[0]?.connected).toBe(true);
  s.h.remote.turnOff();
});

it("a slow Shut down that carried the passkey leaves the same phone's Allow answered while it waits", async () => {
  const s = await setup();
  const shutdown = { t: "sim_power", simulator: IPHONE, action: "shutdown" };
  const challenge = await s.session.request(shutdown);
  // A shut down that waits for adb: its passkey is checked in the device's chain, and its act runs after the check.
  s.held.power = true;
  await s.session.sendRaw({ ...shutdown, passkey: await proof(s.phone, challenge), id: 901 });
  await waitFor(() => vi.mocked(s.sims.power).mock.calls.length === 1);
  // An Allow from the same phone meanwhile: its step two is checked in that chain too, and is not held behind the act.
  await s.session.request({ t: "open", chat: "buddy" }, 1_000);
  expect(await s.phone.allow(s.session, { chat: "buddy", ask: "req-1", revision: 1 })).toMatchObject({ t: "done" });
  expect(s.h.chats.done).toEqual([{ action: "allowOnce", chat: "buddy", ask: "req-1", by: s.phone.deviceId }]);
  expect(s.finishes).toHaveLength(1);
  s.finishAll();
  expect((await answers(s.session, 1)).get(901)).toMatchObject({ t: "done", id: 901 });
  s.h.remote.turnOff();
});

it("answers beside the line what acts with a simulator's tools, in a place, and a picture or a listing, with none; everything that acts in order keeps its place", () => {
  for (const tools of [{ t: "sim_power", simulator: PIXEL, action: "boot" }, { t: "view_open", simulator: IPHONE }])
    expect(laneOf(tools), JSON.stringify(tools)).toBe("tools");
  // A listing only looks, and a session's listings share the one on its way, so it needs no place (item 110b).
  for (const look of [picture("v"), { t: "view_input", view: "v", action: { kind: "picture", frame: "f", offset: 32_768 } }, { t: "sim_list" }])
    expect(laneOf(look), JSON.stringify(look)).toBe("look");
  for (const inLine of [
    { t: "status" }, { t: "list" }, { t: "allow", chat: "buddy", ask: "req-1", revision: 1 }, { t: "view_open", port: 3000 },
    { t: "view_input", view: "v", action: { kind: "control", held: true } }, { t: "view_input", view: "v", action: { kind: "text", text: "a" } },
    { t: "view_input", view: "v", action: null }, { t: "view_input", view: "v", action: "picture" }, { t: "view_close", view: "v" },
    { t: "term_input", terminal: "t", data: "ls" }, { t: "move_out", step: "open" }, { t: "start" },
  ]) expect(laneOf(inLine), JSON.stringify(inLine)).toBe("line");
});

it("answers a preview's picture and a simulator's while slow simulator work takes all four places, and a slow picture holds no one", async () => {
  const s = await setup();
  await graced(s);
  const preview = await s.session.request({ t: "view_open", port: 3000 }), screen = await s.session.request({ t: "view_open", simulator: IPHONE });
  expect([preview.t, screen.t]).toEqual(["done", "done"]);
  // A slow picture of the simulator (adb may take 16 seconds): the phone's status is answered while it is taken, so it
  // holds no line.
  let shown!: () => void;
  s.host.picture.mockImplementationOnce(() => new Promise<null>((resolve) => { shown = () => resolve(null); }));
  await s.session.sendRaw({ ...picture(screen.view), id: 1300 });
  await waitFor(() => s.host.picture.mock.calls.length === 1);
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  // Nor a place: four slow acts after it are all begun at once.
  s.held.power = true;
  for (let i = 0; i < BESIDE_AT_ONCE; i++) await slowAct(s.session, i, 1301 + i);
  await waitFor(() => actsBegun(s) === BESIDE_AT_ONCE);
  // With every place taken by them, a preview's picture, which runs no simulator tool, is answered at once all the same
  // (CodeRabbit on #154: it waited for a place, while its own 20 seconds ran).
  expect(await s.session.request(picture(preview.view), 1_000)).toMatchObject({ t: "done", picture: null });
  shown();
  expect((await answers(s.session, 1)).get(1300)).toMatchObject({ t: "done", id: 1300 });
  // And so is the simulator's next picture, read from the simulator a second later.
  s.viewClock.advance(1_000);
  expect(await s.session.request(picture(screen.view), 1_000)).toMatchObject({ t: "done", picture: null });
  expect(s.host.picture).toHaveBeenCalledTimes(3);
  s.finishAll();
  expect((await answers(s.session, BESIDE_AT_ONCE)).size).toBe(BESIDE_AT_ONCE);
  s.h.remote.turnOff();
});

it(`answers at most ${BESIDE_AT_ONCE} of a session's slow requests beside its line; the next waits for a place, unbegun, and the line goes on`, async () => {
  const s = await setup();
  await graced(s);
  s.held.power = true;
  // Six slow acts at once, which the phone never sends (it sends one at a time): four are begun beside the line, and the
  // other two wait for a place without being begun, so one session never has more than four of the simulators' tools
  // running (CodeRabbit on #154: the fifth was begun at once and then awaited in the line).
  for (let i = 0; i < 6; i++) await slowAct(s.session, i, 1001 + i);
  await waitFor(() => actsBegun(s) === BESIDE_AT_ONCE);
  await settle(40);
  expect(actsBegun(s)).toBe(BESIDE_AT_ONCE);
  // The line waits for none of them: the phone's status is answered while all six wait, as it must be within 20 seconds.
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  // One answered gives its place to the first that waits, which is begun only then: finished at once, it answers 1005.
  s.finishes.shift()!();
  await waitFor(() => actsBegun(s) === BESIDE_AT_ONCE + 1);
  await settle(40);
  expect(actsBegun(s)).toBe(BESIDE_AT_ONCE + 1);
  s.finishes.pop()!();
  const first = await answers(s.session, 2);
  expect([...first.keys()].sort()).toEqual([1001, 1005]);
  s.finishAll();
  await waitFor(() => actsBegun(s) === 6);
  s.finishAll();
  const rest = await answers(s.session, 4);
  expect([...rest.keys()].sort()).toEqual([1002, 1003, 1004, 1006]);
  expect([...first.values(), ...rest.values()].every((m) => m.t === "done")).toBe(true);
  // Each place is given back once its answer is sent: as many slow acts again all run beside the line, which still
  // answers the phone's status meanwhile.
  for (let i = 0; i < BESIDE_AT_ONCE; i++) await slowAct(s.session, i, 1007 + i);
  await waitFor(() => actsBegun(s) === 6 + BESIDE_AT_ONCE);
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  s.finishAll();
  expect((await answers(s.session, BESIDE_AT_ONCE)).size).toBe(BESIDE_AT_ONCE);
  s.h.remote.turnOff();
});

it("begins none of the requests still waiting for a place once their session has ended", async () => {
  const s = await setup();
  await graced(s);
  s.held.power = true;
  for (let i = 0; i < 6; i++) await slowAct(s.session, i, 1101 + i);
  await waitFor(() => actsBegun(s) === BESIDE_AT_ONCE);
  // The line reads in order, so the status sent after them is answered only once the six have been read.
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  // The phone goes, with four acts running and two waiting.
  s.session.close();
  await waitFor(() => s.h.remote.snapshot().phones[0]?.connected === false);
  // The four end and give their places back: nothing would carry the other two's answers, so neither is begun.
  s.finishAll();
  await settle(40);
  expect(actsBegun(s)).toBe(BESIDE_AT_ONCE);
  s.h.remote.turnOff();
});

it("runs one listing at a time for a session, which its other listings share, and says busy a device a Start ended on while it looked (item 110b)", async () => {
  const s = await setup();
  await graced(s);
  // A Start the shell takes a while over, begun before any listing.
  s.held.power = true;
  await s.session.sendRaw({ t: "sim_power", simulator: PIXEL, action: "boot", id: 1400 });
  await waitFor(() => actsBegun(s) === 1);
  // A listing that slow Android consoles hold, and two more asked meanwhile, as a card closed and opened again asks them:
  // the one on its way answers all three, where each ran its own beside the line, four at once (item 110a's review). The
  // line goes on meanwhile, and reads in order, so the status asked after them is answered once all three are begun.
  s.held.list = true;
  for (let id = 1401; id <= 1403; id++) await s.session.sendRaw({ t: "sim_list", id });
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  // The Start ends while the listing looks: neither waited for the other (item 110a).
  s.finishes.shift()!();
  expect((await answers(s.session, 1)).get(1400)).toMatchObject({ t: "done", id: 1400 });
  // The read the card asks after the Start's answer shares that listing too, rather than run a second beside it.
  await s.session.sendRaw({ t: "sim_list", id: 1404 });
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  s.finishAll();
  const got = await answers(s.session, 4);
  expect([...got.keys()].sort()).toEqual([1401, 1402, 1403, 1404]);
  // It may have looked at the Pixel before its Start, so it says the Pixel busy, which offers nothing, never off with Start
  // live; the iPhone, which no act of this session ended on while it looked, is said as it was found.
  for (const m of got.values()) expect(m).toMatchObject({ t: "simulators", simulators: { devices: [{ id: IPHONE, state: "on" }, { id: PIXEL, state: "busy" }] } });
  // Once it is answered, the next listing looks again, and says each device as found.
  s.held.list = false;
  expect(await s.session.request({ t: "sim_list" }, 1_000)).toMatchObject({ t: "simulators", simulators: LISTING });
  expect(s.sims.list).toHaveBeenCalledTimes(2);
  s.h.remote.turnOff();
});

it("says a failed listing as not taken to every read that shared it, and the next read lists again (item 110b)", async () => {
  const s = await setup();
  let fail!: (error: Error) => void;
  vi.mocked(s.sims.list).mockImplementationOnce(() => new Promise<SimListing>((_resolve, reject) => { fail = reject; }));
  for (let id = 1501; id <= 1502; id++) await s.session.sendRaw({ t: "sim_list", id });
  // Both are read and begun before the status asked after them is answered, since the line reads in order.
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  // The tool's own words may hold a path, so none of them crosses.
  fail(new Error("simctl failed in /Users/someone/Library"));
  const got = await answers(s.session, 2);
  expect([...got.values()].map((m) => [m.t, m.reason])).toEqual([["refused", "not_taken"], ["refused", "not_taken"]]);
  expect(JSON.stringify([...got.values()])).not.toContain("someone");
  // A failed listing is shared no more: the next read lists again.
  expect(await s.session.request({ t: "sim_list" }, 1_000)).toMatchObject({ t: "simulators", simulators: LISTING });
  expect(s.sims.list).toHaveBeenCalledTimes(2);
  s.h.remote.turnOff();
});

it("begins every listing at once, though acts take every place, and answers all those on their way with one (CodeRabbit on #183)", async () => {
  const s = await setup();
  await graced(s);
  // Four slow acts take every place beside the line.
  s.held.power = true;
  for (let i = 0; i < BESIDE_AT_ONCE; i++) await slowAct(s.session, i, 1600 + i);
  await waitFor(() => actsBegun(s) === BESIDE_AT_ONCE);
  // Five listings meanwhile, one more than there are places. In a place, each waited for an act that can take minutes, and
  // one waiting while the others shared a listing began a second once that one was done, outlasting its own 90 seconds.
  // The line reads in order, so the status asked after them is answered once all five are read and begun.
  s.held.list = true;
  for (let id = 1611; id <= 1615; id++) await s.session.sendRaw({ t: "sim_list", id });
  expect(await s.session.request({ t: "status" }, 1_000)).toMatchObject({ t: "status" });
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  // The one listing answers all five, while every act still runs.
  s.finishes.pop()!();
  const listed = await answers(s.session, 5);
  expect([...listed.keys()].sort()).toEqual([1611, 1612, 1613, 1614, 1615]);
  for (const m of listed.values()) expect(m).toMatchObject({ t: "simulators", simulators: LISTING });
  expect(s.sims.list).toHaveBeenCalledTimes(1);
  s.finishAll();
  expect([...(await answers(s.session, BESIDE_AT_ONCE)).values()].every((m) => m.t === "done")).toBe(true);
  s.h.remote.turnOff();
});

it("begins nothing a phone sent as its session ended, though it carried its own passkey (item 110b)", async () => {
  const s = await setup();
  const boot = { t: "sim_power", simulator: PIXEL, action: "boot" };
  const challenge = await s.session.request(boot);
  expect(challenge).toMatchObject({ t: "challenge" });
  const passkey = await proof(s.phone, challenge);
  // The Mac's channel opens the Start, and the phone's session ends before the Mac reads it: its socket closed in that
  // same turn. The challenge is still the device's to answer, so the passkey would verify for a Work session made anew.
  const proto = Object.getPrototypeOf(s.session.channel) as Channel;
  const open = proto.open;
  const opened = vi.spyOn(proto, "open").mockImplementation(async function (this: Channel, frame: Uint8Array) {
    const message = await open.call(this, frame);
    if (this.role === "mac" && message !== null && (JSON.parse(new TextDecoder().decode(message)) as { t?: unknown }).t === "sim_power") {
      s.session.close();
      await waitFor(() => s.h.remote.snapshot().phones[0]?.connected === false);
    }
    return message;
  });
  try {
    await s.session.sendRaw({ ...boot, passkey, id: 950 });
    await waitFor(() => s.h.remote.snapshot().phones[0]?.connected === false);
    await settle(100);
  } finally {
    opened.mockRestore();
  }
  // Nothing would carry its answer, and the person who sent it has gone: it is not begun.
  expect(s.sims.power).not.toHaveBeenCalled();
  s.h.remote.turnOff();
});
