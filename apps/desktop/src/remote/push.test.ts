// "Your Mac needs you" on the Mac's side (item 78d, push.ts and host.ts): a phone's push address arrives inside the
// channel and goes to the relay as `webpush`, again at every `ready`; when an ask opens and no paired phone has a session
// open, the relay hears `push` naming the phones with an address, once for that ask and never twice within two minutes;
// Unpair forgets the address and the relay's `revoke` takes it there.
import { describe, expect, it } from "vitest";
import type { SourceApproval } from "./project";
import { LIVE_BEAT_MS, LIVE_GAP_MS, LIVE_RETRY_MS } from "./live";
import { PUSH_GAP_MS, PUSH_KEY, PushPlan, localPushStore, memoryPushStore, sameTarget } from "./push";
import { ToldLedger } from "../lib/askTold";
import { settle } from "./testkit/clock";
import { macHarness, pairPhone, turnOn, waitFor, type Harness } from "./testkit/harness";

const APPLE = "https://web.push.apple.com/QGuQyavXutnMH8iVgwGGgVwKbd5Wfa1DXQWCeQGAkdaBJgJ1wUtklzp9KgAoWwPbIaHRdQ0v7gkTSDN";
const GOOGLE = "https://fcm.googleapis.com/fcm/send/dpH5lCsTSSM:APA91bHqjZxM0VImWWqDRN7U0a3AycjUf4O-byuxb_wJsKRaKvV";
/** The iPhone app's APNs device tokens (item 241), lower-case hex of 32 bytes. */
const TOKEN = "a1".repeat(32);
const OTHER_TOKEN = "b2".repeat(32);

let asks = 0;

/** A new approval opens in Buddy's chat, and the store says so. */
async function openAsk(h: Harness): Promise<string> {
  const ask: SourceApproval = { kind: "approval", id: `new-${++asks}`, ts: 1_800_000_500, open: true, title: "Refund an order", command: "refund --order 7", choices: ["once", "deny"] };
  h.chats.update("buddy", (items) => [...items, ask]);
  h.remote.publish();
  await settle();
  return ask.id;
}

/** A Mac with one paired phone whose notifications are on, and no session open. */
async function phoneWithPush(h: Harness, endpoint = APPLE) {
  await turnOn(h);
  const { phone } = await pairPhone(h);
  const session = await phone.connect();
  expect(await session.request({ t: "notify", endpoint })).toMatchObject({ t: "done" });
  session.close();
  await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
  return phone;
}

describe("a phone's push address", () => {
  it("comes inside the channel, is kept, goes to the relay, and again at every ready", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    expect(await session.request({ t: "notify", endpoint: APPLE })).toEqual({ t: "done", id: 1 });
    expect(h.pushes.book).toEqual({ [phone.deviceId!]: APPLE });
    expect(h.remote.snapshot().phones[0]?.push).toBe(true);
    expect(h.relay.sent("webpush")).toEqual([{ t: "webpush", v: 1, id: phone.deviceId, endpoint: APPLE }]);
    // The same address again changes nothing; a new one replaces it.
    expect(await session.request({ t: "notify", endpoint: APPLE })).toMatchObject({ t: "done" });
    expect(await session.request({ t: "notify", endpoint: GOOGLE })).toMatchObject({ t: "done" });
    expect(h.relay.sent("webpush").map((m) => m.endpoint)).toEqual([APPLE, GOOGLE]);
    // The relay comes back: the address goes again, after the device.
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await waitFor(() => h.relay.sent("webpush").length === 3);
    const order = h.relay.fromMacText.map((m) => m.t);
    expect(order.lastIndexOf("webpush")).toBeGreaterThan(order.lastIndexOf("device"));
    expect(h.relay.sent("webpush")[2]).toEqual({ t: "webpush", v: 1, id: phone.deviceId, endpoint: GOOGLE });
  });

  it("is refused anywhere but a known push service, and kept nowhere", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    for (const endpoint of ["https://push.example.com/x", "http://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com:444/x"]) {
      expect(await session.request({ t: "notify", endpoint })).toMatchObject({ t: "refused", request: "notify", reason: "push_address" });
    }
    expect(await session.request({ t: "notify", endpoint: 42 })).toMatchObject({ t: "refused", reason: "malformed" });
    expect(h.pushes.book).toEqual({});
    expect(h.relay.sent("webpush")).toEqual([]);
    expect(h.remote.snapshot().phones[0]?.push).toBe(false);
  });

  it("is taken away by the phone with null, and the relay hears so", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", endpoint: APPLE });
    expect(await session.request({ t: "notify", endpoint: null })).toMatchObject({ t: "done" });
    expect(h.pushes.book).toEqual({});
    expect(h.relay.sent("webpush").at(-1)).toEqual({ t: "webpush", v: 1, id: phone.deviceId, endpoint: null });
  });

  it("is forgotten at Unpair, the relay told by revoke, and never sent again", async () => {
    const h = macHarness();
    const phone = await phoneWithPush(h);
    await h.remote.unpair(phone.deviceId!);
    expect(h.pushes.book).toEqual({});
    await waitFor(() => h.relay.sent("revoke").some((m) => m.id === phone.deviceId));
    // Back after a drop, nothing of that phone goes to the relay.
    const before = h.relay.sent("webpush").length;
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await settle();
    expect(h.relay.sent("webpush")).toHaveLength(before);
    // And an ask opening wakes no one.
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([]);
  });

  it("is forgotten when the relay says its push service lost it", async () => {
    const h = macHarness();
    const phone = await phoneWithPush(h);
    h.relay.tellMac({ t: "webpush", v: 1, id: phone.deviceId, endpoint: null });
    const device = phone.deviceId!;
    await waitFor(() => !(device in h.pushes.book));
    expect(h.remote.snapshot().phones[0]?.push).toBe(false);
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([]);
  });

  it("drops a kept address of a phone not paired here, and hands a paired phone's to the relay when the switch turns on", async () => {
    const stranger = "11111111-2222-4333-8444-555555555555";
    const h = macHarness({ pushes: { [stranger]: GOOGLE } });
    const phone = await phoneWithPush(h);
    expect(h.pushes.book).toEqual({ [phone.deviceId!]: APPLE });
    h.remote.turnOff();
    const before = h.relay.sent("webpush").length;
    await turnOn(h);
    await waitFor(() => h.relay.sent("webpush").length === before + 1);
    expect(h.relay.sent("webpush").at(-1)).toEqual({ t: "webpush", v: 1, id: phone.deviceId, endpoint: APPLE });
    expect(h.relay.sent("webpush").some((m) => m.id === stranger)).toBe(false);
  });
});

describe("an iPhone app's APNs token (item 241)", () => {
  it("comes inside the channel with `apns`, is kept, goes to the relay as pushToken, and again at every ready", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "production" } })).toEqual({ t: "done", id: 1 });
    expect(h.pushes.book).toEqual({ [phone.deviceId!]: { token: TOKEN, env: "production" } });
    expect(h.remote.snapshot().phones[0]?.push).toBe(true);
    expect(h.relay.sent("pushToken")).toEqual([{ t: "pushToken", v: 1, id: phone.deviceId, token: TOKEN, env: "production" }]);
    // The same target again changes nothing; a new token, or the same token in the other environment, replaces it.
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "production" } })).toMatchObject({ t: "done" });
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox" } })).toMatchObject({ t: "done" });
    expect(await session.request({ t: "notify", apns: { token: OTHER_TOKEN, env: "sandbox" } })).toMatchObject({ t: "done" });
    expect(h.relay.sent("pushToken").map((m) => `${m.token as string} ${m.env as string}`)).toEqual([
      `${TOKEN} production`, `${TOKEN} sandbox`, `${OTHER_TOKEN} sandbox`,
    ]);
    // The relay comes back: the token goes again, after the device.
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await waitFor(() => h.relay.sent("pushToken").length === 4);
    const order = h.relay.fromMacText.map((m) => m.t);
    expect(order.lastIndexOf("pushToken")).toBeGreaterThan(order.lastIndexOf("device"));
    expect(h.relay.sent("pushToken")[3]).toEqual({ t: "pushToken", v: 1, id: phone.deviceId, token: OTHER_TOKEN, env: "sandbox" });
    // And an ask opening asks the relay to wake it.
    session.close();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([{ t: "push", v: 1, kind: "decision", devices: [phone.deviceId] }]);
  });

  it("is refused unless the relay would take it, and kept nowhere", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    for (const apns of [{ token: TOKEN.toUpperCase(), env: "sandbox" }, { token: TOKEN.slice(2), env: "sandbox" }, { token: TOKEN, env: "development" }]) {
      expect(await session.request({ t: "notify", apns }), JSON.stringify(apns)).toMatchObject({ t: "refused", request: "notify", reason: "push_token" });
    }
    expect(await session.request({ t: "notify", apns: { token: TOKEN } })).toMatchObject({ t: "refused", reason: "malformed" });
    expect(h.pushes.book).toEqual({});
    expect(h.relay.sent("pushToken")).toEqual([]);
    expect(h.remote.snapshot().phones[0]?.push).toBe(false);
  });

  it("takes the other kind away at the relay when a phone moves between an address and a token, and null takes either", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    const id = phone.deviceId;
    await session.request({ t: "notify", endpoint: APPLE });
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox" } });
    await session.request({ t: "notify", endpoint: GOOGLE });
    expect(await session.request({ t: "notify", endpoint: null })).toMatchObject({ t: "done" });
    expect(h.relay.fromMacText.filter((m) => m.t === "webpush" || m.t === "pushToken")).toEqual([
      { t: "webpush", v: 1, id, endpoint: APPLE },
      { t: "webpush", v: 1, id, endpoint: null },
      { t: "pushToken", v: 1, id, token: TOKEN, env: "sandbox" },
      { t: "pushToken", v: 1, id, token: null },
      { t: "webpush", v: 1, id, endpoint: GOOGLE },
      { t: "webpush", v: 1, id, endpoint: null },
    ]);
    expect(h.pushes.book).toEqual({});
  });

  it("is forgotten when the relay says APNs no longer knows it, but not when it speaks of an address", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox" } });
    session.close();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
    // An address gone is not this phone's token.
    h.relay.tellMac({ t: "webpush", v: 1, id: phone.deviceId, endpoint: null });
    await settle();
    expect(h.pushes.book).toEqual({ [phone.deviceId!]: { token: TOKEN, env: "sandbox" } });
    h.relay.tellMac({ t: "pushToken", v: 1, id: phone.deviceId, token: null });
    const device = phone.deviceId!;
    await waitFor(() => !(device in h.pushes.book));
    expect(h.remote.snapshot().phones[0]?.push).toBe(false);
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([]);
  });

  it("is forgotten at Unpair, and handed to the relay again when the switch turns on", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", apns: { token: TOKEN, env: "production" } });
    h.remote.turnOff();
    const before = h.relay.sent("pushToken").length;
    await turnOn(h);
    await waitFor(() => h.relay.sent("pushToken").length === before + 1);
    expect(h.relay.sent("pushToken").at(-1)).toEqual({ t: "pushToken", v: 1, id: phone.deviceId, token: TOKEN, env: "production" });
    await h.remote.unpair(phone.deviceId!);
    expect(h.pushes.book).toEqual({});
  });
});

describe("push", () => {
  it("is sent once for a new ask while no phone is connected, naming the phones with an address", async () => {
    const h = macHarness();
    const phone = await phoneWithPush(h);
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([{ t: "push", v: 1, kind: "decision", devices: [phone.deviceId] }]);
    // The store changes again with the same ask open: nothing more.
    h.remote.publish();
    await settle();
    h.clock.advance(PUSH_GAP_MS);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("push")).toHaveLength(1);
  });

  it("is not sent while a paired phone is connected, nor later for that ask", async () => {
    const h = macHarness();
    const phone = await phoneWithPush(h);
    const session = await phone.connect();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === true);
    await openAsk(h);
    session.close();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
    h.clock.advance(PUSH_GAP_MS);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("push")).toEqual([]);
  });

  it("waits two minutes between two pushes, and does not push later for an ask that opened in the gap", async () => {
    const h = macHarness();
    await phoneWithPush(h);
    await openAsk(h);
    h.clock.advance(PUSH_GAP_MS - 1);
    await openAsk(h);
    expect(h.relay.sent("push")).toHaveLength(1);
    h.clock.advance(1);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("push")).toHaveLength(1);
    await openAsk(h);
    expect(h.relay.sent("push")).toHaveLength(2);
  });

  it("is not sent for the asks already open when the switch turns on, nor with no phone that has an address", async () => {
    const h = macHarness();
    await turnOn(h);
    await pairPhone(h);
    // The sample chats hold two open asks from the start, and no phone has an address.
    h.remote.publish();
    await settle();
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([]);
  });

  it("is not sent while the switch is off", async () => {
    const h = macHarness();
    await phoneWithPush(h);
    h.remote.turnOff();
    await openAsk(h);
    expect(h.relay.sent("push")).toEqual([]);
  });
});

describe("the plan and the store on their own", () => {
  it("pushes for a fresh ask once, lets closed asks go, and keeps the gap", () => {
    const plan = new PushPlan();
    plan.seed(["a"]);
    expect(plan.consider(["a"], 0, true)).toBe(false);
    expect(plan.consider(["a", "b"], 0, true)).toBe(true);
    expect(plan.consider(["a", "b"], PUSH_GAP_MS, true)).toBe(false);
    expect(plan.consider(["a", "b", "c"], PUSH_GAP_MS - 1, true)).toBe(false);
    // Seen while nothing could be pushed: not pushed for later.
    expect(plan.consider(["d"], 10 * PUSH_GAP_MS, false)).toBe(false);
    expect(plan.consider(["d"], 11 * PUSH_GAP_MS, true)).toBe(false);
  });

  it("keeps only device ids with a push address the relay would take", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    const store = localPushStore(storage);
    expect(store.read()).toEqual({});
    store.write({ "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F": APPLE });
    expect(JSON.parse(kept.get(PUSH_KEY)!)).toEqual({ "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F": APPLE });
    kept.set(PUSH_KEY, JSON.stringify({ "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F": "https://example.com/x", nope: APPLE, "E621E1F8-C36C-495A-93FC-0C247A3E6E5F": GOOGLE }));
    expect(store.read()).toEqual({ "E621E1F8-C36C-495A-93FC-0C247A3E6E5F": GOOGLE });
    kept.set(PUSH_KEY, "not json");
    expect(store.read()).toEqual({});
    expect(memoryPushStore({ x: APPLE }).read()).toEqual({});
  });

  it("keeps an APNs target beside the addresses, its token and environment alone (item 241)", () => {
    const one = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
    const two = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
    const three = "11111111-2222-4333-8444-555555555555";
    expect(memoryPushStore({ [one]: APPLE, [two]: { token: TOKEN, env: "sandbox", extra: 1 } as unknown as { token: string; env: "sandbox" } }).read())
      .toEqual({ [one]: APPLE, [two]: { token: TOKEN, env: "sandbox" } });
    const bad = { [one]: { token: TOKEN.toUpperCase(), env: "sandbox" }, [two]: { token: TOKEN, env: "dev" }, [three]: { token: TOKEN } };
    expect(memoryPushStore(bad as never).read()).toEqual({});
    expect(sameTarget({ token: TOKEN, env: "sandbox" }, { token: TOKEN, env: "sandbox" })).toBe(true);
    expect(sameTarget({ token: TOKEN, env: "sandbox" }, { token: TOKEN, env: "production" })).toBe(false);
    expect(sameTarget({ token: TOKEN, env: "sandbox" }, { token: OTHER_TOKEN, env: "sandbox" })).toBe(false);
    expect(sameTarget(APPLE, APPLE)).toBe(true);
    expect(sameTarget(APPLE, null)).toBe(false);
    expect(sameTarget(null, null)).toBe(true);
    expect(sameTarget(TOKEN, { token: TOKEN, env: "sandbox" })).toBe(false);
  });
});

// Item 153i: a lane the terminal helper kept waits on an ask across a restart, and the page that comes back is handed the ask
// rebuilt under the same request id. The phone was told of it before the restart; it is not told twice.
describe("an ask is pushed for once, whichever life of the page it is in", () => {
  /** A life of the page: a plan over a ledger read from the same storage, the switch read as `on`. */
  const life = (kept: Map<string, string>, on: boolean) => {
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    const ledger = new ToldLedger("push", { storage });
    ledger.start(on);
    return new PushPlan(ledger);
  };

  it("does not push again for the ask a restart rebuilds, while the helper is on, and does for a new one", () => {
    const kept = new Map<string, string>();
    expect(life(kept, true).consider(["req-1"], 0, true)).toBe(true);
    const after = life(kept, true);
    expect(after.consider(["req-1"], 10 * PUSH_GAP_MS, true)).toBe(false);
    expect(after.consider(["req-1", "req-2"], 20 * PUSH_GAP_MS, true)).toBe(true);
  });

  it("counts an ask seen while nothing could be pushed as told, as the plan does within a life", () => {
    const kept = new Map<string, string>();
    expect(life(kept, true).consider(["req-1"], 0, false)).toBe(false);
    expect(life(kept, true).consider(["req-1"], 10 * PUSH_GAP_MS, true)).toBe(false);
  });

  it("weighs nothing before the switch is read, then weighs the ask that came first against what an earlier life told (153i review)", () => {
    const kept = new Map<string, string>([["manut.asks.told.push", JSON.stringify(["req-1"])]]);
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    const ledger = new ToldLedger("push", { storage });
    const plan = new PushPlan(ledger);
    // the switch is not read yet: the ask told before the restart is not pushed for again, and nothing counts as seen
    expect(plan.consider(["req-1"], 0, true)).toBe(false);
    ledger.start(true);
    expect(plan.consider(["req-1"], 10 * PUSH_GAP_MS, true)).toBe(false);
    // a new one that came while the switch was being read is pushed for once it is read, and kept for the next life
    expect(plan.consider(["req-1", "req-2"], 20 * PUSH_GAP_MS, true)).toBe(true);
    expect(JSON.parse(kept.get("manut.asks.told.push")!)).toEqual(["req-1", "req-2"]);
  });

  it("with the helper off a restart pushes as it always did, and keeps nothing", () => {
    const kept = new Map<string, string>();
    expect(life(kept, false).consider(["req-1"], 0, true)).toBe(true);
    expect(life(kept, false).consider(["req-1"], 10 * PUSH_GAP_MS, true)).toBe(true);
    expect([...kept.keys()].filter((k) => k.startsWith("manut.asks.told"))).toEqual([]);
  });
});

describe("the iPhone app's Live Activity (item 242)", () => {
  const START = "c3".repeat(32);
  const ACTIVITY = "d4".repeat(40);

  /** Every chat settles: nothing works and no ask is open. */
  function allDone(h: Harness): void {
    h.chats.chats = h.chats.chats.map((c) => ({ ...c, working: false, items: c.items.map((i) => (i.kind === "message" ? i : { ...i, open: false })) }));
  }

  it("keeps the app's tokens with its device token, hands them to the relay, and sends the counts at once", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    // Without Live Activity tokens the relay hears no counts at all.
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox" } });
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toEqual([]);
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", start: START, title: "dropped" } })).toMatchObject({ t: "done" });
    expect(h.pushes.book).toEqual({ [phone.deviceId!]: { token: TOKEN, env: "sandbox", start: START } });
    expect(h.relay.sent("pushToken").at(-1)).toEqual({ t: "pushToken", v: 1, id: phone.deviceId, token: TOKEN, env: "sandbox", start: START });
    // The sample chats: one needs the person, none works. Only the two counts go.
    expect(h.relay.sent("activity")).toEqual([{ t: "activity", v: 1, needsYou: 1, working: 0 }]);
    // A new activity token is handed on, and followed by the counts at once.
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY } })).toMatchObject({ t: "done" });
    expect(h.relay.sent("pushToken").at(-1)).toMatchObject({ start: START, activity: ACTIVITY });
    expect(h.relay.sent("activity")).toHaveLength(2);
    // A token the relay would not send to keeps nothing.
    expect(await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", activity: "AB" } })).toMatchObject({ t: "refused", reason: "push_token" });
    expect(h.pushes.book[phone.deviceId!]).toEqual({ token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY });
    // Kept across a restart of the page, as the device token is.
    expect(memoryPushStore(h.pushes.book).book).toEqual(h.pushes.book);
  });

  it("sends the counts when they change, at most every 15 seconds, on the beat while work goes on, and once when done", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", activity: ACTIVITY } });
    expect(h.relay.sent("activity")).toEqual([{ t: "activity", v: 1, needsYou: 1, working: 0 }]);
    // Kit starts working: inside the gap nothing goes yet, and at its end the change does.
    h.chats.chats = h.chats.chats.map((c) => (c.key === "kit" ? { ...c, working: true } : c));
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(1);
    h.clock.advance(LIVE_GAP_MS);
    await settle();
    expect(h.relay.sent("activity").at(-1)).toEqual({ t: "activity", v: 1, needsYou: 1, working: 1 });
    // Nothing changes: the same counts go again on the beat.
    h.clock.advance(LIVE_BEAT_MS - 1);
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(2);
    h.clock.advance(1);
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(3);
    // Everything settles: done goes once, and then nothing, beat or not.
    allDone(h);
    h.clock.advance(LIVE_GAP_MS);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity").at(-1)).toEqual({ t: "activity", v: 1, needsYou: 0, working: 0 });
    const sent = h.relay.sent("activity").length;
    h.clock.advance(LIVE_BEAT_MS * 3);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(sent);
    session.close();
  });

  it("sends the counts again after the retry's wait when the relay refused them or their push did not go, an end included", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", activity: ACTIVITY } });
    expect(h.relay.sent("activity")).toHaveLength(1);
    allDone(h);
    h.clock.advance(LIVE_GAP_MS);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity").at(-1)).toEqual({ t: "activity", v: 1, needsYou: 0, working: 0 });
    // The end did not go out: nothing goes for the wait, a change included, and then the counts of then.
    h.relay.tellMac({ t: "error", v: 1, code: "activity_failed" });
    await settle();
    h.chats.chats = h.chats.chats.map((c) => (c.key === "kit" ? { ...c, working: true } : c));
    h.remote.publish();
    h.clock.advance(LIVE_RETRY_MS - 1);
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(2);
    allDone(h);
    h.clock.advance(1);
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(3);
    expect(h.relay.sent("activity").at(-1)).toEqual({ t: "activity", v: 1, needsYou: 0, working: 0 });
    // The relay's hour is spent: the same.
    h.relay.tellMac({ t: "error", v: 1, code: "activity_limit" });
    await settle();
    h.clock.advance(LIVE_RETRY_MS);
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(4);
    // Taken, done goes no more.
    h.clock.advance(LIVE_BEAT_MS * 3);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(4);
    session.close();
  });

  it("sends the counts again once the relay is back, from scratch after the switch turns on, and none after Unpair", async () => {
    const h = macHarness();
    await turnOn(h);
    const { phone } = await pairPhone(h);
    const session = await phone.connect();
    await session.request({ t: "notify", apns: { token: TOKEN, env: "sandbox", start: START } });
    expect(h.relay.sent("activity")).toHaveLength(1);
    session.close();
    await waitFor(() => h.remote.snapshot().phones[0]?.connected === false);
    // The relay goes away while the counts change: nothing is kept for it, and the counts of then go once it is back.
    // The gap passes first, since the link dials again a second after it goes.
    h.clock.advance(LIVE_GAP_MS);
    await settle();
    h.relay.cut();
    await waitFor(() => h.remote.snapshot().link === "waiting");
    allDone(h);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(1);
    h.clock.advance(1_000);
    await waitFor(() => h.remote.snapshot().link === "ready");
    await waitFor(() => h.relay.sent("activity").length === 2);
    expect(h.relay.sent("activity").at(-1)).toEqual({ t: "activity", v: 1, needsYou: 0, working: 0 });
    const order = h.relay.fromMacText.map((m) => m.t);
    expect(order.lastIndexOf("activity")).toBeGreaterThan(order.lastIndexOf("pushToken"));
    // Off, nothing goes; on again, the counts go at once.
    h.remote.turnOff();
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(2);
    await turnOn(h);
    await waitFor(() => h.relay.sent("activity").length === 3);
    // Unpaired, the phone's tokens are forgotten, and the relay hears no counts.
    await h.remote.unpair(phone.deviceId!);
    h.chats.chats = h.chats.chats.map((c) => (c.key === "kit" ? { ...c, working: true } : c));
    h.clock.advance(LIVE_GAP_MS);
    h.remote.publish();
    await settle();
    expect(h.relay.sent("activity")).toHaveLength(3);
  });
});
