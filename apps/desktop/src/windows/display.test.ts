// The display state machine of a lane in the second window (item 163g): `main -> opening -> secondary -> returning -> main`, with the
// shell, the owner's binding and the lane's access stood in, so every order that matters is read from the calls they were given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Registration } from "./bridge";
import { createDisplay, FAST_MS, NOTE_MS, READY_MS, RETURN_WAIT_MS, SWITCH_HOLD_MS, WATCH_MS, type DisplayBinding } from "./display";
import type { DisplayShell, DisplayView } from "./displayShell";
import { createDisplayState } from "./displayState";

const target = { kind: "lane", laneId: "lane-1" } as const;
const made: Registration = { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
const ready = (over: Partial<DisplayView> = {}): DisplayView => ({ target, lifecycle: "ready", displayGeneration: 2, viewed: true, focused: false, ...over });

function rig(over: { open?: () => Promise<Registration>; close?: () => Promise<void>; read?: () => Promise<DisplayView | null>; bind?: () => Promise<DisplayBinding>; quiesce?: () => Promise<void>; lingering?: () => Promise<void> | null; lanes?: string[]; carried?: Registration | null; memo?: string | null; shopKnown?: boolean; enabled?: boolean | (() => boolean); claim?: () => Promise<void> } = {}) {
  const log: string[] = [];
  const store = createDisplayState();
  // what the pane in main shows, at each step: so "the old display loses its buttons before the new one has them" is read off the log
  const seen = (what: string) => log.push(`${what} [${store.get().phase}${store.get().away ? " away" : ""}]`);
  let shown: DisplayView | null = null;
  let focusAnswer = true;
  let mainFails = false;
  let scope = "mock|shop-a";
  let shopKnown = over.shopKnown ?? true;
  let carried = over.carried ?? null;
  // the scope kept across a load of main's page (item 221), in memory here
  const memo = { value: over.memo ?? null, get: () => memo.value, set: (s: string | null) => void (memo.value = s) };
  const lanes = new Set(over.lanes ?? ["lane-1"]);
  const hints = new Set<() => void>();
  let hooks: { requestReturn(): void } | null = null;
  const shell: DisplayShell = {
    open: async () => {
      seen("open");
      const result = await (over.open ? over.open() : Promise.resolve(made));
      shown = ready({ viewed: false });
      return result;
    },
    close: async () => {
      seen("close");
      if (over.close) await over.close();
      shown = shown && { ...shown, lifecycle: "revoked" };
    },
    read: async () => (over.read ? over.read() : shown),
    // the shell's two focus commands (item 163l), noted in the log and answered as the test says
    focus: async (t) => {
      seen(`focus ${t.kind === "lane" ? t.laneId : t.kind}`);
      return focusAnswer;
    },
    focusMain: async () => {
      seen("focusMain");
      if (mainFails) throw new Error("no window");
    },
    // item 221: the lane window a page of main before this one kept, given once
    ...(over.carried !== undefined
      ? {
          takeCarried: async () => {
            seen("take");
            await over.claim?.();
            const kept = carried;
            carried = null;
            if (kept) shown = ready({ viewed: false });
            return kept;
          },
        }
      : {}),
  };
  const binding: DisplayBinding = {
    quiesce: async () => {
      seen("quiesce");
      await over.quiesce?.();
    },
    // item 163m: an operation that has not ended when the wait for it is over is given up as unknown
    abandon: async () => void seen("abandon"),
    stop: () => seen("stop"),
    ...(over.lingering ? { lingering: over.lingering } : {}),
  };
  const display = createDisplay(
    {
      shell,
      access: { scope: () => (shopKnown ? scope : "mock|null"), scopeKnown: () => shopKnown, read: ({ laneId }) => (lanes.has(laneId) ? { title: "Lane", draft: "", shop: null, items: [] } : null) },
      bind: async (registration, h) => {
        seen("bind");
        expect(registration).toBe(made);
        hooks = h;
        return over.bind ? over.bind() : binding;
      },
      listen: async (wake) => {
        hints.add(wake);
        return () => void hints.delete(wake);
      },
      memo,
      ...(over.enabled === undefined ? {} : { enabled: () => (typeof over.enabled === "function" ? over.enabled() : over.enabled!) }),
    },
    store,
  );
  return {
    display,
    store,
    log,
    memo,
    hints,
    /** The window's page was given its view. */
    view: () => (shown = ready({ viewed: true })),
    /** The person closed the window with its red button. */
    closedByPerson: () => (shown = ready({ lifecycle: "revoked" })),
    replace: () => (shown = ready({ displayGeneration: 3 })),
    setScope: (s: string) => (scope = s),
    lose: (id: string) => lanes.delete(id),
    /** The lane is back in this page's sessions (item 221). */
    regain: (id: string) => lanes.add(id),
    shopsLoaded: () => (shopKnown = true),
    askToReturn: () => hooks!.requestReturn(),
    /** The shell holds the window for the lane, or does not (a window that is gone brings nothing forward). */
    holds: (answer: boolean) => (focusAnswer = answer),
    /** The window has the keyboard, as the shell's own focus events say. */
    focused: (on: boolean) => (shown = shown && { ...shown, focused: on }),
    mainFails: () => (mainFails = true),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("opening", () => {
  it("makes the window first, then binds the lane's owner to it, and only then does main's pane give way; the window holds the lane once it has its view", async () => {
    const r = rig();
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
    const result = await r.display.open("lane-1");
    expect(result).toEqual({ ok: true });
    // the window was made while main's pane was whole, and the pane gave way only after the owner's binding had the lane
    expect(r.log.slice(0, 2)).toEqual(["open [opening]", "bind [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "opening", away: true, laneId: "lane-1", note: null });
    // not yet the window's: the shell has not said its page was given the view
    await flush(FAST_MS);
    expect(r.store.get().phase).toBe("opening");
    r.view();
    await flush(FAST_MS);
    expect(r.store.get()).toMatchObject({ phase: "secondary", away: true });
  });

  it("refuses a second lane while one is in the window or on its way, and a lane that is not a lane, with the shell never asked", async () => {
    const r = rig({ lanes: ["lane-1", "lane-2"] });
    expect(await r.display.open("not-a-lane")).toEqual({ ok: false, reason: "not_a_lane" });
    expect(r.log).toEqual([]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: null });
    const first = r.display.open("lane-1");
    expect(await r.display.open("lane-2")).toEqual({ ok: false, reason: "busy" });
    await first;
    expect(await r.display.open("lane-2")).toEqual({ ok: false, reason: "busy" });
    expect(r.log.filter((l) => l.startsWith("open"))).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith("focus"))).toEqual([]);
  });

  // item 163l: "Asking for the target already there focuses it" (docs/second-window.md)
  it("brings the window forward when the lane asked for is the one already there, and moves, makes and sends nothing", async () => {
    const r = rig();
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    const before = r.log.length;
    expect(await r.display.open("lane-1")).toEqual({ ok: true });
    expect(r.log.slice(before)).toEqual(["focus lane-1 [secondary away]"]);
    expect(r.store.get()).toMatchObject({ phase: "secondary", away: true, laneId: "lane-1" });
    // while it is still coming up the same ask is the same: the shell is asked to bring it forward, and no second window is made
    const coming = rig();
    const first = coming.display.open("lane-1");
    expect(await coming.display.open("lane-1")).toEqual({ ok: true });
    await first;
    expect(coming.log.filter((l) => l.startsWith("open"))).toHaveLength(1);
    expect(coming.log.filter((l) => l.startsWith("focus"))).toHaveLength(1);
  });

  it("is busy for the lane already there when the shell does not hold its window, which is taken back by the next read", async () => {
    const r = rig();
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    r.holds(false);
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "busy" });
    expect(r.store.get().phase).toBe("secondary");
  });
});

describe("a window that could not be made", () => {
  it("leaves the lane in main with nothing moved, says why, and lets the next try be made", async () => {
    let attempts = 0;
    const r = rig({
      open: async () => {
        if (++attempts === 1) throw "not_available";
        return made;
      },
    });
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "not_available" });
    // main's pane never gave way, the owner's binding was never made (so no ask lost its buttons), and nothing was closed
    expect(r.log).toEqual(["open [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, laneId: "lane-1", note: "open_failed" });
    // the note is said for a while, and then it is not
    await flush(NOTE_MS + 1);
    expect(r.store.get()).toMatchObject({ phase: "main", laneId: null, note: null });
    expect(await r.display.open("lane-1")).toEqual({ ok: true });
    expect(r.store.get()).toMatchObject({ away: true, note: null });
  });

  // CodeRabbit on #1180, its sixth round: a deliberate sign-out, or a switch of shop, while the shell makes the window
  it("closes a window made after the scope moved, before the owner binds the lane to it, and leaves the lane in main", async () => {
    let make: () => void = () => {};
    const r = rig({ open: () => new Promise<Registration>((resolve) => (make = () => resolve(made))) });
    const opening = r.display.open("lane-1");
    await flush();
    r.setScope("mock|shop-b");
    make();
    expect(await opening).toEqual({ ok: false, reason: "not_available" });
    expect(r.log).toEqual(["open [opening]", "close [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, laneId: "lane-1", note: "scope" });
    expect(r.memo.get()).toBeNull();
  });

  it("closes a window that was made when the owner could not take the lane for it, and leaves the lane in main", async () => {
    const r = rig({
      bind: async () => {
        throw new Error("lane_assignment_unavailable");
      },
    });
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "not_available" });
    expect(r.log).toEqual(["open [opening]", "bind [opening]", "close [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "open_failed", laneId: "lane-1" });
    r.display.dismissNote();
    expect(r.store.get()).toMatchObject({ laneId: null, note: null });
  });

  it("takes the lane back, closing the window, when its page is not given the view within the time the window itself waits", async () => {
    const r = rig();
    await r.display.open("lane-1");
    await flush(READY_MS - 1_000);
    expect(r.store.get().away).toBe(true);
    await flush(2_000);
    expect(r.log.slice(2)).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "not_ready", laneId: "lane-1" });
  });
});

describe("returning", () => {
  async function inWindow() {
    const r = rig();
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    r.log.length = 0;
    return r;
  }

  it("ends what main runs, then revokes and closes the window, and only then gives the buttons and the box back: the old display is revoked before the new one is granted", async () => {
    const r = await inWindow();
    await r.display.giveBack();
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, laneId: null, note: null });
  });

  it("is one return however many times it is asked, and nothing at all when the lane is in main", async () => {
    const r = await inWindow();
    await Promise.all([r.display.giveBack(), r.display.giveBack(), r.display.giveBack()]);
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith("stop"))).toHaveLength(1);
    r.log.length = 0;
    await r.display.giveBack();
    expect(r.log).toEqual([]);
    expect(rig().store.get().phase).toBe("main");
  });

  it("is what the window's own Return does, through the binding's hook, once, and main comes forward when the lane is back", async () => {
    const r = await inWindow();
    r.askToReturn();
    r.askToReturn();
    await flush();
    // main comes forward last, with the lane and its box main's again (item 163l: "restore main focus on return")
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]", "focusMain [main]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: null });
  });

  it("brings main forward for a return the person asked for and for none that nobody asked for", async () => {
    // the person's own button, menu entry or palette row
    const asked = await inWindow();
    await asked.display.giveBack(null, { focusMain: true });
    expect(asked.log.filter((l) => l.startsWith("focusMain"))).toEqual(["focusMain [main]"]);
    // a window that closed, a shop that changed, a window that did not come up, a lane that went: the keyboard stays where it is
    for (const why of ["closed", "scope", "not_ready"] as const) {
      const r = await inWindow();
      await r.display.giveBack(why);
      expect(r.log.filter((l) => l.startsWith("focusMain")), why).toEqual([]);
    }
    const gone = await inWindow();
    gone.lose("lane-1");
    await flush(WATCH_MS);
    expect(gone.store.get().phase).toBe("main");
    expect(gone.log.filter((l) => l.startsWith("focusMain"))).toEqual([]);
  });

  it("is a return all the same when main could not be brought forward", async () => {
    const r = await inWindow();
    r.mainFails();
    await r.display.giveBack(null, { focusMain: true });
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: null });
    expect(r.log.at(-1)).toBe("focusMain [main]");
  });

  it("is asked for once however many ways ask for it, and main comes forward once", async () => {
    const r = await inWindow();
    const both = Promise.all([r.display.giveBack(null, { focusMain: true }), r.display.giveBack(null, { focusMain: true })]);
    r.askToReturn();
    await both;
    expect(r.log.filter((l) => l.startsWith("focusMain"))).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
  });

  it("does not wait for an effect that does not end, past RETURN_WAIT_MS, and then goes on, giving it up as unknown before the window is given back", async () => {
    const r = rig({ quiesce: () => new Promise(() => {}) });
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    r.log.length = 0;
    const back = r.display.giveBack();
    await flush(RETURN_WAIT_MS - 1);
    expect(r.store.get().phase).toBe("returning");
    expect(r.log).toEqual(["quiesce [returning away]"]);
    await flush(2);
    await back;
    // Item 163m: the operation is given up as unknown before the window is given back, which is when the shell lets go of its one slot,
    // so a call that never answers does not refuse every later window. It is never cancelled, and an effect that did end is not given up.
    expect(r.log).toEqual(["quiesce [returning away]", "abandon [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get().phase).toBe("main");
  });

  it("lets go of the binding even when the shell cannot close the window, so nothing answers it", async () => {
    let tries = 0;
    const r = rig({
      close: async () => {
        tries += 1;
        throw "not_available";
      },
    });
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    const back = r.display.giveBack();
    await flush(2_000);
    await back;
    expect(tries).toBe(3);
    expect(r.log.at(-1)).toBe("stop [returning away]");
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
  });

  it("waits for a window that is still being made, and then gives it back", async () => {
    let finish!: (r: Registration) => void;
    const r = rig({ open: () => new Promise((resolve) => (finish = resolve)) });
    const opened = r.display.open("lane-1");
    const back = r.display.giveBack();
    await flush();
    expect(r.store.get().phase).toBe("opening");
    finish(made);
    await opened;
    await flush();
    await back;
    expect(r.log.filter((l) => /^(bind|quiesce|close|stop)/.test(l)).map((l) => l.split(" ")[0])).toEqual(["bind", "quiesce", "close", "stop"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
  });
});

describe("a window that goes", () => {
  async function inWindow() {
    const r = rig();
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    r.log.length = 0;
    return r;
  }

  it("returns the lane when the person closes it, at the shell's hint and not only at the next timer, and says so", async () => {
    const r = await inWindow();
    r.closedByPerson();
    for (const hint of [...r.hints]) hint();
    await flush();
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "closed", laneId: "lane-1" });
  });

  it("returns it at the next timer when the hint was lost", async () => {
    const r = await inWindow();
    r.closedByPerson();
    await flush(WATCH_MS + 50);
    expect(r.store.get()).toMatchObject({ phase: "main", note: "closed" });
  });

  it("returns it when the shell holds no window at all, or one that belongs to another registration", async () => {
    const none = rig({ read: async () => null });
    await none.display.open("lane-1");
    await flush(FAST_MS);
    expect(none.store.get()).toMatchObject({ phase: "main", note: "closed" });
    const other = await inWindow();
    other.replace();
    await flush(WATCH_MS + 50);
    expect(other.store.get()).toMatchObject({ phase: "main", note: "closed" });
  });

  it("returns it when the shop or the connection changed under it, never leaving it to the window to act in the new one", async () => {
    const r = await inWindow();
    r.setScope("mock|shop-b");
    await flush(WATCH_MS + 50);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "scope" });
  });

  it("returns it with nothing said when the lane itself is gone", async () => {
    const r = await inWindow();
    r.lose("lane-1");
    await flush(WATCH_MS + 50);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, laneId: null, note: null });
  });

  it("does not read the shell again once the lane is back, and reads again for no hint that arrives late", async () => {
    let reads = 0;
    const r = rig({
      read: async () => {
        reads += 1;
        return ready({ viewed: true });
      },
    });
    await r.display.open("lane-1");
    await flush(FAST_MS);
    await r.display.giveBack();
    const after = reads;
    for (const hint of [...r.hints]) hint();
    await flush(5 * WATCH_MS);
    expect(reads).toBe(after);
    expect(r.hints.size).toBe(0);
  });
});

// item 163l: main's notifications and sounds for a lane stay quiet while the person is looking at it in the window (holder.ts
// `secondaryWatching`), so the display reads the shell's own fact about the window's keyboard whenever it reads the display.
describe("whether the person is in the window", () => {
  async function shown() {
    const r = rig();
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    return r;
  }

  it("follows the shell's fact while the lane is in the window, at once on its hint and otherwise on the next read", async () => {
    const r = await shown();
    expect(r.store.get().focused).toBe(false);
    r.focused(true);
    r.hints.forEach((wake) => wake());
    await flush();
    expect(r.store.get().focused).toBe(true);
    r.focused(false);
    await flush(WATCH_MS);
    expect(r.store.get().focused).toBe(false);
  });

  it("is false for a window the shell holds no more, whatever its last fact said, and once the lane is back in main", async () => {
    const r = await shown();
    r.focused(true);
    await flush(WATCH_MS);
    expect(r.store.get().focused).toBe(true);
    r.closedByPerson();
    await flush(WATCH_MS);
    expect(r.store.get()).toMatchObject({ phase: "main", focused: false });
    const back = await shown();
    back.focused(true);
    await flush(WATCH_MS);
    await back.display.giveBack();
    expect(back.store.get()).toMatchObject({ phase: "main", focused: false });
  });
});

// Item 163m (docs/second-window.md "Runtime changes, sign-out or shop switch"): before the person's own switch of shop, the lane comes back
// under the shop it was moved under, and the switch learns whether anything the window asked for was still running.
describe("a switch of shop", () => {
  async function inWindow(over: Parameters<typeof rig>[0] = {}) {
    const r = rig(over);
    await r.display.open("lane-1");
    r.view();
    await flush(FAST_MS);
    r.log.length = 0;
    return r;
  }

  it("may go on at once with nothing in the window, and the shell is asked nothing", async () => {
    const r = rig();
    expect(await r.display.beforeScopeChange()).toBe(true);
    expect(r.log).toEqual([]);
  });

  it("brings the lane back first, saying why, and may go on once what main ran for the window has ended", async () => {
    let finish!: () => void;
    const r = await inWindow({ quiesce: () => new Promise<void>((resolve) => (finish = resolve)) });
    let answer: boolean | undefined;
    void r.display.beforeScopeChange().then((ok) => (answer = ok));
    await flush(RETURN_WAIT_MS / 2);
    // the switch waits while the window's last operation is still being carried out
    expect(answer).toBeUndefined();
    expect(r.store.get().phase).toBe("returning");
    finish();
    await flush();
    expect(answer).toBe(true);
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "scope", laneId: "lane-1" });
    // and nobody asked main to come forward: the person is where they made the switch
    expect(r.log.filter((l) => l.startsWith("focusMain"))).toEqual([]);
  });

  it("says the switch should wait when what main ran for the window has not ended, and still gives the lane back, that operation given up", async () => {
    const r = await inWindow({ quiesce: () => new Promise<void>(() => {}) });
    const asked = r.display.beforeScopeChange();
    await flush(RETURN_WAIT_MS);
    expect(await asked).toBe(false);
    expect(r.log).toEqual(["quiesce [returning away]", "abandon [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "scope" });
    // the lane is main's now, so the switch asked again may go on at once
    expect(await r.display.beforeScopeChange()).toBe(true);
  });

  // Item 163n, the lead's review of 163m: the refusal says "Try again in a moment", and held for one press only, the next press switched while
  // the given-up operation might still be running. Every press waits for it now, for at most SWITCH_HOLD_MS.
  it("keeps refusing a switch while the operation a return gave up still runs, and lets it go on once that ends", async () => {
    let ends!: () => void;
    const running = new Promise<void>((resolve) => (ends = resolve));
    const r = await inWindow({ quiesce: () => new Promise<void>(() => {}), lingering: () => running });
    const asked = r.display.beforeScopeChange();
    await flush(RETURN_WAIT_MS);
    expect(await asked).toBe(false);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
    // a press a moment later is refused too, since the operation still runs
    await flush(SWITCH_HOLD_MS / 2);
    expect(await r.display.beforeScopeChange()).toBe(false);
    ends();
    await flush();
    expect(await r.display.beforeScopeChange()).toBe(true);
    // the lane came back once, and nothing more was asked of the shell for the later presses
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
  });

  it("lets the switch go on once SWITCH_HOLD_MS has passed, even when the operation it gave up never ends", async () => {
    const r = await inWindow({ quiesce: () => new Promise<void>(() => {}), lingering: () => new Promise<void>(() => {}) });
    const asked = r.display.beforeScopeChange();
    await flush(RETURN_WAIT_MS);
    expect(await asked).toBe(false);
    await flush(SWITCH_HOLD_MS - 1_000);
    expect(await r.display.beforeScopeChange()).toBe(false);
    await flush(1_000);
    expect(await r.display.beforeScopeChange()).toBe(true);
  });

  // The lead's review of 163n: the hold was timed on `Date.now`, so the Mac's clock set back made it longer, and set forward ended it at
  // once while the operation still ran. The fake clock moves `Date.now` with `setSystemTime` and leaves `performance.now` where it was.
  it("times the hold on a clock that never goes back: the system clock set forward or back neither ends it early nor makes it longer", async () => {
    const r = await inWindow({ quiesce: () => new Promise<void>(() => {}), lingering: () => new Promise<void>(() => {}) });
    const asked = r.display.beforeScopeChange();
    await flush(RETURN_WAIT_MS);
    expect(await asked).toBe(false);
    // an hour forward (a time zone, a network time correction): the operation still runs, and the switch still waits
    vi.setSystemTime(Date.now() + 60 * 60_000);
    expect(await r.display.beforeScopeChange()).toBe(false);
    // two hours back: the hold ends when its own thirty seconds have passed, not two hours later
    vi.setSystemTime(Date.now() - 2 * 60 * 60_000);
    await flush(SWITCH_HOLD_MS - 1_000);
    expect(await r.display.beforeScopeChange()).toBe(false);
    await flush(1_000);
    expect(await r.display.beforeScopeChange()).toBe(true);
  });

  it("is the return already under way when one has begun, and gets that return's answer", async () => {
    const r = await inWindow({ quiesce: () => new Promise<void>(() => {}) });
    const back = r.display.giveBack("closed");
    const asked = r.display.beforeScopeChange();
    await flush(RETURN_WAIT_MS);
    await back;
    expect(await asked).toBe(false);
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
    expect(r.store.get().note).toBe("closed");
  });
});

// Item 221: a page of main that loads again while a lane is in the window. The shell keeps that window for the new page, which takes it up
// once the lane is back in its sessions, under the scope it was moved under, and otherwise gives it back.
describe("a window kept through a load of main's page", () => {
  const scope = "mock|shop-a";

  it("keeps the scope the lane was moved under while it is in the window, and forgets it when the lane is back", async () => {
    const r = rig();
    await r.display.open("lane-1");
    expect(r.memo.get()).toBe(scope);
    await r.display.giveBack();
    expect(r.memo.get()).toBeNull();
  });

  it("does nothing when no window was kept, and asks a shell with no such command nothing", async () => {
    const none = rig({ carried: null, memo: scope });
    expect(await none.display.adopt()).toBe("none");
    expect(none.log).toEqual(["take [main]"]);
    expect(none.store.get()).toMatchObject({ phase: "main", away: false, note: null });
    const old = rig();
    expect(await old.display.adopt()).toBe("none");
    expect(old.log).toEqual([]);
  });

  it("takes the kept window up: no window is made, the owner is bound to it, main's pane gives way, and the window holds the lane once it has its view", async () => {
    const r = rig({ carried: made, memo: scope });
    expect(await r.display.adopt()).toBe("taken");
    expect(r.log).toEqual(["take [main]", "bind [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "opening", away: true, laneId: "lane-1" });
    r.view();
    await flush(FAST_MS);
    expect(r.store.get()).toMatchObject({ phase: "secondary", away: true });
    // taken once: a second ask finds nothing
    expect(await r.display.adopt()).toBe("none");
    // and it returns as any lane in the window does
    await r.display.giveBack();
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
    expect(r.memo.get()).toBeNull();
  });

  it("does not compare the scope while the shop is unknown: the lane waits for the shops list and is then taken up, not given back", async () => {
    const r = rig({ carried: made, memo: scope, shopKnown: false });
    const taking = r.display.adopt();
    await flush(FAST_MS * 4);
    // the lane's record is readable, but the shop is not known yet, so nothing was bound or given back
    expect(r.log).toEqual(["take [main]"]);
    r.shopsLoaded();
    await flush(FAST_MS);
    expect(await taking).toBe("taken");
    expect(r.log).toEqual(["take [main]", "bind [opening]"]);
  });

  it("waits for the lane to come back with this page's sessions, and gives the window back with no note when it does not", async () => {
    const late = rig({ carried: made, memo: scope, lanes: [] });
    const taking = late.display.adopt();
    await flush(FAST_MS * 4);
    expect(late.log).toEqual(["take [main]"]);
    late.regain("lane-1");
    await flush(FAST_MS);
    expect(await taking).toBe("taken");
    expect(late.log).toEqual(["take [main]", "bind [opening]"]);

    const gone = rig({ carried: made, memo: scope, lanes: [] });
    const giving = gone.display.adopt();
    await flush(READY_MS + FAST_MS);
    expect(await giving).toBe("given_back");
    expect(gone.log).toEqual(["take [main]", "close [opening]"]);
    expect(gone.store.get()).toMatchObject({ phase: "main", away: false, note: null });
  });

  it("gives the window back when the lane was moved under another runtime or shop, or when this page has no memo of it", async () => {
    const other = rig({ carried: made, memo: "mock|shop-b" });
    expect(await other.display.adopt()).toBe("given_back");
    expect(other.log).toEqual(["take [main]", "close [opening]"]);
    expect(other.store.get()).toMatchObject({ phase: "main", away: false, note: "scope", laneId: "lane-1" });

    const unknown = rig({ carried: made, memo: null });
    expect(await unknown.display.adopt()).toBe("given_back");
    expect(unknown.log).toEqual(["take [main]", "close [opening]"]);
    expect(unknown.store.get()).toMatchObject({ phase: "main", note: null });
  });

  it("gives the window back when the owner cannot be bound to it, and refuses an open while the kept window is being taken up", async () => {
    const r = rig({ carried: made, memo: scope, bind: async () => Promise.reject(new Error("no")) });
    expect(await r.display.adopt()).toBe("given_back");
    expect(r.log).toEqual(["take [main]", "bind [opening]", "close [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "open_failed" });

    const busy = rig({ carried: made, memo: scope, lanes: [] });
    const taking = busy.display.adopt();
    await flush(0);
    expect(await busy.display.open("lane-2")).toEqual({ ok: false, reason: "busy" });
    busy.regain("lane-1");
    await flush(FAST_MS);
    expect(await taking).toBe("taken");
    expect(busy.log.filter((l) => l.startsWith("open"))).toEqual([]);
  });
});

// CodeRabbit on #428: the claim of a kept window, the scope's memo, the readiness deadline and the setting.
describe("a window kept through a load of main's page, the review's cases", () => {
  const scope = "mock|shop-a";
  const stub = (log: string[]): DisplayBinding => ({ quiesce: async () => {}, abandon: async () => {}, stop: () => void log.push("late stop") });

  it("keeps the scope before the owner is bound, so a reload while the bind publishes finds it", async () => {
    let at: string | null | undefined;
    const r: ReturnType<typeof rig> = rig({ bind: async () => ((at = r.memo.get()), stub([])) });
    await r.display.open("lane-1");
    expect(at).toBe(scope);
  });

  it("gives a kept window back, with the lane main's, when the second window is switched off", async () => {
    const r = rig({ carried: made, memo: scope, enabled: false });
    expect(await r.display.adopt()).toBe("given_back");
    expect(r.log).toEqual(["take [main]", "close [main]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
  });

  it("gives a kept window back when the second window is switched off while the lane waits for the shops list", async () => {
    let on = true;
    const r = rig({ carried: made, memo: scope, shopKnown: false, enabled: () => on });
    const taking = r.display.adopt();
    await flush(FAST_MS * 2);
    on = false;
    r.shopsLoaded();
    await flush(FAST_MS);
    expect(await taking).toBe("given_back");
    expect(r.log).toEqual(["take [main]", "close [opening]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
  });

  it("is in flight while the shell is still being asked: an open is busy, and a switch of shop waits and then gives the window back", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const r = rig({ carried: made, memo: scope, claim: () => gate });
    const adopting = r.display.adopt();
    await flush(0);
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "busy" });
    let switched: boolean | null = null;
    void r.display.beforeScopeChange().then((ok) => (switched = ok));
    await flush(0);
    expect(switched).toBeNull();
    release();
    await flush(FAST_MS);
    expect(await adopting).toBe("taken");
    await flush(FAST_MS);
    expect(switched).toBe(true);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
  });

  it("a switch of shop during a claim that returns no window changes nothing", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const r = rig({ carried: null, memo: scope, claim: () => gate });
    const adopting = r.display.adopt();
    await flush(0);
    const switching = r.display.beforeScopeChange();
    release();
    await flush(0);
    expect(await adopting).toBe("none");
    expect(await switching).toBe(true);
    expect(r.log).toEqual(["take [main]"]);
  });
});

describe("the readiness deadline does not wait for the shell", () => {
  it("gives the display back when every read fails, and when a read never settles", async () => {
    const failing = rig({ read: () => Promise.reject(new Error("no answer")) });
    await failing.display.open("lane-1");
    await flush(READY_MS + 1);
    expect(failing.store.get()).toMatchObject({ phase: "main", away: false, note: "not_ready" });

    const hanging = rig({ read: () => new Promise<DisplayView | null>(() => {}) });
    await hanging.display.open("lane-1");
    await flush(READY_MS + 1);
    expect(hanging.store.get()).toMatchObject({ phase: "main", away: false, note: "not_ready" });
  });

  it("gives the window back when the bind does not settle in time, and lets a late binding go without marking the lane away", async () => {
    const log: string[] = [];
    let finish: (b: DisplayBinding) => void = () => {};
    const r = rig({ bind: () => new Promise<DisplayBinding>((resolve) => (finish = resolve)) });
    const opening = r.display.open("lane-1");
    await flush(READY_MS + 1);
    expect(await opening).toEqual({ ok: false, reason: "not_available" });
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: "not_ready" });
    expect(r.log.filter((l) => l.startsWith("close"))).toHaveLength(1);
    finish({ quiesce: async () => {}, abandon: async () => {}, stop: () => void log.push("late stop") });
    await flush(0);
    expect(log).toEqual(["late stop"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false });
  });
});
