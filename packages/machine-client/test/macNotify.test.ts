// "Tell me when my Mac needs me" (item 78d, packages/machine-client/src/remote.ts and notify.ts): the switch subscribes with the API's
// push key, and the push address goes to the Mac inside the session (`notify`), never anywhere else; an address the
// relay would not send to, or one the Mac refuses, is ended at once; turned off, or Forget this Mac, ends the
// subscription; and at every session the Mac hears the address as it is now. The desktop's real Mac and the real relay
// take the same request in apps/api/test/remote-phone.test.ts. In the iPhone app (item 241) the same switch registers
// with APNs through the app's own notifications instead, and the token goes to the Mac the same way (`notify` with
// `apns`).
import { type ApnsTarget, importSharedSecret } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { healthOf } from "../src/live";
import type { ActivityCounts, LiveActivity, NativePush, PhonePush, RegisterResult, SubscribeResult } from "../src/notify";
import type { PairResult } from "../src/pair";
import { MacRemote, type MacBackend, type MacView } from "../src/remote";
import type { MacLink, Message, SessionEnd } from "../src/session";
import { memoryVault, type PairedMac } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const KEY = "B".padEnd(87, "k");
const APPLE = "https://web.push.apple.com/QGuQyavXutnMH8iVgwGGgVwKbd5Wfa1DXQWCeQGAkdaBJgJ1wUtklzp9KgAoWwPb";
/// A made-up APNs device token: 32 bytes in hex, as iOS hands one to the app.
const TOKEN = "a1".repeat(32);
const TARGET: ApnsTarget = { token: TOKEN, env: "sandbox" };

class FakeLink implements MacLink {
  readonly sent: Message[] = [];
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  closed = false;
  constructor(readonly answer: (message: Message) => Message | null) {}
  async request(message: Message): Promise<Message | null> {
    if (this.closed) return null;
    this.sent.push(message);
    return this.answer(message);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onEnd?.({ why: "closed" });
  }
  notifies(): Message[] {
    return this.sent.filter((m) => m.t === "notify");
  }
}

/// The browser's push, as a test plays it: what it was asked, and what it answers.
class FakePush implements PhonePush {
  readonly calls: string[] = [];
  endpoint: string | null = null;
  answer: SubscribeResult = { ok: true, endpoint: APPLE };
  constructor(readonly can = true) {}
  supported(): boolean {
    return this.can;
  }
  async current(): Promise<string | null> {
    return this.endpoint;
  }
  async subscribe(key: string): Promise<SubscribeResult> {
    this.calls.push(`subscribe ${key}`);
    if (this.answer.ok) this.endpoint = this.answer.endpoint;
    return this.answer;
  }
  async unsubscribe(): Promise<void> {
    this.calls.push("unsubscribe");
    this.endpoint = null;
  }
}

/// The iPhone app's own notifications (item 241), as a test plays item 240's Swift side: what it was asked, and what it
/// answers.
class FakeNativePush implements NativePush {
  readonly calls: string[] = [];
  target: ApnsTarget | null = null;
  answer: RegisterResult = { ok: true, target: TARGET };
  activity?: LiveActivity;
  /// Holds Apple's answer back until it settles, so a test can change the tokens while the switch turns.
  gate?: Promise<void>;
  async current(): Promise<ApnsTarget | null> {
    return this.target;
  }
  async register(): Promise<RegisterResult> {
    this.calls.push("register");
    const answer = this.answer;
    if (answer.ok) this.target = answer.target;
    if (this.gate) await this.gate;
    return answer;
  }
  async unregister(): Promise<void> {
    this.calls.push("unregister");
    this.target = null;
  }
}

type SetupOptions = {
  key?: string | null;
  push?: FakePush | null;
  macSays?: (message: Message) => Message | null;
  relay?: "on" | "off";
  /// The iPhone app's notifications, and what the health answer says of the relay's push to the app.
  native?: FakeNativePush;
  apns?: boolean | "unreadable";
};

async function setup(options: SetupOptions = {}) {
  const clock = new ManualClock();
  const vault = memoryVault();
  const passkeys = new StandInPasskeys();
  const mac: PairedMac = {
    hostId: "H".repeat(43),
    deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D",
    doorToken: new Uint8Array(32),
    k: await importSharedSecret(new Uint8Array(32).fill(7)),
    credentialId: passkeys.credentialId,
    rpId: "phone.manut.test",
    pairedAt: 0,
  };
  await vault.save(mac);
  const links: FakeLink[] = [];
  let reachable = true;
  const push = options.push === undefined ? new FakePush() : options.push;
  const macSays = options.macSays ?? ((message: Message) => (message.t === "list" ? { t: "chats", chats: [] } : message.t === "notify" ? { t: "done" } : null));
  const asked = { apns: 0 };
  const apns = async () => {
    asked.apns += 1;
    if (options.apns === "unreadable") throw new Error("no health answer");
    return options.apns ?? true;
  };
  const backend: MacBackend = {
    relay: async () => options.relay ?? "on",
    pushKey: async () => (options.key === undefined ? KEY : options.key),
    ...(push ? { push } : {}),
    ...(options.native ? { nativePush: options.native, apns } : {}),
    vault,
    passkeys,
    now: () => clock.now,
    timers: clock,
    pair: async (): Promise<PairResult> => ({ ok: true, mac }),
    connect: async () => {
      if (!reachable) return { ok: false, end: { why: "lost" } };
      const link = new FakeLink(macSays);
      links.push(link);
      return { ok: true, link };
    },
  };
  const remote = new MacRemote(backend);
  return { remote, push: push!, links, link: () => links.at(-1)!, clock, asked, setReachable: (on: boolean) => (reachable = on) };
}

const notify = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view.notify;
};

describe("the switch", () => {
  it("is offered only with the API's push key and a browser that can subscribe", async () => {
    for (const [key, push, offered] of [
      [KEY, new FakePush(true), "yes"],
      [KEY, new FakePush(false), "install"],
      [null, new FakePush(true), "no"],
      [KEY, null, "no"],
    ] as const) {
      const { remote } = await setup({ key, push });
      await remote.start();
      expect(notify(remote.view).offered, `${key} ${push?.can}`).toBe(offered);
    }
  });

  it("subscribes with the key from the tap, and sends the push address to the Mac inside the session", async () => {
    const s = await setup();
    await s.remote.start();
    await settle();
    // At the session's start the Mac hears there is no address yet.
    expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
    const turning = s.remote.notifyOn();
    // Asked before anything awaited, as Safari needs.
    expect(s.push.calls).toEqual([`subscribe ${KEY}`]);
    expect(notify(s.remote.view).busy).toBe(true);
    await turning;
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", endpoint: APPLE });
    expect(notify(s.remote.view)).toEqual({ offered: "yes", on: true, busy: false, note: null });
    // Turned off: the subscription ends, and the Mac forgets the address.
    await s.remote.notifyOff();
    expect(s.push.calls.at(-1)).toBe("unsubscribe");
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", endpoint: null });
    expect(notify(s.remote.view)).toMatchObject({ on: false, note: null });
  });

  it("says why when permission is refused or the subscription fails, and sends nothing", async () => {
    for (const why of ["denied", "failed"] as const) {
      const s = await setup();
      await s.remote.start();
      await settle();
      s.push.answer = { ok: false, why };
      await s.remote.notifyOn();
      expect(notify(s.remote.view)).toMatchObject({ on: false, note: why });
      expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
    }
  });

  it("ends a subscription on a push service the relay does not send to, and one the Mac refuses", async () => {
    const elsewhere = await setup();
    await elsewhere.remote.start();
    await settle();
    elsewhere.push.answer = { ok: true, endpoint: "https://wns2-par02p.notify.windows.com/w/?token=abc" };
    await elsewhere.remote.notifyOn();
    expect(elsewhere.push.calls.at(-1)).toBe("unsubscribe");
    expect(elsewhere.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
    expect(notify(elsewhere.remote.view)).toMatchObject({ on: false, note: "refused" });

    const refused = await setup({ macSays: (m) => (m.t === "list" ? { t: "chats", chats: [] } : m.t === "notify" && m.endpoint ? { t: "refused", reason: "push_address" } : { t: "done" }) });
    await refused.remote.start();
    await settle();
    await refused.remote.notifyOn();
    expect(refused.push.calls.at(-1)).toBe("unsubscribe");
    expect(notify(refused.remote.view)).toMatchObject({ on: false, note: "refused" });

    // A Mac not yet updated keeps no addresses: the phone says to update it.
    const old = await setup({ macSays: (m) => (m.t === "list" ? { t: "chats", chats: [] } : m.t === "notify" ? { t: "refused", reason: "unknown_request" } : null) });
    await old.remote.start();
    await settle();
    await old.remote.notifyOn();
    expect(notify(old.remote.view)).toMatchObject({ on: false, note: "mac" });
  });

  it("turned on while the Mac is away, sends the address at the next session", async () => {
    const s = await setup();
    s.setReachable(false);
    await s.remote.start();
    await settle();
    await s.remote.notifyOn();
    expect(notify(s.remote.view)).toMatchObject({ on: true, note: "later" });
    expect(s.links).toEqual([]);
    s.setReachable(true);
    s.clock.advance(1_000);
    await settle();
    expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: APPLE }]);
    expect(notify(s.remote.view)).toMatchObject({ on: true, note: null });
  });

  it("reads as on when the app already holds a subscription, and Forget this Mac ends it", async () => {
    const push = new FakePush();
    push.endpoint = APPLE;
    const s = await setup({ push });
    await s.remote.start();
    expect(notify(s.remote.view).on).toBe(true);
    await settle();
    expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: APPLE }]);
    expect(await s.remote.forget()).toBe(true);
    await settle();
    expect(push.calls).toEqual(["unsubscribe"]);
  });

  it("asks nothing of the browser while the relay is off", async () => {
    const s = await setup({ relay: "off" });
    await s.remote.start();
    expect(s.remote.view).toEqual({ phase: "unavailable" });
    expect(s.push.calls).toEqual([]);
  });
});

describe("in the iPhone app (item 241)", () => {
  const refusing = (reason: string) => (m: Message) =>
    m.t === "list" ? { t: "chats", chats: [] } : m.t === "notify" && m.apns ? { t: "refused", reason } : m.t === "notify" ? { t: "done" } : null;

  it("is offered while the relay pushes to the app, in place of the browser's push, which is never asked", async () => {
    for (const [apns, offered] of [[true, "yes"], [false, "no"], ["unreadable", "no"]] as const) {
      const s = await setup({ native: new FakeNativePush(), apns });
      await s.remote.start();
      expect(notify(s.remote.view).offered, String(apns)).toBe(offered);
      await settle();
      expect(s.push.calls).toEqual([]);
    }
  });

  it("registers from the tap, and sends the token and its environment to the Mac inside the session", async () => {
    const native = new FakeNativePush();
    const s = await setup({ native });
    await s.remote.start();
    await settle();
    expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
    const turning = s.remote.notifyOn();
    // Asked before anything awaited, so iOS's permission prompt opens from the tap.
    expect(native.calls).toEqual(["register"]);
    expect(notify(s.remote.view).busy).toBe(true);
    await turning;
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", apns: { token: TOKEN, env: "sandbox" } });
    expect(notify(s.remote.view)).toEqual({ offered: "yes", on: true, busy: false, note: null });
    // Turned off: the app unregisters, and the Mac forgets the token through the same `endpoint: null` every Mac reads.
    await s.remote.notifyOff();
    expect(native.calls.at(-1)).toBe("unregister");
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", endpoint: null });
    expect(notify(s.remote.view)).toMatchObject({ on: false, note: null });
    expect(s.push.calls).toEqual([]);
  });

  it("says why when permission is refused or registration fails, and sends nothing", async () => {
    for (const why of ["denied", "failed"] as const) {
      const native = new FakeNativePush();
      native.answer = { ok: false, why };
      const s = await setup({ native });
      await s.remote.start();
      await settle();
      await s.remote.notifyOn();
      expect(notify(s.remote.view)).toMatchObject({ on: false, note: why });
      expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
    }
  });

  it("ends a registration whose token the relay would not take, one the Mac refuses, and one a Mac not yet updated cannot keep", async () => {
    for (const odd of [{ token: TOKEN.toUpperCase(), env: "sandbox" }, { token: TOKEN, env: "development" }, { token: "ab", env: "production" }]) {
      const native = new FakeNativePush();
      native.answer = { ok: true, target: odd as ApnsTarget };
      const s = await setup({ native });
      await s.remote.start();
      await settle();
      await s.remote.notifyOn();
      expect(native.calls, JSON.stringify(odd)).toEqual(["register", "unregister"]);
      expect(s.link().notifies()).toEqual([{ t: "notify", endpoint: null }]);
      expect(notify(s.remote.view)).toMatchObject({ on: false, note: "refused" });
    }

    const refused = await setup({ native: new FakeNativePush(), macSays: refusing("push_token") });
    await refused.remote.start();
    await settle();
    await refused.remote.notifyOn();
    expect(notify(refused.remote.view)).toMatchObject({ on: false, note: "refused" });

    // A Mac from before item 241 reads a token as a malformed request: the phone says to update the Mac.
    const native = new FakeNativePush();
    const old = await setup({ native, macSays: refusing("malformed") });
    await old.remote.start();
    await settle();
    await old.remote.notifyOn();
    expect(native.calls).toEqual(["register", "unregister"]);
    expect(notify(old.remote.view)).toMatchObject({ on: false, note: "mac" });
  });

  it("turned on while the Mac is away, sends the token at the next session", async () => {
    const s = await setup({ native: new FakeNativePush() });
    s.setReachable(false);
    await s.remote.start();
    await settle();
    await s.remote.notifyOn();
    expect(notify(s.remote.view)).toMatchObject({ on: true, note: "later" });
    s.setReachable(true);
    s.clock.advance(1_000);
    await settle();
    expect(s.link().notifies()).toEqual([{ t: "notify", apns: { token: TOKEN, env: "sandbox" } }]);
    expect(notify(s.remote.view)).toMatchObject({ on: true, note: null });
  });

  it("reads as on when the app is registered, tells the Mac at each session, ends a token the Mac refuses, and Forget this Mac unregisters", async () => {
    const native = new FakeNativePush();
    native.target = TARGET;
    const s = await setup({ native });
    await s.remote.start();
    expect(notify(s.remote.view).on).toBe(true);
    await settle();
    expect(s.link().notifies()).toEqual([{ t: "notify", apns: { token: TOKEN, env: "sandbox" } }]);
    expect(await s.remote.forget()).toBe(true);
    await settle();
    expect(native.calls).toEqual(["unregister"]);
    expect(s.push.calls).toEqual([]);

    const kept = new FakeNativePush();
    kept.target = TARGET;
    const refused = await setup({ native: kept, macSays: refusing("push_token") });
    await refused.remote.start();
    await settle();
    expect(kept.calls).toEqual(["unregister"]);
    expect(notify(refused.remote.view)).toMatchObject({ on: false, note: "refused" });
  });

  it("asks nothing of the app while the relay is off", async () => {
    const native = new FakeNativePush();
    const s = await setup({ native, relay: "off" });
    await s.remote.start();
    expect(s.remote.view).toEqual({ phase: "unavailable" });
    expect(s.asked.apns).toBe(0);
    expect(native.calls).toEqual([]);
  });
});

/// The app's Live Activity (item 242), as a test plays its Swift side: who listens, and what it was asked to show.
class FakeLiveActivity implements LiveActivity {
  readonly shown: ActivityCounts[] = [];
  readonly listeners = new Set<() => void>();
  constructor(readonly pushToStart: boolean) {}
  watch(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async show(counts: ActivityCounts): Promise<void> {
    this.shown.push(counts);
  }
  /// The tokens changed on the phone.
  changed(): void {
    for (const listener of this.listeners) listener();
  }
}

describe("the iPhone app's Live Activity (item 242)", () => {
  const START = "c3".repeat(32);
  const ACTIVITY = "d4".repeat(40);
  const rows = [
    { chat: "a", title: "Refund for order 1042", state: "needs_you", updatedAt: 1 },
    { chat: "b", title: "Price list", state: "working", updatedAt: 2 },
    { chat: "c", title: "Stock", state: "working", updatedAt: 3 },
    { chat: "d", title: "Done one", state: "done", updatedAt: 4 },
  ];
  const listing = (message: Message): Message | null => (message.t === "list" ? { t: "chats", chats: rows } : message.t === "notify" ? { t: "done" } : null);

  it("hands the Mac its tokens with the device token, and again within the session whenever they change", async () => {
    const native = new FakeNativePush();
    const live = new FakeLiveActivity(true);
    native.activity = live;
    native.answer = { ok: true, target: { token: TOKEN, env: "sandbox", start: START } };
    const s = await setup({ native });
    await s.remote.start();
    await settle();
    await s.remote.notifyOn();
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", apns: { token: TOKEN, env: "sandbox", start: START } });
    // An activity started by push gave its token while the app is open: the Mac hears it now.
    native.target = { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY, extra: "dropped" } as ApnsTarget;
    live.changed();
    await settle();
    expect(s.link().notifies().at(-1)).toEqual({ t: "notify", apns: { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY } });
    // iOS lets the relay start it here, so the app never shows one of its own.
    expect(live.shown).toEqual([]);
    // Gone with the tab: it listens no more.
    s.remote.dispose();
    expect(live.listeners.size).toBe(0);
  });

  it("hands on tokens that changed while the switch was turning, once the turn has told the Mac", async () => {
    const native = new FakeNativePush();
    const live = new FakeLiveActivity(true);
    native.activity = live;
    native.answer = { ok: true, target: { token: TOKEN, env: "sandbox", start: START } };
    let answer!: () => void;
    native.gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const s = await setup({ native });
    await s.remote.start();
    await settle();
    const before = s.link().notifies().length;
    const turning = s.remote.notifyOn();
    await settle();
    // The activity's token comes while Apple's answer is out: nothing goes yet.
    native.target = { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY };
    live.changed();
    await settle();
    expect(s.link().notifies()).toHaveLength(before);
    // The turn tells the Mac what it was answered, and the token that came meanwhile follows.
    answer();
    await turning;
    await settle();
    expect(s.link().notifies().slice(before)).toEqual([
      { t: "notify", apns: { token: TOKEN, env: "sandbox", start: START } },
      { t: "notify", apns: { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY } },
    ]);
  });

  it("keeps its own activity from the list's states where iOS cannot start one by push, only with the switch on", async () => {
    const native = new FakeNativePush();
    const live = new FakeLiveActivity(false);
    native.activity = live;
    const s = await setup({ native, macSays: listing });
    await s.remote.start();
    await settle();
    // The switch is off: nothing is shown.
    expect(live.shown).toEqual([]);
    await s.remote.notifyOn();
    s.clock.advance(5_000);
    await settle();
    // Only the two counts, from the rows' states; never a title.
    expect(live.shown.at(-1)).toEqual({ needsYou: 1, working: 2 });
    expect(JSON.stringify(live.shown)).not.toContain("Refund");
  });
});

describe("the push key", () => {
  it("comes from the API's public health answer, only while the relay is on", async () => {
    const answer = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as unknown as typeof fetch;
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "on", webPush: KEY }))).toEqual({ relay: "on", webPush: KEY, apns: false });
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "off", webPush: KEY }))).toEqual({ relay: "off", webPush: null, apns: false });
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "on", webPush: "short" }))).toEqual({ relay: "on", webPush: null, apns: false });
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "on" }))).toEqual({ relay: "on", webPush: null, apns: false });
    expect(await healthOf("https://dev.manut.xyz", answer({}, false))).toEqual({ relay: "unknown", webPush: null, apns: false });
  });

  it("says the relay pushes to the iPhone app only when it is on and says so", async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "on", apns: "on" }))).toEqual({ relay: "on", webPush: null, apns: true });
    expect(await healthOf("https://dev.manut.xyz", answer({ relay: "off", apns: "on" }))).toEqual({ relay: "off", webPush: null, apns: false });
    for (const apns of ["off", true, "yes", null]) {
      expect((await healthOf("https://dev.manut.xyz", answer({ relay: "on", apns }))).apns, String(apns)).toBe(false);
    }
  });
});
