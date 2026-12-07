// The stand-in phone of item 212 against the real Mac side (`RemoteMac`, with chats a test controls): it times what a phone does,
// by the clock it is given, over the local door and over the relay; it says what happened when the Mac is silent, refuses, or has
// nothing to allow; it waits the hidden minutes between visits; and what it keeps holds no token, no key and no chat's words. The
// door's own rules are tested in `localRoad.test.ts` and in Rust; this file tests the phone.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DESKTOP_NAME } from "@manut/machine-client";
import { toBase64Url } from "@manut/remote-channel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAIN } from "./chats";
import { settle } from "./clock";
import { type Harness, macHarness, RP, turnOn, waitFor } from "./harness";
import { FakeLocalDoor } from "./localDoor";
import { PhoneSession, type PhoneSocket, TestAuthenticator, TestPhone } from "./phone";
import { ANSWER_MS, MOVES, type Row, STANDIN_ASK_PREFIX, StandInPhone, type Timing, type Wire, renderRows, roadPhone, unpairBefore, unpairReminder, webSocketTo } from "./standinPhone";

/** An ask as the stand-in agent names its own (`standin-ask-<process>-<turn>`), the only kind a visit allows. */
const ours = (turn: number): string => `${STANDIN_ASK_PREFIX}1234-${turn}`;

/** One Mac with its local door on, and a desktop-named phone paired to it that can come by either road. `wrap` is what the local
 *  road's socket is passed through, for a test that makes the Mac late or silent on it. The first chat's one ask is named `askId`:
 *  the stand-in agent's, unless a test says it is some other agent's, as real work waiting on the same Mac would be. */
async function rig(wrap: (socket: PhoneSocket) => PhoneSocket = (socket) => socket, askId: string = ours(1)) {
  const door = new FakeLocalDoor();
  const h = macHarness({ localDoor: door.shell });
  await turnOn(h);
  const road = roadPhone({ relay: h.relay.connectPhone, local: (hostId) => wrap(door.connectPhone(hostId)) });
  expect(await h.remote.startPairing()).toBe(true);
  const view = h.remote.snapshot().pairing;
  if (view.phase !== "showing") throw new Error(view.phase);
  expect(await road.phone.pair(view.link, (code) => h.remote.typeCode(code), { rp: RP })).toBe("paired");
  await waitFor(() => h.remote.snapshot().pairing.phase === "paired" && h.relay.devices.has(road.phone.deviceId!));
  expect(await h.remote.turnLocalOn()).toBe(true);
  h.chats.update("buddy", (items) => items.map((i) => (i.kind === "approval" ? { ...i, id: askId } : i)));
  return { h, door, ...road };
}

/** A clock a test moves: it moves `tick` each time it is read, and by the length of every wait. */
function clockBy(tick = 0) {
  let t = 0;
  const waits: number[] = [];
  const timing: Timing = {
    now: () => {
      const at = t;
      t += tick;
      return at;
    },
    wait: async (ms) => {
      waits.push(ms);
      t += ms;
    },
  };
  return { timing, waits, jump: (ms: number) => void (t += ms) };
}

/** An approval a phone may allow, added to the first chat as the agent would ask it. */
function withAsk(h: Harness, id: string) {
  h.chats.update("buddy", (items) => [
    ...items,
    { kind: "approval", id, ts: 1_800_000_300, open: true, title: "Send a LINE broadcast", command: PLAIN.command, cwd: "/Users/owner/shop", choices: ["once", "session", "always", "deny"] },
  ]);
}

const moves = (rows: readonly Row[]) => rows.map((r) => [r.move, r.ms]);

describe("a visit by the local road", () => {
  it("times the session, the list, the open, the catch-up and Allow by the clock it is given, and Allow reaches the Mac", async () => {
    const { h, door, phone, use } = await rig();
    use("local");
    // read twice for each move, so each took one tick
    const stand = new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(10).timing });
    const frames = door.carried.length;
    const relayFrames = h.relay.carried.length;
    const rows = await stand.visit(1);
    expect(moves(rows)).toEqual(MOVES.map((m) => [m, 10]));
    expect(rows.every((r) => r.hidden === 1)).toBe(true);
    // the Mac was asked, and settled the ask with the phone's passkey answer
    expect(h.chats.done).toMatchObject([{ action: "allowOnce", chat: "buddy", ask: ours(1) }]);
    // the frames crossed the door, and none crossed the relay
    expect(door.carried.length).toBeGreaterThan(frames);
    expect(h.relay.carried.slice(relayFrames).filter((c) => c.from === "phone")).toEqual([]);
  });

  it("says the local hello on the door and never the token", async () => {
    const { door, phone, use } = await rig();
    use("local");
    await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing }).visit(1);
    const words = door.carried.filter((c): c is string => typeof c === "string");
    const hellos = words.filter((w) => w.includes('"hello"')).map((w) => JSON.parse(w) as Record<string, unknown>);
    expect(hellos).toHaveLength(1);
    expect(Object.keys(hellos[0]!).sort()).toEqual(["device", "nonce", "proof", "t", "ts", "v"]);
    expect(words.join("\n")).not.toContain(phone.secrets().token);
  });

  it("holds nothing in its rows but numbers and fixed words: no token, no key, no chat's words", async () => {
    const { phone, use } = await rig();
    use("local");
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(3).timing }).visit(15);
    const text = JSON.stringify(rows) + renderRows(rows);
    const { token, secret } = phone.secrets();
    for (const hidden of [token!, toBase64Url(secret!), ...Object.values(PLAIN), "buddy", ours(1)]) expect(text).not.toContain(hidden);
  });
});

describe("pairing as a desktop", () => {
  it("waits for the digits only as long as it is told, and says nothing was typed", async () => {
    const door = new FakeLocalDoor();
    const h = macHarness({ localDoor: door.shell });
    await turnOn(h);
    const { phone } = roadPhone({ relay: h.relay.connectPhone, local: door.connectPhone });
    expect(await h.remote.startPairing()).toBe(true);
    const view = h.remote.snapshot().pairing;
    if (view.phase !== "showing") throw new Error(view.phase);
    // nobody types the digits at the Mac: the grant never comes
    await expect(phone.pair(view.link, async () => undefined, { rp: RP, grantWaitMs: 30 })).rejects.toThrow("no message");
  });
});

describe("a visit by the relay", () => {
  it("takes the same moves and uses no frame of the door", async () => {
    const { door, phone, use } = await rig();
    use("relay");
    const frames = door.carried.length;
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(10).timing }).visit(1);
    expect(moves(rows)).toEqual(MOVES.map((m) => [m, 10]));
    expect(door.carried.length).toBe(frames);
  });
});

describe("what a visit says when the Mac does not do as asked", () => {
  it("says it got no answer from a Mac that went quiet, after the real wait, and tries nothing more", async () => {
    const { door, phone, use } = await rig();
    use("local");
    // every frame the Mac sends back is swallowed once the session is open: its answers never arrive. The wait of 30 ms is for the
    // requests, to make a quiet Mac quick to test, and a session is opened in the time the phone gives itself by default
    const open = async () => {
      const session = await phone.connect();
      door.shell.send = async () => true;
      return session;
    };
    const rows = await new StandInPhone({ phone, open, timing: clockBy().timing, answerMs: 30 }).visit(15);
    expect(rows.map((r) => [r.move, r.ms, r.note])).toEqual([
      ["connect", 0, ""],
      ["list", null, "no answer in 30 ms"],
      ["open", null, "not tried: the move before it failed"],
      ["catchup", null, "not tried: the move before it failed"],
      ["allow", null, "not tried: the move before it failed"],
    ]);
  });

  it("gives Allow the same wait as the other moves, so a Mac that goes quiet at Allow is told after that wait and not the session's own", async () => {
    const { door, phone, use } = await rig();
    use("local");
    // the Mac answers the list, the open and the catch-up, and then goes quiet
    const open = async () => {
      const session = await phone.connect();
      const real = session.request.bind(session);
      session.request = async (message, ms) => {
        const reply = await real(message, ms);
        if (message.t === "catchup") door.shell.send = async () => true;
        return reply;
      };
      return session;
    };
    const rows = await new StandInPhone({ phone, open, timing: clockBy().timing, answerMs: 30 }).visit(60);
    expect(rows.map((r) => [r.move, r.ms === null ? null : "time", r.note])).toEqual([
      ["connect", "time", ""],
      ["list", "time", ""],
      ["open", "time", ""],
      ["catchup", "time", expect.stringMatching(/^(\d+ events|snapshot)$/)],
      ["allow", null, "no answer in 30 ms"],
    ]);
  });

  it("says the door did not say ready when it turns the hello away, and tries nothing more", async () => {
    const { h, phone, use } = await rig();
    use("local");
    // the Mac no longer holds this device, so the door ends the socket at the hello
    await h.remote.unpair(phone.deviceId!);
    await settle();
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing }).visit(60);
    expect(rows.map((r) => [r.move, r.ms, r.note])).toEqual([
      ["connect", null, "the door did not say ready"],
      ["list", null, "not tried: no session"],
      ["open", null, "not tried: no session"],
      ["catchup", null, "not tried: no session"],
      ["allow", null, "not tried: no session"],
    ]);
  });

  it("reports an Allow the Mac refused with its reason and no time", async () => {
    const { phone, use } = await rig();
    use("local");
    vi.spyOn(phone, "allow").mockResolvedValue({ t: "refused", reason: "revision" });
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(1).timing }).visit(1);
    expect(rows.at(-1)).toEqual({ hidden: 1, move: "allow", ms: null, note: "refused: revision" });
    expect(rows.slice(0, -1).every((r) => r.ms === 1)).toBe(true);
  });

  it("opens a chat with no ask waiting and does not Allow", async () => {
    const { h, phone, use } = await rig();
    use("local");
    h.chats.chats = h.chats.chats.filter((c) => c.key === "kit");
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(1).timing }).visit(1);
    expect(rows.map((r) => r.move)).toEqual([...MOVES]);
    expect(rows.slice(0, 4).every((r) => r.ms === 1)).toBe(true);
    expect(rows[4]).toEqual({ hidden: 1, move: "allow", ms: null, note: "no open ask to allow" });
    expect(h.chats.done).toEqual([]);
  });

  // The Mac a visit comes to may have real work waiting on a person. A benchmark that signed Allow for it would release an action
  // nobody meant it to, so a visit allows only the stand-in agent's own ask and says what it left alone.
  it("never Allows an ask that is not the stand-in agent's, and says it left it alone", async () => {
    const { h, phone, use } = await rig(undefined, "req-1");
    use("local");
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(1).timing }).visit(1);
    expect(rows.slice(0, 4).every((r) => r.ms === 1)).toBe(true);
    expect(rows[4]).toEqual({ hidden: 1, move: "allow", ms: null, note: "an open ask that is not the stand-in agent's, left alone" });
    expect(h.chats.done).toEqual([]);
  });

  it("Allows the stand-in agent's ask wherever it stands among a chat's asks, and no other", async () => {
    const { h, phone, use } = await rig(undefined, "req-1");
    use("local");
    withAsk(h, ours(7));
    withAsk(h, "req-9");
    await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(1).timing }).visit(1);
    expect(h.chats.done).toMatchObject([{ action: "allowOnce", chat: "buddy", ask: ours(7) }]);
  });

  it("names the stand-in agent's asks as the script that makes them does", () => {
    const script = readFileSync(fileURLToPath(new URL("../../../scripts/standin-claude.sh", import.meta.url)), "utf8");
    expect(script).toContain(`"${STANDIN_ASK_PREFIX}$tag"`);
  });

  it("says when the Mac has no chat at all", async () => {
    const { h, phone, use } = await rig();
    use("local");
    h.chats.chats = [];
    const rows = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy(1).timing }).visit(1);
    expect(rows.map((r) => [r.move, r.ms === null ? "none" : "time", r.note])).toEqual([
      ["connect", "time", ""],
      ["list", "none", "no chat to open"],
      ["open", "none", "not tried: no chat"],
      ["catchup", "none", "not tried: no chat"],
      ["allow", "none", "not tried: no chat"],
    ]);
  });
});

/** A road on which the Mac says `heard` things to the phone and then nothing more: a window that stopped answering. */
const silentAfter =
  (heard: number) =>
  (inner: PhoneSocket): PhoneSocket => {
    let count = 0;
    const outer: PhoneSocket = { send: (data) => inner.send(data), close: (code, reason) => inner.close(code, reason), onmessage: null, onclose: null };
    inner.onmessage = (event) => {
      if (count++ < heard) outer.onmessage?.(event);
    };
    inner.onclose = (event) => outer.onclose?.(event);
    return outer;
  };

/** `silentAfter`, and how many times the phone shut the socket it was given: a visit that gives up on a Mac must not leave one open. */
function silentAndCounted(heard: number) {
  let shut = 0;
  const wrap = (inner: PhoneSocket): PhoneSocket => {
    const outer = silentAfter(heard)(inner);
    const close = outer.close.bind(outer);
    outer.close = (code, reason) => {
      shut++;
      close(code, reason);
    };
    return outer;
  };
  return { wrap, shut: () => shut };
}

const realDateNow = Date.now.bind(Date);
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const nextTurn = (): Promise<void> =>
  typeof setImmediate === "function"
    ? new Promise<void>((resolve) => setImmediate(resolve))
    : new Promise<void>((resolve) => realSetTimeout(resolve, 0));

/** Runs a connect-timeout check under selective fake timers after real-timer rig() setup has finished. */
async function withFakeConnectTimers<T>(fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  try {
    return await fn();
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
}

/** Drives a promise whose connect timeout runs after async WebCrypto hello work, advancing fake timers only once a timer is armed. */
async function settleWithFakeTimers<T>(promise: Promise<T>, stepMs = 20, timeoutMs = 5_000): Promise<T> {
  let done = false;
  const wrapped = promise.finally(() => {
    done = true;
  });
  // Attach a catch handler so a fast rejection during timer stepping never triggers an unhandledRejection warning.
  wrapped.catch(() => undefined);
  const deadline = realDateNow() + timeoutMs;
  let idleTurns = 0;
  while (!done && realDateNow() < deadline) {
    // Fall back to a real 1 ms timer after quick setImmediate yields so off-thread WebCrypto never starves on loaded CI runners.
    await (idleTurns < 200 ? nextTurn() : new Promise<void>((resolve) => realSetTimeout(resolve, 1)));
    if (done) break;
    if (vi.getTimerCount() > 0) {
      idleTurns = 0;
      await vi.advanceTimersByTimeAsync(stepMs);
    } else {
      idleTurns++;
    }
  }
  if (!done) throw new Error("timed out waiting for fake timers to settle");
  return wrapped;
}

describe("the wait for a session to open", () => {
  it("gives the door's ready and the Mac's welcome the wait it is told, and not the five seconds it gives itself", async () => {
    // first the Mac says nothing at all, then it says ready and no more
    for (const heard of [0, 1]) {
      const { phone, use } = await rig(silentAfter(heard));
      use("local");
      await withFakeConnectTimers(async () => {
        const began = Date.now();
        await expect(settleWithFakeTimers(phone.connect(60))).rejects.toThrow("no message");
        expect(Date.now() - began).toBeLessThan(2_000);
      });
    }
  });

  it("tells the way it opens a session the wait of its requests", async () => {
    const { phone, use } = await rig();
    use("local");
    const told: number[] = [];
    const open = (ms: number) => (told.push(ms), phone.connect(ms));
    await new StandInPhone({ phone, open, timing: clockBy().timing, answerMs: 4_321 }).visit(1);
    await new StandInPhone({ phone, open, timing: clockBy().timing }).visit(1);
    expect(told).toEqual([4_321, ANSWER_MS]);
  });

  it("says a Mac that never welcomed it gave no answer in that wait, and tries nothing more", async () => {
    const { phone, use } = await rig(silentAfter(1));
    use("local");
    const rows = await withFakeConnectTimers(async () => {
      const began = Date.now();
      const result = await settleWithFakeTimers(new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing, answerMs: 60 }).visit(15));
      expect(Date.now() - began).toBeLessThan(2_000);
      return result;
    });
    expect(rows.map((r) => [r.move, r.ms, r.note])).toEqual([
      ["connect", null, "no answer in 60 ms"],
      ["list", null, "not tried: no session"],
      ["open", null, "not tried: no session"],
      ["catchup", null, "not tried: no session"],
      ["allow", null, "not tried: no session"],
    ]);
  });

  // A session that never opened is nobody's to close but the phone's own: the visit gets no handle to it, so a socket left open
  // here stays open for as long as the run does, and each timed-out visit of a sweep leaves one on the Mac's side (CodeRabbit on #284).
  it("shuts the socket it opened when the door never says ready, and when the Mac never welcomes it, and says what went wrong", async () => {
    for (const [heard, why] of [[0, "no message"], [1, "no message"]] as const) {
      const watched = silentAndCounted(heard);
      const { phone, use } = await rig(watched.wrap);
      use("local");
      await withFakeConnectTimers(async () => {
        await expect(settleWithFakeTimers(phone.connect(60))).rejects.toThrow(why);
      });
      expect(watched.shut(), `after ${heard} thing heard`).toBe(1);
    }
  });

  it("shuts the socket of a door that turns its hello away, and rethrows what it said", async () => {
    const { phone, use } = await rig((inner) => {
      // the door's own answer to the hello is replaced by something that is not `ready`
      const outer: PhoneSocket = { send: (data) => inner.send(data), close: (code, reason) => (shut++, inner.close(code, reason)), onmessage: null, onclose: null };
      inner.onmessage = () => outer.onmessage?.({ data: JSON.stringify({ t: "refused" }) });
      inner.onclose = (event) => outer.onclose?.(event);
      return outer;
    });
    let shut = 0;
    use("local");
    await expect(phone.connect(60)).rejects.toThrow('relay said {"t":"refused"}');
    expect(shut).toBe(1);
  });

  it("leaves no socket open after a sweep of visits that all got no answer", async () => {
    const watched = silentAndCounted(1);
    const { phone, use } = await rig(watched.wrap);
    use("local");
    const rows = await withFakeConnectTimers(() =>
      settleWithFakeTimers(new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing, answerMs: 40 }).sweep([1, 15, 60])),
    );
    expect(rows.filter((r) => r.move === "connect").map((r) => r.note)).toEqual(Array(3).fill("no answer in 40 ms"));
    expect(watched.shut()).toBe(3);
  });

  it("shuts nothing of a session that opened: a visit closes its own, once", async () => {
    const watched = silentAndCounted(Infinity);
    const { phone, use } = await rig(watched.wrap);
    use("local");
    await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing }).visit(1);
    expect(watched.shut()).toBe(1);
  });
});

describe("a request's wait", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("ends at the wait it was given however many events the Mac pushes while it waits", async () => {
    const session = new PhoneSession({ send() {}, close() {}, onmessage: null, onclose: null }, {} as never, {} as never);
    let pushed = 0;
    session.sendRaw = async () => undefined;
    // an event every 10 ms and never an answer; a receive honours the time it is given, as the inbox does
    session.receive = async (ms?: number) => {
      if (ms === undefined || ms < 10) throw new Error("no message");
      await new Promise((resolve) => setTimeout(resolve, 10));
      pushed++;
      return pushed > 300 ? null : { t: "event", n: pushed };
    };
    const attempt = expect(session.request({ t: "catchup" }, 100)).rejects.toThrow("no message");
    await vi.advanceTimersByTimeAsync(110);
    await attempt;
    // a wait that began again at each event would have gone on for as long as the events came
    expect(pushed).toBeLessThan(30);
    // and what the Mac pushed meanwhile is kept for the phone to read
    expect((await session.pushed(1))[0]).toEqual({ t: "event", n: 1 });
  });

  it("rejects a matching reply queued after the deadline without resetting the wait", async () => {
    const session = new PhoneSession({ send() {}, close() {}, onmessage: null, onclose: null }, {} as never, {} as never);
    const now = vi.spyOn(performance, "now");
    try {
      let elapsed = 0;
      now.mockImplementation(() => elapsed);
      session.sendRaw = async () => undefined;
      session.receive = async () => {
        elapsed += 60;
        return elapsed === 60 ? { t: "event" } : { id: 1, t: "events" };
      };
      await expect(session.request({ t: "catchup" }, 100)).rejects.toThrow("no message");
      expect(await session.pushed(1)).toEqual([{ t: "event" }]);
    } finally {
      now.mockRestore();
    }
  });

  it("still takes an answer that comes after some events, and keeps the events", async () => {
    const session = new PhoneSession({ send() {}, close() {}, onmessage: null, onclose: null }, {} as never, {} as never);
    session.sendRaw = async () => undefined;
    const said = [{ t: "event", n: 1 }, { t: "road", n: 2 }, { id: 1, t: "events", events: [] }];
    session.receive = async () => said.shift() ?? null;
    const reply = await session.request({ t: "catchup" }, 1_000);
    expect(reply).toEqual({ id: 1, t: "events", events: [] });
    expect(session.roads).toEqual([{ t: "road", n: 2 }]);
    expect(await session.pushed(1)).toEqual([{ t: "event", n: 1 }]);
  });
});

describe("a receive's wait", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  /** A session whose inbox gives a frame every 10 ms and throws when it is given less time than that, as the real one throws when its
   *  time is up, and whose channel opens every frame to nothing but the last: a message of several chunks. `frames` counts what came. */
  function chunked(opening: (n: number) => Uint8Array | null, stopAfter: number) {
    const seen = { frames: 0 };
    const inbox = {
      next: async (ms: number): Promise<unknown> => {
        if (ms < 10) throw new Error("no message");
        await new Promise((resolve) => setTimeout(resolve, 10));
        seen.frames++;
        return seen.frames > stopAfter ? null : new Uint8Array([seen.frames]);
      },
    };
    const channel = { open: async () => opening(seen.frames) };
    return { seen, session: new PhoneSession({ send() {}, close() {}, onmessage: null, onclose: null }, inbox as never, channel as never) };
  }

  it("ends at the wait it was given however many chunks of one message arrive while it waits", async () => {
    // the message's last chunk never comes, so the chunks keep coming for as long as the inbox is asked
    const { seen, session } = chunked(() => null, 60);
    const attempt = expect(session.receive(100)).rejects.toThrow("no message");
    await vi.advanceTimersByTimeAsync(110);
    await attempt;
    // a wait that began again at each chunk would have taken all sixty and then found the socket closed
    expect(seen.frames).toBeLessThan(30);
  });

  it("ends at the wait it was given however many frames that are not binary arrive while it waits", async () => {
    let frames = 0;
    const inbox = {
      next: async (ms: number): Promise<unknown> => {
        if (ms < 10) throw new Error("no message");
        await new Promise((resolve) => setTimeout(resolve, 10));
        // the socket closes after sixty, so a wait that began again at each frame ends in a null and not in a test that never ends
        return ++frames > 60 ? null : "a text frame";
      },
    };
    const session = new PhoneSession({ send() {}, close() {}, onmessage: null, onclose: null }, inbox as never, { open: async () => null } as never);
    const attempt = expect(session.receive(100)).rejects.toThrow("no message");
    await vi.advanceTimersByTimeAsync(110);
    await attempt;
    expect(frames).toBeLessThan(30);
  });

  it("still returns a message whose chunks come in time and fit the wait as a whole", async () => {
    const whole = new TextEncoder().encode(JSON.stringify({ t: "events", n: 3 }));
    const { seen, session } = chunked((n) => (n < 3 ? null : whole), 10);
    const pending = session.receive(1_000);
    await vi.advanceTimersByTimeAsync(30);
    expect(await pending).toEqual({ t: "events", n: 3 });
    expect(seen.frames).toBe(3);
  });
});

describe("the sweep through the hidden minutes", () => {
  it("waits until each minute by the clock it is given and visits there, each time asking the Mac anew", async () => {
    const { h, phone, use } = await rig();
    use("local");
    const clock = clockBy();
    let visits = 0;
    // each visit finds a new ask waiting, as the stand-in agent's next turn would put one
    const open = async (ms: number) => {
      if (++visits > 1) withAsk(h, ours(visits));
      return phone.connect(ms);
    };
    const rows = await new StandInPhone({ phone, open, timing: clock.timing }).sweep([1, 15, 60]);
    expect(clock.waits).toEqual([60_000, 14 * 60_000, 45 * 60_000]);
    expect([...new Set(rows.map((r) => r.hidden))]).toEqual([1, 15, 60]);
    expect(rows).toHaveLength(15);
    expect(h.chats.done.map((d) => d.ask)).toEqual([ours(1), ours(2), ours(3)]);
    expect(rows.filter((r) => r.move === "catchup").every((r) => r.ms !== null && /^(\d+ events|snapshot)$/.test(r.note))).toBe(true);
  });

  it("catches up from where the last visit opened the chat, and on a first visit from the cursor of its own open", async () => {
    const { phone, use } = await rig();
    use("local");
    const opened: unknown[] = [];
    const asked: unknown[] = [];
    // what the Mac said at each open, and what each catch-up was sent from; the Mac's reply to a catch-up is its own business
    const open = async (ms: number) => {
      const session = await phone.connect(ms);
      const real = session.request.bind(session);
      session.request = async (message, ms) => {
        if (message.t === "catchup") asked.push(message.cursor);
        const reply = await real(message, ms);
        if (message.t === "open") opened.push(reply.cursor);
        return reply;
      };
      return session;
    };
    await new StandInPhone({ phone, open, timing: clockBy().timing }).sweep([1, 15, 60]);
    expect(opened).toHaveLength(3);
    expect(asked).toEqual([opened[0], opened[0], opened[1]]);
  });

  it("starts a mark the last visit ran past at once, and does not make up the time", async () => {
    const { phone, use } = await rig();
    use("local");
    const clock = clockBy();
    // the first visit takes three minutes, so the mark at two minutes has already passed when it ends
    const open = async (ms: number) => {
      clock.jump(3 * 60_000);
      return phone.connect(ms);
    };
    await new StandInPhone({ phone, open, timing: clock.timing }).sweep([1, 2]);
    expect(clock.waits).toEqual([60_000, 0]);
  });
});

describe("the rows as a table", () => {
  it("is one line for each time the window was hidden, with a number, its note, or none, and not run for what was left out", () => {
    const rows: Row[] = [
      { hidden: 1, move: "connect", ms: 41.24, note: "" },
      { hidden: 1, move: "list", ms: 8.04, note: "" },
      { hidden: 1, move: "open", ms: 12.4, note: "" },
      { hidden: 1, move: "catchup", ms: 5, note: "3 events" },
      { hidden: 1, move: "allow", ms: null, note: "no open ask to allow" },
      { hidden: 15, move: "connect", ms: null, note: "" },
      { hidden: 15, move: "list", ms: 1234.5, note: "" },
    ];
    expect(renderRows(rows)).toBe(
      [
        "| Window hidden | Connect | List | Open | Catch-up | Allow |",
        "| --- | --- | --- | --- | --- | --- |",
        "| 1 minute | 41 ms | 8.0 ms | 12 ms | 5.0 ms (3 events) | none (no open ask to allow) |",
        "| 15 minutes | none | 1235 ms | not run | not run | not run |",
      ].join("\n"),
    );
  });
});

/** A socket the test drives by hand, as the runtime's WebSocket would be. */
class FakeWire implements Wire {
  binaryType = "blob";
  readyState = 0;
  readonly sent: (string | Uint8Array)[] = [];
  closed: [number | undefined, string | undefined] | null = null;
  onopen: Wire["onopen"] = null;
  onmessage: Wire["onmessage"] = null;
  onclose: Wire["onclose"] = null;
  onerror: Wire["onerror"] = null;
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = [code, reason];
  }
}

describe("the socket for a real door", () => {
  it("holds what the phone says before the socket is open, and sends it in order when it opens", () => {
    const wire = new FakeWire();
    const socket = webSocketTo("ws://192.168.1.20:47101/x", () => wire);
    const bytes = Uint8Array.of(1, 2);
    socket.send("hello");
    socket.send(bytes);
    expect(wire.sent).toEqual([]);
    wire.readyState = 1;
    wire.onopen?.();
    expect(wire.sent).toEqual(["hello", bytes]);
    // once open, a send goes at once
    socket.send("ping");
    expect(wire.sent).toEqual(["hello", bytes, "ping"]);
  });

  it("reads binary frames as an ArrayBuffer, hands on what arrives and how it closed, and closes when asked", () => {
    const wire = new FakeWire();
    const socket = webSocketTo("ws://192.168.1.20:47101/x", () => wire);
    expect(wire.binaryType).toBe("arraybuffer");
    const heard: unknown[] = [];
    const ended: unknown[] = [];
    socket.onmessage = (e) => void heard.push(e.data);
    socket.onclose = (e) => void ended.push(e);
    const frame = new Uint8Array([9]).buffer;
    wire.onmessage?.({ data: '{"t":"ready","v":1}' });
    wire.onmessage?.({ data: frame });
    // an error alone ends nothing: the close that follows it does
    wire.onerror?.();
    expect(ended).toEqual([]);
    wire.onclose?.({ code: 1006, reason: "" });
    expect(heard).toEqual(['{"t":"ready","v":1}', frame]);
    expect(ended).toEqual([{ code: 1006, reason: "" }]);
    socket.close(1000, "closed");
    expect(wire.closed).toEqual([1000, "closed"]);
  });

  it("dials the address it is given with the runtime's WebSocket", () => {
    const made: string[] = [];
    class Real extends FakeWire {
      constructor(url: string) {
        super();
        made.push(url);
      }
    }
    vi.stubGlobal("WebSocket", Real);
    try {
      webSocketTo("ws://192.168.1.20:47101/relay/v1/hosts/h/phone");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(made).toEqual(["ws://192.168.1.20:47101/relay/v1/hosts/h/phone"]);
  });
});

/** A second desktop paired to the same Mac under the same name, as the person's own would be: nothing the person can see tells it from
 *  the stand-in but when it was paired, and a desktop paired in the same minute, or after the run began, has a time like the stand-in's. */
async function pairAnotherDesktop(h: Harness, door: FakeLocalDoor): Promise<TestPhone> {
  // its own passkey: the Mac refuses a credential another paired device already holds
  const { phone } = roadPhone({ relay: h.relay.connectPhone, local: door.connectPhone, authenticator: new TestAuthenticator(2) });
  expect(await h.remote.startPairing()).toBe(true);
  const view = h.remote.snapshot().pairing;
  if (view.phase !== "showing") throw new Error(view.phase);
  expect(await phone.pair(view.link, (code) => h.remote.typeCode(code), { rp: RP })).toBe("paired");
  await waitFor(
    () =>
      h.remote.snapshot().pairing.phase === "paired" &&
      h.relay.devices.has(phone.deviceId!) &&
      door.calls.some((c) => c.startsWith("devices ") && c.includes(phone.deviceId!)),
  );
  return phone;
}

describe("the stand-in phone taking its own pairing off the Mac", () => {
  it("takes its pairing off by its device id, and leaves a desktop of the same name that the person paired", async () => {
    const { h, door, phone, use } = await rig();
    use("local");
    const real = await pairAnotherDesktop(h, door);
    // both are listed under the one name the Mac knows a desktop by, so a name cannot say which is which
    const named = h.remote.snapshot().phones.filter((p) => p.name === DESKTOP_NAME).map((p) => p.id);
    expect([...named].sort()).toEqual([phone.deviceId, real.deviceId].sort());
    const result = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing }).unpair();
    // The local door refuses the reconnect with a generic close, so the runner still asks the person to check.
    expect(result.unpaired).toBe(false);
    expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([real.deviceId]);
    // the other desktop still comes in, and the stand-in no longer does
    (await real.connect()).close();
    await expect(phone.connect(200)).rejects.toThrow();
  });

  it("asks for its own device and sends no passkey and nothing else", async () => {
    const { phone, use } = await rig();
    use("local");
    const sent: Record<string, unknown>[] = [];
    const open = async (ms: number) => {
      const session = await phone.connect(ms);
      session.request = async (message) => {
        sent.push(message);
        return { t: "done" };
      };
      return session;
    };
    await new StandInPhone({ phone, open, timing: clockBy().timing }).unpair();
    expect(sent).toEqual([{ t: "revoke", device: phone.deviceId }]);
  });

  it("has nothing to name when it never learned its id, and does not dial the Mac", async () => {
    const phone = new TestPhone({ name: DESKTOP_NAME, connect: () => { throw new Error("dialled"); } });
    let opened = 0;
    const open = async (ms: number) => {
      opened++;
      return phone.connect(ms);
    };
    const result = await new StandInPhone({ phone, open, timing: clockBy().timing }).unpair();
    expect(opened).toBe(0);
    expect(result.unpaired).toBe(false);
    expect(result.note).toContain("did not learn its device id");
  });

  it("says it could not reach a Mac that does not answer, in the wait it is given, and leaves the pairing", async () => {
    const { h, phone, use } = await rig(silentAfter(0));
    use("local");
    const began = Date.now();
    const result = await new StandInPhone({ phone, open: (ms) => phone.connect(ms), timing: clockBy().timing }).unpair(40);
    expect(result).toEqual({ unpaired: false, note: "could not reach the Mac: no answer in 40 ms" });
    expect(Date.now() - began).toBeLessThan(2_000);
    expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([phone.deviceId]);
  });

  /** `open` for a test of what the phone makes of a session that closed under its `revoke`: the first session closes under it, and
   *  `then` is what the next dial does (the real phone's session, a throw, or a refusal by the door). */
  function closedUnderRevoke(phone: TestPhone, then: (ms: number) => Promise<PhoneSession>) {
    let dials = 0;
    const open = async (ms: number): Promise<PhoneSession> => {
      if (++dials > 1) return then(ms);
      const session = await phone.connect(ms);
      session.request = async () => {
        throw new Error("closed");
      };
      return session;
    };
    return { open, dials: () => dials };
  }

  it("does not say it unpaired when the session closed and the Mac still lets the device in", async () => {
    const { h, phone, use } = await rig();
    use("local");
    const rig2 = closedUnderRevoke(phone, (ms) => phone.connect(ms));
    const result = await new StandInPhone({ phone, open: rig2.open, timing: clockBy().timing }).unpair();
    expect(result).toEqual({ unpaired: false, note: "the Mac closed the session and still lets this device in" });
    expect(rig2.dials()).toBe(2);
    expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([phone.deviceId]);
  });

  it("does not say it unpaired when the session closed and the Mac cannot be reached again to see", async () => {
    const { phone, use } = await rig();
    use("local");
    const rig2 = closedUnderRevoke(phone, async () => {
      throw new Error("no message");
    });
    const result = await new StandInPhone({ phone, open: rig2.open, timing: clockBy().timing, answerMs: 40 }).unpair();
    expect(result).toEqual({ unpaired: false, note: "the Mac closed the session, and could not be reached again to see whether this device is let in: no answer in 40 ms" });
  });

  it.each([
    [4403, "revoked", true],
    [4401, "unauthenticated", false],
    [1006, "", false],
  ] as const)("reports unpaired only for an explicit revocation (close %i)", async (code, reason, unpaired) => {
    const { phone, use } = await rig((inner) => ({
      onmessage: null,
      onclose: null,
      send() { queueMicrotask(() => this.onclose?.({ code, reason })); },
      close() { inner.close(); },
    }));
    const rig2 = closedUnderRevoke(phone, (ms) => {
      use("local");
      return phone.connect(ms);
    });
    const result = await new StandInPhone({ phone, open: rig2.open, timing: clockBy().timing }).unpair();
    expect(result.unpaired).toBe(unpaired);
  });

  it("says a request that got no answer got none, and does not dial again to see", async () => {
    const { phone, use } = await rig();
    use("local");
    let dials = 0;
    const open = async (ms: number) => {
      dials++;
      const session = await phone.connect(ms);
      session.request = async () => {
        throw new Error("no message");
      };
      return session;
    };
    const result = await new StandInPhone({ phone, open, timing: clockBy().timing, answerMs: 40 }).unpair();
    expect(result).toEqual({ unpaired: false, note: "no answer in 40 ms" });
    expect(dials).toBe(1);
  });

  it("says what the Mac refused with, and closes the session it used", async () => {
    const { h, phone, use } = await rig();
    use("local");
    let shut = 0;
    const open = async (ms: number) => {
      const session = await phone.connect(ms);
      session.request = async () => ({ t: "refused", reason: "level" });
      const close = session.close.bind(session);
      session.close = () => {
        shut++;
        close();
      };
      return session;
    };
    const result = await new StandInPhone({ phone, open, timing: clockBy().timing }).unpair();
    expect(result).toEqual({ unpaired: false, note: "refused: level" });
    expect(shut).toBe(1);
    expect(h.remote.snapshot().phones.map((p) => p.id)).toEqual([phone.deviceId]);
  });
});

describe("the reminder to unpair what a run could not unpair itself", () => {
  it("names the entry by what it was not, in a list written down before the run, and not by a time", () => {
    const text = unpairReminder();
    // the Mac lists a paired desktop by this name alone, and a desktop the person really pairs has it too
    expect(text).toContain(`"${DESKTOP_NAME}"`);
    expect(text).toContain("that was not in the list you wrote down before the run");
    expect(text).toContain("pair no other desktop until you have");
    expect(text).toContain("was in it is another desktop's: leave it");
    // the page the person must open, since the Mac keeps the pairing however the run ends
    expect(text).toContain("Settings, Sharing and access");
    // a time at or after the run's start fits a desktop paired meanwhile as well, so the reminder must not rest on one
    expect(text).not.toMatch(/\d{1,2}:\d{2}|paired at|or later/);
  });

  it("asks for the list to be written down before the run, and for no other desktop to be paired meanwhile", () => {
    const text = unpairBefore();
    expect(text).toContain(`"${DESKTOP_NAME}"`);
    expect(text).toContain("write down the entries");
    expect(text).toContain("Before you press Pair");
    expect(text).toContain("pair no other desktop until this run is over");
  });

  it("is what the live runner prints, with the digits and when it could not unpair, and its own unpairing is tried however the run ends", () => {
    const live = readFileSync(fileURLToPath(new URL("./standinPhone.live.test.ts", import.meta.url)), "utf8");
    expect(live).toContain("unpairReminder()");
    expect(live).toContain("unpairBefore()");
    expect(live).not.toContain("Unpair the desktop this run leaves");
    // said with the digits, before anything can fail, and again with a failure to unpair
    expect(live.match(/\$\{unpair\}/g)).toHaveLength(2);
    // the unpairing is in the `finally`, so it runs after a finished run and after one that stopped, and by the relay, which does not
    // depend on the local address having been heard
    const after = live.slice(live.indexOf("} finally {"));
    expect(after).toContain(".unpair(");
    expect(after).toContain('use("relay")');
    // and the run is not called finished before it
    expect(live.indexOf("finished = true")).toBeLessThan(live.indexOf("} finally {"));
  });
});
