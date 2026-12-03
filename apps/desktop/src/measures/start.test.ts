// Item 212's start time: the first paint, the session list drawn, and each continuing chat's first event, each told to the shell once
// on the page's own clock. Every test stands the page's clock, its paint timing and its frames in, so none depends on how fast a
// computer is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatContinues, chatNotContinuing, chatSpoke, listDrawn, resetStart, watchFirstPaint } from "./start";
import { setMeasures, type MeasureMark } from "./shell";

let told: { kind: MeasureMark; ms: number }[] = [];

beforeEach(() => {
  resetStart();
  told = [];
  setMeasures({
    mark: async (kind, ms) => void told.push({ kind, ms }),
    ask: async () => {},
    read: async () => null,
  });
});
afterEach(() => {
  setMeasures(null);
  vi.unstubAllGlobals();
});

type Entry = { name: string; startTime: number };

/** A paint timing the test fires by hand, as the page's does when WebKit paints. */
function paintTiming() {
  const seen: { options?: unknown; made: number; disconnected: boolean; fire?: (entries: Entry[]) => void } = { made: 0, disconnected: false };
  class Observer {
    /** What the engine says it can observe: paint timing is among it, as WebKit's is. */
    static supportedEntryTypes = ["navigation", "paint", "resource"];
    constructor(private cb: (list: { getEntries: () => Entry[] }) => void) {
      seen.made++;
      seen.fire = (entries) => this.cb({ getEntries: () => entries });
    }
    observe(options: unknown) {
      seen.options = options;
    }
    disconnect() {
      seen.disconnected = true;
    }
  }
  vi.stubGlobal("PerformanceObserver", Observer);
  return seen;
}

describe("the first paint", () => {
  it("is told once, from the page's own paint timing, and the observer is let go", () => {
    const paint = paintTiming();
    watchFirstPaint(() => 9999);
    // buffered: a paint that came before this was called is still seen
    expect(paint.options).toEqual({ type: "paint", buffered: true });
    expect(told).toEqual([]);
    paint.fire!([{ name: "first-contentful-paint", startTime: 700 }, { name: "first-paint", startTime: 650.4 }]);
    expect(told).toEqual([{ kind: "first_paint", ms: 650.4 }]);
    expect(paint.disconnected).toBe(true);
    // a second callback (the contentful paint, a late entry) is not a second first paint
    paint.fire!([{ name: "first-contentful-paint", startTime: 700 }]);
    expect(told).toHaveLength(1);
  });

  it("is the first entry when the page names none of them first-paint", () => {
    const paint = paintTiming();
    watchFirstPaint();
    paint.fire!([{ name: "first-contentful-paint", startTime: 720 }]);
    expect(told).toEqual([{ kind: "first_paint", ms: 720 }]);
  });

  it("watches once per page, however often it is asked", () => {
    const paint = paintTiming();
    watchFirstPaint();
    watchFirstPaint();
    expect(paint.made).toBe(1);
    paint.fire!([{ name: "first-paint", startTime: 1 }]);
    expect(told).toHaveLength(1);
  });

  it("falls back to the second frame drawn when paint timing is not there, and tells nothing while no frame is drawn", () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => void frames.push(f));
    let clock = 100;
    watchFirstPaint(() => clock);
    // a window hidden at start draws no frame: nothing is told, which is how a hidden start reads as "not seen"
    expect(told).toEqual([]);
    frames.shift()!();
    expect(told).toEqual([]);
    clock = 160;
    frames.shift()!();
    expect(told).toEqual([{ kind: "first_paint", ms: 160 }]);
  });

  it("falls back the same way when observing paint timing throws", () => {
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        static supportedEntryTypes = ["paint"];
        observe() {
          throw new TypeError("paint is not an entry type here");
        }
        disconnect() {}
      },
    );
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => void frames.push(f));
    watchFirstPaint(() => 42);
    frames.shift()!();
    frames.shift()!();
    expect(told).toEqual([{ kind: "first_paint", ms: 42 }]);
  });
});

describe("the first paint where the engine does not observe paint timing", () => {
  /** An observer that never fires, as one asked for an entry type its engine does not support: it takes the call and says nothing. */
  const silent = (supported: string[] | undefined) => {
    const seen = { observed: 0 };
    vi.stubGlobal(
      "PerformanceObserver",
      class {
        static supportedEntryTypes = supported;
        observe() {
          seen.observed++;
        }
        disconnect() {}
      },
    );
    return seen;
  };

  it("takes the second frame when the engine lists entry types and paint is not among them", () => {
    const seen = silent(["navigation", "resource"]);
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => void frames.push(f));
    watchFirstPaint(() => 77);
    frames.shift()!();
    frames.shift()!();
    expect(told).toEqual([{ kind: "first_paint", ms: 77 }]);
    // an observer that cannot fire is not waited on
    expect(seen.observed).toBe(0);
  });

  it("takes the second frame when the engine lists no entry types at all", () => {
    const seen = silent(undefined);
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => void frames.push(f));
    watchFirstPaint(() => 88);
    frames.shift()!();
    frames.shift()!();
    expect(told).toEqual([{ kind: "first_paint", ms: 88 }]);
    expect(seen.observed).toBe(0);
  });
});

describe("the session list drawn", () => {
  it("is told once per page, with the page's clock at that moment", () => {
    listDrawn(() => 530);
    listDrawn(() => 999);
    expect(told).toEqual([{ kind: "list", ms: 530 }]);
  });

  it("is told again for a page that loaded again, which starts with nothing told", () => {
    listDrawn(() => 530);
    resetStart();
    listDrawn(() => 210);
    expect(told).toEqual([
      { kind: "list", ms: 530 },
      { kind: "list", ms: 210 },
    ]);
  });
});

describe("each continuing chat's first event", () => {
  it("is told for a chat that continued by itself, once, when it first speaks", () => {
    chatContinues("a");
    chatContinues("b");
    chatSpoke("b", () => 800);
    chatSpoke("a", () => 900);
    // a chat's second event is not its first
    chatSpoke("a", () => 950);
    expect(told).toEqual([
      { kind: "chat", ms: 800 },
      { kind: "chat", ms: 900 },
    ]);
  });

  it("is never told for a chat nobody continued: a chat the person starts is not a start", () => {
    chatSpoke("new", () => 100);
    expect(told).toEqual([]);
  });

  it("is never told for a chat whose start failed, whenever it speaks after that, and the other chats still are", () => {
    chatContinues("failed");
    chatContinues("goes");
    chatNotContinuing("failed");
    chatSpoke("failed", () => 400);
    expect(told).toEqual([]);
    chatSpoke("goes", () => 500);
    expect(told).toEqual([{ kind: "chat", ms: 500 }]);
    // a chat that was never waited for is nothing to take back
    chatNotContinuing("never");
    expect(told).toHaveLength(1);
  });

  it("waits for a chat that has not spoken, and tells nothing for it", () => {
    chatContinues("quiet");
    expect(told).toEqual([]);
  });
});
