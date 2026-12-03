// The owner's link code on Settings › People, without the screen (ownerCode.ts): one request at a time, how long a code stays on the
// screen, and what is left when it ends. Every test here fails without the rule it names: the code is held in `showing` and nowhere
// else, it ends when the API says it does and never after the 15 minutes the API gives a code, a window the system slowed or put to
// sleep ends it on its next look, a new ask drops the old code first, and putting it away or leaving the page drops it and ignores
// an answer still on its way. The flow runs on a fake clock and a maker the test answers by hand, as the screen's tests do.
//
// The codes are made up, in the API's alphabet (Crockford base 32), and name nobody's account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { OWNER_CODE_LIFE_MS } from "../runtime/ownerCode";
import type { SignInState } from "../runtime/http/session";
import { codeEndsAt, endsWords, failureWords, leftWords, linkOf, OwnerCodeFlow, signedInByEmail, watchCode, type CodeMaker, type OwnerCodeState } from "./ownerCode";

const NOW = Date.UTC(2026, 11, 3, 3, 0, 0);
const MIN = 60_000;
const LIFE = OWNER_CODE_LIFE_MS;
const CODE = "K7M2-9QXA";
const NEXT = "7F3D-PW2R";
/** What the runtime answers for a code that ends at `endsMs`: its end in seconds, as `shops.ownerCode` gives it. */
const gives = (code: string, endsMs: number) => ({ code, expiresAt: endsMs / 1000 });

/** A maker whose answers the test gives by hand, in the order it was asked. */
function hand() {
  const asked: { give(v: { code: string; expiresAt: number }): void; refuse(e: unknown): void }[] = [];
  const maker: CodeMaker = { ask: () => new Promise((resolve, reject) => asked.push({ give: resolve, refuse: reject })) };
  return { maker, asked };
}

function start(now?: () => number, steady?: () => number) {
  const { maker, asked } = hand();
  const flow = new OwnerCodeFlow(maker, now, steady);
  const seen: OwnerCodeState["kind"][] = [];
  flow.subscribe(() => seen.push(flow.get().kind));
  return { flow, asked, seen };
}

type Started = ReturnType<typeof start>;
/** Asks, and has the maker give the code at once. */
async function showing({ flow, asked }: Started, code = CODE, endsMs = Date.now() + LIFE) {
  const p = flow.ask();
  asked[asked.length - 1]!.give(gives(code, endsMs));
  await p;
}

/** The state as a string, for what must not hold the code anywhere. */
const held = (flow: OwnerCodeFlow) => JSON.stringify(flow.get());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("asking for the code", () => {
  it("starts with nothing asked and nothing held", () => {
    const { flow, asked, seen } = start();
    expect(flow.get()).toEqual({ kind: "idle" });
    expect(asked).toHaveLength(0);
    expect(seen).toEqual([]);
  });

  it("asks once: a press while it is asking does nothing", async () => {
    const s = start();
    const first = s.flow.ask();
    void s.flow.ask();
    void s.flow.ask();
    expect(s.asked).toHaveLength(1);
    expect(s.flow.get()).toEqual({ kind: "asking" });
    s.asked[0]!.give(gives(CODE, NOW + LIFE));
    await first;
    expect(s.flow.get()).toEqual({ kind: "showing", code: CODE, endsAt: NOW + LIFE });
    expect(s.seen).toEqual(["asking", "showing"]);
  });

  it("tells whoever is looking at each change, and no one after they stop looking", async () => {
    const s = start();
    const heard = vi.fn();
    const stop = s.flow.subscribe(heard);
    await showing(s);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    s.flow.done();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("lets the person ask again after a refusal, and the refusal holds no code", async () => {
    const s = start();
    const first = s.flow.ask();
    s.asked[0]!.refuse({ code: "unavailable", message: "Try again in a minute." });
    await first;
    expect(s.flow.get()).toEqual({ kind: "failed", code: "unavailable", message: "Try again in a minute." });
    await showing(s);
    expect(s.flow.get()).toMatchObject({ kind: "showing", code: CODE });
  });

  it("keeps nothing of an error that is not the runtime's refusal, whose text could say anything", async () => {
    const s = start();
    const p = s.flow.ask();
    s.asked[0]!.refuse(new Error(`boom ${CODE}`));
    await p;
    expect(s.flow.get()).toEqual({ kind: "failed", code: "internal", message: "" });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
  });
});

describe("how long the code stays on the screen", () => {
  it("shows it until the API's end and not a moment longer, and then holds none of it", async () => {
    const s = start();
    await showing(s);
    await vi.advanceTimersByTimeAsync(LIFE - 1);
    expect(s.flow.get()).toEqual({ kind: "showing", code: CODE, endsAt: NOW + LIFE });
    await vi.advanceTimersByTimeAsync(1);
    expect(s.flow.get()).toEqual({ kind: "ended" });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends a code the API ends sooner, when the API says", async () => {
    const s = start();
    await showing(s, CODE, NOW + 5 * MIN);
    await vi.advanceTimersByTimeAsync(5 * MIN - 1);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.flow.get()).toEqual({ kind: "ended" });
  });

  it("never shows it longer than the 15 minutes the API gives a code, whatever end the API's time makes on this computer's clock", async () => {
    // this computer's clock runs 10 minutes behind the API's, so the API's end is 25 minutes away by it
    const s = start();
    await showing(s, CODE, NOW + 25 * MIN);
    expect(s.flow.get()).toMatchObject({ kind: "showing", endsAt: NOW + LIFE });
    await vi.advanceTimersByTimeAsync(LIFE - 1);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.flow.get()).toEqual({ kind: "ended" });
    expect(codeEndsAt(NOW, (NOW + 3_600_000) / 1000)).toBe(NOW + LIFE);
    expect(codeEndsAt(NOW, (NOW + 5 * MIN) / 1000)).toBe(NOW + 5 * MIN);
  });

  it("never shows a code whose end has already passed, not even for a moment", async () => {
    // this computer's clock runs ahead of the API's: its end is behind it
    for (const endsMs of [NOW - 1000, NOW]) {
      const s = start();
      await showing(s, CODE, endsMs);
      expect(s.seen, String(endsMs)).toEqual(["asking", "ended"]);
      expect(s.flow.get()).toEqual({ kind: "ended" });
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("ends a code on the next look when the system ran its timer late or not at all", async () => {
    const s = start();
    await showing(s);
    // the window was asleep: the clock moved on and the timer, which has not run, is still waiting
    vi.setSystemTime(NOW + LIFE + 30_000);
    expect(s.flow.get().kind).toBe("showing");
    s.flow.check();
    expect(s.flow.get()).toEqual({ kind: "ended" });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("looks again when the clock has time left, and ends the code when that time has gone", async () => {
    const s = start();
    await showing(s);
    vi.setSystemTime(NOW + LIFE - 500);
    s.flow.check();
    expect(s.flow.get().kind).toBe("showing");
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.flow.get()).toEqual({ kind: "ended" });
  });

  it("waits out what is left when its timer fires a moment before the clock agrees", async () => {
    // the flow's clock lags the timers' by 300 ms, as a clock that was set back does
    let lag = 0;
    const s = start(() => Date.now() - lag);
    await showing(s, CODE, NOW + LIFE);
    lag = 300;
    await vi.advanceTimersByTimeAsync(LIFE);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(299);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.flow.get()).toEqual({ kind: "ended" });
  });

  describe("when the computer's clock is set back while the code shows", () => {
    // The wall clock is set back an hour ten minutes in, so by it the code has most of an hour left. The flow's other clock, which
    // only goes forward, is driven by hand here, as the timers are: it is what ends the code on time.
    function setBack() {
      let steady = 0;
      const pass = async (ms: number) => {
        steady += ms;
        await vi.advanceTimersByTimeAsync(ms);
      };
      return { pass, s: start(undefined, () => steady) };
    }

    it("ends the code when its 15 minutes have passed on the clock that only goes forward, and not when the wall clock says", async () => {
      const { pass, s } = setBack();
      await showing(s);
      await pass(10 * MIN);
      vi.setSystemTime(Date.now() - 60 * MIN);
      expect(s.flow.get().kind).toBe("showing");
      await pass(5 * MIN - 1);
      expect(s.flow.get().kind).toBe("showing");
      await pass(1);
      expect(s.flow.get()).toEqual({ kind: "ended" });
      expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ends a code the API ends sooner by the time it had when it arrived, and not by the 15 minutes", async () => {
      const { pass, s } = setBack();
      await showing(s, CODE, NOW + 5 * MIN);
      await pass(MIN);
      vi.setSystemTime(Date.now() - 60 * MIN);
      await pass(4 * MIN - 1);
      expect(s.flow.get().kind).toBe("showing");
      await pass(1);
      expect(s.flow.get()).toEqual({ kind: "ended" });
    });

    it("ends the code on a look too, with no timer: the look is what a window that was slowed has", async () => {
      const { pass, s } = setBack();
      await showing(s);
      await pass(LIFE - 1);
      vi.setSystemTime(Date.now() - 60 * MIN);
      s.flow.check();
      expect(s.flow.get().kind).toBe("showing");
      await pass(1);
      s.flow.check();
      expect(s.flow.get()).toEqual({ kind: "ended" });
    });

    it("moves the end the screen counts down to onto the time the code has left, once a look finds the clock was set back", async () => {
      const { pass, s } = setBack();
      await showing(s);
      await pass(10 * MIN);
      vi.setSystemTime(Date.now() - 60 * MIN);
      // before a look, the screen's end is still the old one: an hour and five minutes away by the clock as it is now
      expect(s.flow.get()).toEqual({ kind: "showing", code: CODE, endsAt: NOW + LIFE });
      s.flow.check();
      expect(s.flow.get()).toEqual({ kind: "showing", code: CODE, endsAt: Date.now() + 5 * MIN });
      // it is moved once: the next look finds the two clocks agreeing again, and changes nothing
      const moved = s.flow.get();
      await pass(MIN);
      s.flow.check();
      expect(s.flow.get()).toBe(moved);
      expect(s.seen).toEqual(["asking", "showing", "showing"]);
    });

    it("leaves the end where it is for the few ms by which the two clocks drift apart, and moves it for a second and more", async () => {
      const { pass, s } = setBack();
      await showing(s);
      await pass(MIN);
      const first = s.flow.get();
      vi.setSystemTime(Date.now() - 500);
      s.flow.check();
      expect(s.flow.get()).toBe(first);
      vi.setSystemTime(Date.now() - 500);
      s.flow.check();
      // exactly a second behind is still drift
      expect(s.flow.get()).toBe(first);
      vi.setSystemTime(Date.now() - 1);
      s.flow.check();
      expect(s.flow.get()).not.toBe(first);
    });

    it("counts that time on performance.now when no clock is given, which setting the wall clock back does not move", async () => {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
      vi.setSystemTime(NOW);
      const { maker, asked } = hand();
      const flow = new OwnerCodeFlow(maker);
      const p = flow.ask();
      asked[0]!.give(gives(CODE, NOW + LIFE));
      await p;
      await vi.advanceTimersByTimeAsync(10 * MIN);
      vi.setSystemTime(Date.now() - 60 * MIN);
      await vi.advanceTimersByTimeAsync(5 * MIN - 1);
      expect(flow.get().kind).toBe("showing");
      await vi.advanceTimersByTimeAsync(1);
      expect(flow.get()).toEqual({ kind: "ended" });
    });
  });

  it("does nothing on a look while no code is shown", async () => {
    const s = start();
    s.flow.check();
    expect(s.seen).toEqual([]);
    const p = s.flow.ask();
    s.flow.check();
    s.asked[0]!.refuse({ code: "offline", message: "x" });
    await p;
    s.flow.check();
    expect(s.seen).toEqual(["asking", "failed"]);
  });
});

describe("a new code, putting it away, and leaving the page", () => {
  it("drops the code on the screen as soon as a new one is asked for, and shows only the newest answer", async () => {
    const s = start();
    await showing(s);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    const again = s.flow.ask();
    // the old code is gone before the new one is in: a new code replaces the last on the API
    expect(s.flow.get()).toEqual({ kind: "asking" });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
    s.asked[1]!.give(gives(NEXT, Date.now() + LIFE));
    await again;
    expect(s.flow.get()).toEqual({ kind: "showing", code: NEXT, endsAt: NOW + 10 * MIN + LIFE });
    // the first code's own end passes: the new one stays
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(s.flow.get()).toMatchObject({ kind: "showing", code: NEXT });
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(s.flow.get()).toEqual({ kind: "ended" });
  });

  it("holds nothing of the old code when the new ask is refused", async () => {
    const s = start();
    await showing(s);
    const again = s.flow.ask();
    s.asked[1]!.refuse({ code: "offline", message: "No connection." });
    await again;
    expect(s.flow.get()).toEqual({ kind: "failed", code: "offline", message: "No connection." });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("puts the code away on Done, with its timer", async () => {
    const s = start();
    await showing(s);
    s.flow.done();
    expect(s.flow.get()).toEqual({ kind: "idle" });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(LIFE);
    expect(s.flow.get()).toEqual({ kind: "idle" });
  });

  it("never shows an answer that comes after the code was put away", async () => {
    const s = start();
    const p = s.flow.ask();
    s.flow.done();
    s.asked[0]!.give(gives(CODE, NOW + LIFE));
    await p;
    expect(s.flow.get()).toEqual({ kind: "idle" });
    expect(s.seen).toEqual(["asking", "idle"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never shows a refusal that comes after the code was put away", async () => {
    const s = start();
    const p = s.flow.ask();
    s.flow.done();
    s.asked[0]!.refuse({ code: "offline", message: "No connection." });
    await p;
    expect(s.flow.get()).toEqual({ kind: "idle" });
  });

  it("takes the code and its timer with it when the page is left, and tells no one", async () => {
    const s = start();
    await showing(s);
    const heard = s.seen.length;
    s.flow.dispose();
    expect(s.flow.get()).toEqual({ kind: "idle" });
    expect(s.seen).toHaveLength(heard);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never shows an answer that comes after the page was left", async () => {
    const s = start();
    const p = s.flow.ask();
    s.flow.dispose();
    s.asked[0]!.give(gives(CODE, NOW + LIFE));
    await p;
    expect(s.flow.get()).toEqual({ kind: "idle" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("can be used again after the page was left, as it is when React mounts the page a second time", async () => {
    const s = start();
    s.flow.dispose();
    await showing(s);
    expect(s.flow.get()).toMatchObject({ kind: "showing", code: CODE });
  });
});

/** A window or a document that keeps its listeners where a test can reach them. */
function listening() {
  const heard = new Map<string, Set<() => void>>();
  return {
    addEventListener: (type: string, fn: () => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void) => void heard.get(type)?.delete(fn),
    fire: (type: string) => [...(heard.get(type) ?? [])].forEach((fn) => fn()),
    count: () => [...heard.values()].reduce((n, set) => n + set.size, 0),
  };
}

describe("the screen's look at a code that is showing", () => {
  it("looks once a second: the flow is asked to end a code whose time has come, and then the screen draws", async () => {
    const calls: string[] = [];
    const stop = watchCode({ check: () => void calls.push("check") }, () => void calls.push("draw"), listening(), listening());
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(["check", "draw"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual(["check", "draw", "check", "draw", "check", "draw"]);
    stop();
  });

  it("ends a code whose time came while the window slept and no timer ran, on its next look", async () => {
    const s = start();
    await showing(s);
    const drawn = vi.fn();
    const stop = watchCode(s.flow, drawn, listening(), listening());
    // the clock jumps past the end, and the flow's own timer does not run with it
    vi.setSystemTime(NOW + LIFE + 30_000);
    expect(s.flow.get().kind).toBe("showing");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.flow.get()).toEqual({ kind: "ended" });
    expect(held(s.flow)).not.toMatch(/K7M|9QXA/);
    expect(drawn).toHaveBeenCalled();
    stop();
  });

  it("looks again when the window comes back to the front: on its focus, and when the page becomes visible", () => {
    const calls: string[] = [];
    const win = listening();
    const doc = listening();
    const stop = watchCode({ check: () => void calls.push("check") }, () => void calls.push("draw"), win, doc);
    win.fire("focus");
    expect(calls).toEqual(["check", "draw"]);
    doc.fire("visibilitychange");
    expect(calls).toEqual(["check", "draw", "check", "draw"]);
    // an event it did not ask for is none of its business
    win.fire("blur");
    doc.fire("click");
    expect(calls).toHaveLength(4);
    stop();
  });

  it("leaves no timer and no listener behind when it stops, and a later look does nothing", async () => {
    const calls: string[] = [];
    const win = listening();
    const doc = listening();
    const stop = watchCode({ check: () => void calls.push("check") }, () => void calls.push("draw"), win, doc);
    expect(vi.getTimerCount()).toBe(1);
    expect(win.count() + doc.count()).toBe(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(win.count() + doc.count()).toBe(0);
    win.fire("focus");
    doc.fire("visibilitychange");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual([]);
  });
});

describe("what the flow says outside the page", () => {
  it("writes nothing to the console through asking, showing, ending, a new code, Done, a refusal and leaving, not even the error it was given", async () => {
    const logs = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const s = start();
    await showing(s);
    await vi.advanceTimersByTimeAsync(LIFE);
    await showing(s, NEXT);
    s.flow.done();
    await showing(s);
    const refused = s.flow.ask();
    s.asked[s.asked.length - 1]!.refuse(new Error(`boom ${CODE}`));
    await refused;
    await showing(s, NEXT);
    s.flow.dispose();
    expect(JSON.stringify(logs.flatMap((l) => l.mock.calls))).not.toMatch(/K7M|9QXA|7F3D|PW2R/);
  });
});

describe("how the person signed in", () => {
  it("is by email only when the sign-in's tenant is an email's", () => {
    const signedIn = (tenant: string): SignInState => ({ kind: "signed_in", tenant, signedInAt: NOW });
    expect(signedInByEmail(signedIn("email:3f2a9c"))).toBe(true);
    expect(signedInByEmail(signedIn("apple:owner-1"))).toBe(false);
    expect(signedInByEmail(signedIn("pilot:shop-a"))).toBe(false);
    for (const s of [null, { kind: "loading" }, { kind: "no_keychain" }, { kind: "signing_in" }, { kind: "signed_out" }] as const) expect(signedInByEmail(s)).toBe(false);
    // a signed-out state is never read as an email's, whatever else it holds
    expect(signedInByEmail({ kind: "signed_out", failure: "keychain" })).toBe(false);
  });

  it("names who the person is signed in as, and no one when they are not, so the section starts afresh when that changes", () => {
    const signedIn = (tenant: string): SignInState => ({ kind: "signed_in", tenant, signedInAt: NOW });
    expect(linkOf(signedIn("apple:owner-1"), false)).toEqual({ email: false, practice: false, account: "apple:owner-1" });
    expect(linkOf(signedIn("email:3f2a9c"), true)).toEqual({ email: true, practice: true, account: "email:3f2a9c" });
    // another account is another key, and so is no account: a session that ended, a sign-in still going, a computer with no keychain
    expect(linkOf(signedIn("apple:owner-2"), false).account).not.toBe(linkOf(signedIn("apple:owner-1"), false).account);
    for (const s of [null, { kind: "loading" }, { kind: "no_keychain" }, { kind: "signing_in" }, { kind: "signed_out" }, { kind: "signed_out", ended: "expired" }] as const) {
      expect(linkOf(s, false).account).toBe("");
    }
  });
});

describe("the words", () => {
  it("says how long is left, rounding up so a code never reads as nearly over while it has a whole minute, and has one line for its last", () => {
    expect(leftWords(15 * MIN)).toBe("15 minutes left");
    expect(leftWords(14 * MIN + 1)).toBe("15 minutes left");
    expect(leftWords(14 * MIN)).toBe("14 minutes left");
    expect(leftWords(2 * MIN)).toBe("2 minutes left");
    expect(leftWords(MIN + 1)).toBe("2 minutes left");
    // the last minute has one line, so no line ever says "1 minute" and no dictionary needs a singular
    expect(leftWords(MIN)).toBe("Less than a minute left");
    expect(leftWords(MIN - 1)).toBe("Less than a minute left");
    expect(leftWords(1)).toBe("Less than a minute left");
  });

  it("says when it ends as a time of the day, and the day too when that is not today", () => {
    expect(endsWords(NOW + LIFE, NOW)).toMatch(/^It works once, and it ends at \d{2}:\d{2}\.$/);
    expect(endsWords(NOW + 2 * 86_400_000, NOW)).toMatch(/^It works once, and it ends at .+ \d{2}:\d{2}\.$/);
  });

  it("words each refusal by its code, and a code it has no words for in the runtime's own", () => {
    expect(failureWords("signed_out", "")).toBe(t("rt.signedOut"));
    expect(failureWords("offline", "")).toBe(t("rt.offline"));
    expect(failureWords("unavailable", "")).toBe(t("linkcode.fail.unavailable"));
    expect(failureWords("something_new", "The runtime's own words.")).toBe("The runtime's own words.");
    expect(failureWords("something_new", "")).toBe(t("linkcode.failed"));
  });

  it("has every line in every language, with no placeholder left unfilled", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const text of [leftWords(MIN - 1), leftWords(MIN), leftWords(7 * MIN), endsWords(NOW + LIFE, NOW), failureWords("unavailable", ""), failureWords("x", "")]) {
        expect(text.trim(), l).not.toBe("");
        expect(text, l).not.toMatch(/[{}]/);
      }
    }
  });
});
