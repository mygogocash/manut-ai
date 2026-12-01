// The display state machine of a lane in the second window (item 163g): `main -> opening -> secondary -> returning -> main`, with the
// shell, the owner's binding and the lane's access stood in, so every order that matters is read from the calls they were given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Registration } from "./bridge";
import { createDisplay, FAST_MS, NOTE_MS, READY_MS, RETURN_WAIT_MS, WATCH_MS, type DisplayBinding } from "./display";
import type { DisplayShell, DisplayView } from "./displayShell";
import { createDisplayState } from "./displayState";

const target = { kind: "lane", laneId: "lane-1" } as const;
const made: Registration = { label: "secondary", role: "secondary", target, lifecycle: "ready", ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2 };
const ready = (over: Partial<DisplayView> = {}): DisplayView => ({ target, lifecycle: "ready", displayGeneration: 2, viewed: true, ...over });

function rig(over: { open?: () => Promise<Registration>; close?: () => Promise<void>; read?: () => Promise<DisplayView | null>; bind?: () => Promise<DisplayBinding>; quiesce?: () => Promise<void>; lanes?: string[] } = {}) {
  const log: string[] = [];
  const store = createDisplayState();
  // what the pane in main shows, at each step: so "the old display loses its buttons before the new one has them" is read off the log
  const seen = (what: string) => log.push(`${what} [${store.get().phase}${store.get().away ? " away" : ""}]`);
  let shown: DisplayView | null = null;
  let scope = "mock|shop-a";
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
  };
  const binding: DisplayBinding = {
    quiesce: async () => {
      seen("quiesce");
      await over.quiesce?.();
    },
    stop: () => seen("stop"),
  };
  const display = createDisplay(
    {
      shell,
      access: { scope: () => scope, read: ({ laneId }) => (lanes.has(laneId) ? { title: "Lane", draft: "", shop: null, items: [] } : null) },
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
    },
    store,
  );
  return {
    display,
    store,
    log,
    hints,
    /** The window's page was given its view. */
    view: () => (shown = ready({ viewed: true })),
    /** The person closed the window with its red button. */
    closedByPerson: () => (shown = ready({ lifecycle: "revoked" })),
    replace: () => (shown = ready({ displayGeneration: 3 })),
    setScope: (s: string) => (scope = s),
    lose: (id: string) => lanes.delete(id),
    askToReturn: () => hooks!.requestReturn(),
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
    const r = rig();
    expect(await r.display.open("not-a-lane")).toEqual({ ok: false, reason: "not_a_lane" });
    expect(r.log).toEqual([]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: null });
    const first = r.display.open("lane-1");
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "busy" });
    await first;
    expect(await r.display.open("lane-1")).toEqual({ ok: false, reason: "busy" });
    expect(r.log.filter((l) => l.startsWith("open"))).toHaveLength(1);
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

  it("is what the window's own Return does, through the binding's hook, once", async () => {
    const r = await inWindow();
    r.askToReturn();
    r.askToReturn();
    await flush();
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
    expect(r.store.get()).toMatchObject({ phase: "main", away: false, note: null });
  });

  it("does not wait for an effect that does not end, past RETURN_WAIT_MS, and then goes on", async () => {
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
    expect(r.log).toEqual(["quiesce [returning away]", "close [returning away]", "stop [returning away]"]);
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
