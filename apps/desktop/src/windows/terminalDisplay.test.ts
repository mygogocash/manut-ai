// The second window's side of a terminal (windows/terminalDisplay.ts, item 163j), alone: a scripted view client stands in for main, so
// what the display does with each page and what it sends back is read off the intents it sent. The gates before a key, a paste and a
// size, and what it does with what it cannot read, are here; the whole of it against the real owner is terminalWindow.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTerminalDisplay, type DisplayClient, type DisplayOptions } from "./terminalDisplay";
import { PROTOCOL_VERSION, type Intent, type Receipt, type Result, type Snapshot } from "./protocol";
import { encode, pagesOf, toBase64, type Message, type WireFrame } from "./terminalWire";
import { transferTerminal } from "./terminalPresentation";
import { rowsOf } from "./termkit";
import type { ViewState } from "./viewClient";

const assigned = { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 2, target: { kind: "session-terminal", sessionId: "s1" } } as const;
const carried = (() => {
  const t = transferTerminal();
  return {
    normal: { savedX: 0, savedRow: 0, savedFg: 0, savedBg: 0, savedCharset: undefined, tabs: [8, 16] },
    alt: { savedX: 0, savedRow: 0, savedFg: 0, savedBg: 0, savedCharset: undefined, tabs: [8, 16] },
    scrolledUp: 0,
    kitty: null,
    _t: t.dispose(),
  };
})();
const snapshotFrame = (generation: number, sequence = 1, text = "ready", cols = 60, rows = 12): WireFrame => ({
  kind: "snapshot", generation, sequence, data: text, carried: { normal: carried.normal, alt: carried.alt, scrolledUp: 0, kitty: null }, cols, rows,
});
const output = (generation: number, sequence: number, data: string): WireFrame => ({ kind: "output", generation, sequence, data });

type Sent = { operationId: number; seen: { sequence: number }; action: Intent["action"] };

/** A view client that is main as far as the display can tell: it shows pages as they are published and records every intent sent. */
function script(options: { send?: (n: number) => Result<Receipt> | Promise<Result<Receipt>> } = {}) {
  const listeners = new Set<() => void>();
  let state: ViewState = { snapshot: null, ready: false, reason: "snapshot_required" };
  let sequence = 0;
  const sent: Sent[] = [];
  const client: DisplayClient = {
    getSnapshot: () => state,
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    send: async (input) => {
      const intent = input as Intent;
      sent.push({ operationId: intent.operationId, seen: intent.seen, action: intent.action });
      const custom = options.send?.(sent.length);
      if (custom) return custom;
      const receipt: Receipt = { kind: "receipt", operationId: intent.operationId, identity: intent.seen, state: "pending", reason: "queued" };
      return { ok: true, value: receipt };
    },
  };
  const show = (snapshot: Snapshot | null, ready = true) => {
    state = { snapshot, ready, reason: ready ? null : "not_available" };
    for (const fn of [...listeners]) fn();
  };
  return {
    client, sent,
    /** main publishes a message that fits one page */
    publish(message: Message) {
      const [page] = pagesOf(encode(message));
      show({ kind: "snapshot", identity: { ...assigned, sequence: ++sequence }, view: { kind: "terminal", offset: page.offset, totalBytes: page.totalBytes, data: page.data, columns: 60, rows: 12 } });
    },
    /** a page that is not what main writes */
    garbage(wire: string) {
      show({ kind: "snapshot", identity: { ...assigned, sequence: ++sequence }, view: { kind: "terminal", offset: 0, totalBytes: wire.length, data: wire, columns: 60, rows: 12 } });
    },
    unreachable: () => show(state.snapshot, false),
    reachable: () => show(state.snapshot, true),
    /** the intents of one kind, in the order they were sent */
    of: (kind: string) => sent.filter((s) => s.action.kind === kind),
  };
}

const flush = () => vi.advanceTimersByTimeAsync(5);
const live = (generation: number, input = true): Message => ({ t: "state", generation, live: true, input });

let ends: (() => void)[] = [];
function display(s: ReturnType<typeof script>, options: DisplayOptions = {}) {
  const d = createTerminalDisplay(s.client, {}, { settleMs: 20, retryMs: 300, ...options });
  ends.push(() => d.stop());
  return d;
}
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const end of ends.splice(0)) end();
  vi.useRealTimers();
});

describe("taking in what main publishes", () => {
  it("shows the screen, says so, and acknowledges each page once", async () => {
    const s = script();
    const d = display(s);
    expect(d.getSnapshot()).toEqual({ kind: "waiting" });
    s.publish({ t: "frames", frames: [snapshotFrame(3, 1, "hello\r\nworld")] });
    await flush();
    expect(rowsOf(d.presentation.term).slice(0, 2)).toEqual(["hello", "world"]);
    expect(d.getSnapshot()).toEqual({ kind: "syncing" });
    expect(s.of("terminal-delivered")).toHaveLength(1);
    expect(s.of("terminal-delivered")[0].seen.sequence).toBe(1);
    s.publish({ t: "frames", frames: [output(3, 2, "\r\nmore")] });
    await flush();
    expect(rowsOf(d.presentation.term).slice(0, 3)).toEqual(["hello", "world", "more"]);
    expect(s.of("terminal-delivered").map((i) => i.seen.sequence)).toEqual([1, 2]);
    // a run of output while it is live changes nothing it says
    s.publish(live(3));
    await flush();
    expect(d.getSnapshot()).toEqual({ kind: "live", input: true });
    s.publish({ t: "frames", frames: [output(3, 3, "!")] });
    await flush();
    expect(d.getSnapshot()).toEqual({ kind: "live", input: true });
  });

  it("takes in a page once however often the view is read, and repeats a receipt only when the page stays and then no more than twice", async () => {
    const s = script();
    const d = display(s, { retryMs: 100 });
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.reachable();
    s.reachable();
    await flush();
    expect(s.of("terminal-delivered")).toHaveLength(1);
    // main never sends the next page: the receipt may have been lost, so it is repeated, but not for ever
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.of("terminal-delivered")).toHaveLength(3);
    expect(d.getSnapshot().kind).toBe("syncing");
    // a newer page makes the old receipt moot
    s.publish(live(3));
    await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("terminal-delivered").length).toBeLessThanOrEqual(6);
  });

  it("asks for the terminal back, once, and shows nothing of what it could not read: a page out of order, a message that is not one, a screen with no size", async () => {
    for (const bad of [
      (s: ReturnType<typeof script>) => s.garbage("not base64 !!"),
      (s: ReturnType<typeof script>) => s.garbage(toBase64(new TextEncoder().encode(JSON.stringify({ t: "paint" })))),
      (s: ReturnType<typeof script>) => s.garbage(toBase64(new TextEncoder().encode(JSON.stringify({ t: "frames", frames: [{ ...snapshotFrame(1), cols: 0 }] })))),
    ]) {
      const s = script();
      const d = display(s);
      s.publish({ t: "frames", frames: [snapshotFrame(3, 1, "keep")] });
      await flush();
      s.publish(live(3));
      await flush();
      bad(s);
      await flush();
      expect(d.getSnapshot()).toEqual({ kind: "unreadable" });
      expect(s.of("return")).toHaveLength(1);
      // what was on screen stays, nothing more is taken, and no key goes
      expect(rowsOf(d.presentation.term)[0]).toBe("keep");
      d.presentation.term.input("k", true);
      s.publish({ t: "frames", frames: [output(3, 2, "later")] });
      await flush();
      expect(rowsOf(d.presentation.term)[0]).toBe("keep");
      expect(s.of("terminal-input")).toHaveLength(0);
    }
  });

  it("asks for the terminal back when a frame cannot be applied: output for a screen it does not have", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    // the next frame skips one: the screen it would draw on is not the one shown
    s.publish({ t: "frames", frames: [output(3, 5, "skipped")] });
    await flush();
    expect(d.getSnapshot()).toEqual({ kind: "unreadable" });
    expect(s.of("return")).toHaveLength(1);
  });
});

describe("the keys", () => {
  it("go nowhere until a state says the display holds the keys, at the generation of the screen shown, and the program takes them", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    d.presentation.term.input("a", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    // a state for another screen is no one's: it does not open the keys
    s.publish(live(2));
    await flush();
    d.presentation.term.input("b", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    expect(d.getSnapshot()).toEqual({ kind: "syncing" });
    s.publish(live(3));
    await flush();
    d.presentation.term.input("c", true);
    d.presentation.term.input("d", true);
    await flush();
    expect(s.of("terminal-input").map((i) => i.action)).toEqual([
      { kind: "terminal-input", generation: 3, data: "c" },
      { kind: "terminal-input", generation: 3, data: "d" },
    ]);
    // ids rise one by one, so no key is read as an old one
    const ids = s.sent.map((i) => i.operationId);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("close again with every new screen, and a program that cannot take them, and open again only for the screen the state names", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    // the owner says the program ended: the window shows the end and types nothing
    s.publish(live(3, false));
    await flush();
    expect(d.getSnapshot()).toEqual({ kind: "live", input: false });
    d.presentation.term.input("x", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    s.publish(live(3, true));
    await flush();
    // a new screen (another generation) closes the keys until its own state comes
    s.publish({ t: "frames", frames: [snapshotFrame(4, 9, "new")] });
    await flush();
    d.presentation.term.input("y", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    s.publish(live(4));
    await flush();
    d.presentation.term.input("z", true);
    await flush();
    expect(s.of("terminal-input").map((i) => i.action)).toEqual([{ kind: "terminal-input", generation: 4, data: "z" }]);
  });

  it("close when the shell cannot be reached and open when it can, without sending what was typed meanwhile", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    s.unreachable();
    d.presentation.term.input("a", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    s.reachable();
    d.presentation.term.input("b", true);
    await flush();
    expect(s.of("terminal-input").map((i) => (i.action as { data: string }).data)).toEqual(["b"]);
  });

  it("never carry the copy's own replies: a query in the output is answered by the owner's terminal and by nothing here", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    s.publish({ t: "frames", frames: [output(3, 2, "\x1b[5n\x1b[6n\x1b[c\x1b[?2004$p")] });
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    // but what the person types is sent, even when it is the same bytes as a reply
    d.presentation.term.input("\x1b[0n", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(1);
  });

  it("never carry a report the copy's terminal makes by itself when it takes no output, such as a focus report", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3, 1, "ready\x1b[?1004h")] });
    await flush();
    s.publish(live(3));
    await flush();
    // the terminal is interactive here (the keys are open), and its focus report is a data event of its own, not the person's
    (d.presentation.term as unknown as { _core: { coreService: { triggerDataEvent(data: string, user?: boolean): void } } })._core.coreService.triggerDataEvent("\x1b[I");
    await flush();
    expect(s.of("terminal-input")).toHaveLength(0);
    d.presentation.term.input("k", true);
    await flush();
    expect(s.of("terminal-input")).toHaveLength(1);
  });

  it("wait their turn when the shell's queue is full, are sent again with a new id, and keep their order", async () => {
    let refuse = 2;
    const s = script({
      send: (n) => {
        const last = n;
        if (refuse > 0 && last >= 3) {
          refuse--;
          return { ok: true, value: { kind: "receipt", operationId: 0, identity: { ...assigned, sequence: 1 }, state: "refused", reason: "queue_full" } };
        }
        return undefined as never;
      },
    });
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    d.presentation.term.input("1", true);
    d.presentation.term.input("2", true);
    await vi.advanceTimersByTimeAsync(400);
    const keys = s.of("terminal-input");
    expect(keys.map((k) => (k.action as { data: string }).data)).toEqual(["1", "1", "1", "2"]);
    expect(new Set(keys.map((k) => k.operationId)).size).toBe(keys.length);
  });

  it("are not sent again after an outcome nobody knows, which may already have run", async () => {
    const s = script({
      send: (n) => (n === 3 ? { ok: true, value: { kind: "receipt", operationId: 3, identity: { ...assigned, sequence: 2 }, state: "unknown", reason: "outcome_unknown" } } : (undefined as never)),
    });
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    d.presentation.term.input("a", true);
    await vi.advanceTimersByTimeAsync(300);
    expect(s.of("terminal-input")).toHaveLength(1);
  });
});

describe("the end", () => {
  it("is shown as what the owner said, closes the keys for good, and keeps the last screen", async () => {
    for (const [why, reason] of [["returned", undefined], ["removed", undefined], ["lost", undefined], ["refused", "images"]] as const) {
      const s = script();
      const d = display(s);
      s.publish({ t: "frames", frames: [snapshotFrame(3, 1, "last")] });
      await flush();
      s.publish(live(3));
      await flush();
      s.publish(reason ? { t: "end", why, reason } : { t: "end", why });
      await flush();
      expect(d.getSnapshot()).toEqual(reason ? { kind: "end", why, reason } : { kind: "end", why });
      expect(rowsOf(d.presentation.term)[0]).toBe("last");
      // a state that arrives late does not reopen it
      s.publish(live(3));
      await flush();
      d.presentation.term.input("k", true);
      await flush();
      expect(s.of("terminal-input")).toHaveLength(0);
      expect(d.getSnapshot().kind).toBe("end");
    }
  });

  it("asks for the terminal back when the person asks, with the page it saw, and does so as often as it is asked", async () => {
    const s = script();
    const d = display(s);
    d.giveBack();
    expect(s.of("return")).toHaveLength(0);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    d.giveBack();
    d.giveBack();
    await flush();
    expect(s.of("return")).toHaveLength(2);
    expect(s.of("return")[0].seen.sequence).toBe(1);
  });

  it("sends nothing and takes nothing in once the window is done with it", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3)] });
    await flush();
    s.publish(live(3));
    await flush();
    const before = s.sent.length;
    d.stop();
    d.stop();
    d.giveBack();
    d.fitted(80, 24);
    s.publish({ t: "frames", frames: [output(3, 2, "late")] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.sent).toHaveLength(before);
  });
});

describe("the size", () => {
  it("is asked of the owner once the display holds the size, once for one size on one screen, and again for a new screen or a new size", async () => {
    const s = script();
    const d = display(s);
    s.publish({ t: "frames", frames: [snapshotFrame(3, 1, "x", 60, 12)] });
    await flush();
    // not yet live: the box's size is kept, and asked when the display holds the size
    d.fitted(90, 20);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.of("terminal-resize")).toHaveLength(0);
    s.publish(live(3));
    await flush();
    expect(s.of("terminal-resize").map((i) => i.action)).toEqual([{ kind: "terminal-resize", generation: 3, columns: 90, rows: 20 }]);
    // the size the screen already has is not asked for
    d.fitted(60, 12);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.of("terminal-resize")).toHaveLength(1);
    // the same box measured again while the owner is still making the screen is not a second request, however often it is told
    for (let n = 0; n < 4; n++) {
      d.fitted(90, 20);
      await vi.advanceTimersByTimeAsync(100);
      s.publish(live(3));
      await flush();
    }
    expect(s.of("terminal-resize")).toHaveLength(1);
    // a drag is one request, for the size it settles on
    d.fitted(70, 15);
    d.fitted(71, 16);
    d.fitted(72, 17);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.of("terminal-resize").at(-1)!.action).toEqual({ kind: "terminal-resize", generation: 3, columns: 72, rows: 17 });
    expect(s.of("terminal-resize")).toHaveLength(2);
    // a new screen starts afresh: the size still wanted is asked for it
    s.publish({ t: "frames", frames: [snapshotFrame(4, 7, "new", 60, 12)] });
    await flush();
    s.publish(live(4));
    await flush();
    expect(s.of("terminal-resize").at(-1)!.action).toEqual({ kind: "terminal-resize", generation: 4, columns: 72, rows: 17 });
  });
});
