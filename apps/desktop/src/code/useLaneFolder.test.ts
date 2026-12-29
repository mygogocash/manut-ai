// The hooks are driven with React's state, refs and effect lifetime stood in for. The reader and deferred host answers are real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneFolder, LaneReview } from "./laneFolder";
import { READ_GAP_MS } from "./laneFolder";

const hooks = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effects: [] as (() => void)[],
  deferUpdates: false,
  queuedUpdates: [] as (() => void)[],
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = initial;
    return [
      hooks.slots[i],
      (next: unknown) => {
        const apply = () => {
          hooks.slots[i] = typeof next === "function" ? next(hooks.slots[i]) : next;
        };
        if (hooks.deferUpdates) hooks.queuedUpdates.push(apply);
        else apply();
      },
    ];
  },
  useRef: (initial: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: initial };
    return hooks.slots[i];
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const i = hooks.cursor++;
    const old = hooks.slots[i];
    if (old && old.deps.length === deps.length && deps.every((d, n) => Object.is(d, old.deps[n]))) return;
    const slot = { deps, cleanup: undefined as void | (() => void) };
    hooks.slots[i] = slot;
    hooks.effects.push(() => { old?.cleanup?.(); slot.cleanup = effect(); });
  },
}));
const { useLaneFolderRead: useLaneFolder, useLaneReview } = await import("./useLaneFolder");

function render<T>(hook: () => T): T {
  hooks.cursor = 0;
  const result = hook();
  hooks.effects.splice(0).forEach((effect) => effect());
  return result;
}

function flushUpdates(count = hooks.queuedUpdates.length): void {
  hooks.queuedUpdates.splice(0, count).forEach((apply) => apply());
}

beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  hooks.deferUpdates = false;
  hooks.queuedUpdates = [];
  vi.useFakeTimers();
});
afterEach(() => { hooks.slots.forEach((slot) => slot?.cleanup?.()); vi.useRealTimers(); });

const folder: LaneFolder = { files: [{ path: "a.ts", kind: "update", lines: ["+old"], added: 1, removed: 0 }], moreFiles: 0 };
const review: LaneReview = { uncommitted: folder, commits: [], moreCommits: 0 };

describe("reading a diff again", () => {
  it("reads once on mount, with no automatic extra read in the next gap", async () => {
    const host = { laneDiff: vi.fn(async () => folder) };
    const useFolderRead = () => useLaneFolder("/lane", "same", host);
    render(useFolderRead);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useFolderRead).got).toBe(folder);
    expect(host.laneDiff).toHaveBeenCalledExactlyOnceWith("/lane");
  });

  it.each(["whole", "review"] as const)("Try again reads the %s once and keeps the old view until success", async (scope) => {
    const old = scope === "whole" ? folder : review;
    const next = scope === "whole" ? { ...folder, files: [] } : { ...review, commits: [] };
    let finish!: (got: typeof old) => void;
    const read = vi.fn<() => Promise<typeof old | null>>()
      .mockResolvedValueOnce(old)
      .mockRejectedValueOnce(new Error("git busy"))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const host = { laneDiff: read as () => Promise<LaneFolder>, laneReview: read as () => Promise<LaneReview> };
    let mark = "first";
    // Each read is its own hook and the scope picks between them once, outside any hook, as a component would.
    const useFolderRead = () => useLaneFolder("/lane", mark, host);
    const useReviewRead = () => useLaneReview("/lane", mark, true, host);
    const hook: () => ReturnType<typeof useFolderRead> | ReturnType<typeof useReviewRead> = scope === "whole" ? useFolderRead : useReviewRead;
    render(hook);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(hook).got).toBe(old);
    mark = "changed";
    render(hook);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    const failed = render(hook);
    expect(failed.failed).toBe(true);
    expect(failed.got).toBe(old);
    failed.retry();
    failed.retry();
    const pending = render(hook);
    expect(pending.busy).toBe(true);
    expect(pending.failed).toBe(true);
    expect(pending.got).toBe(old);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(read).toHaveBeenCalledTimes(3);
    finish(next);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(hook)).toMatchObject({ got: next, failed: false, busy: false });
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("keeps the last result and retry after another failed attempt", async () => {
    const host = { laneDiff: vi.fn().mockResolvedValueOnce(folder).mockRejectedValue(new Error("busy")) };
    let mark = "first";
    const useFolderRead = () => useLaneFolder("/lane", mark, host);
    render(useFolderRead);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    mark = "changed";
    render(useFolderRead);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    render(useFolderRead).retry();
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useFolderRead)).toMatchObject({ got: folder, failed: true, busy: false });
    expect(host.laneDiff).toHaveBeenCalledTimes(3);
  });
});

describe("a session in the developer's own folder (item 249)", () => {
  const SINCE = 1_700_000_123;

  it("is read through the own-folder call with when the session began, and never through a lane's", async () => {
    const host = { laneDiff: vi.fn(async () => null), folderDiff: vi.fn(async () => folder) };
    const useOwn = () => useLaneFolder("/Users/fon/shop", "same", host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useOwn).got).toBe(folder);
    expect(host.folderDiff).toHaveBeenCalledExactlyOnceWith("/Users/fon/shop", SINCE);
    expect(host.laneDiff).not.toHaveBeenCalled();
  });

  it("is a lane's own call, with no start, for a lane's folder", async () => {
    const host = { laneDiff: vi.fn(async () => folder), folderDiff: vi.fn(async () => null) };
    const useLane = () => useLaneFolder("/lane", "same", host);
    render(useLane);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useLane).got).toBe(folder);
    expect(host.laneDiff).toHaveBeenCalledExactlyOnceWith("/lane");
    expect(host.folderDiff).not.toHaveBeenCalled();
  });

  it("reads the review through the own-folder call too", async () => {
    const host = { laneReview: vi.fn(async () => null), folderReview: vi.fn(async () => review) };
    const useOwn = () => useLaneReview("/Users/fon/shop", "same", true, host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useOwn).got).toBe(review);
    expect(host.folderReview).toHaveBeenCalledExactlyOnceWith("/Users/fon/shop", SINCE);
    expect(host.laneReview).not.toHaveBeenCalled();
  });

  it("says nothing, and is no failure, where the host cannot read the folder or there is nothing to read in it", async () => {
    const older = { laneDiff: vi.fn(async () => folder) };
    const useOlder = () => useLaneFolder("/Users/fon/shop", "same", older, SINCE);
    render(useOlder);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useOlder)).toMatchObject({ got: null, failed: false });
    // a shell that is older than the item has no own-folder read: a lane's read is never made for the developer's folder in its place
    expect(older.laneDiff).not.toHaveBeenCalled();

    hooks.slots = [];
    const none = { laneDiff: vi.fn(async () => null), folderDiff: vi.fn(async () => null) };
    const useNone = () => useLaneFolder("/Users/fon/notes", "same", none, SINCE);
    render(useNone);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useNone)).toMatchObject({ got: null, failed: false });
    expect(none.folderDiff).toHaveBeenCalledTimes(1);
  });

  it("goes back to what the chat says when the folder had a list read and then has nothing to read", async () => {
    // it was a repository when the session began and is none now: the list read before is not the folder's any more
    const read = vi.fn<() => Promise<LaneFolder | null>>().mockResolvedValueOnce(folder).mockResolvedValueOnce(null);
    const host = { laneDiff: vi.fn(), folderDiff: read };
    let mark = "first";
    const useOwn = () => useLaneFolder("/Users/fon/shop", mark, host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn).got).toBe(folder);
    mark = "changed";
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    // nothing to read is an answer and no failure, and it is not the old list
    expect(render(useOwn)).toMatchObject({ got: null, failed: false, busy: false });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says the review could not be read, and offers Try again, when the own folder has nothing to read for it", async () => {
    // the review is asked for only while the list was read, so a folder with nothing to review is a review that did not work: it must not
    // sit saying it is reading, with no way on
    const read = vi.fn<() => Promise<LaneReview | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce(review).mockResolvedValueOnce(null);
    const host = { laneReview: vi.fn(), folderReview: read };
    let mark = "first";
    const useOwn = () => useLaneReview("/Users/fon/shop", mark, true, host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn)).toMatchObject({ got: null, failed: true, busy: false });
    // Try again reads once more, and a review that is there is shown and no longer failed
    render(useOwn).retry();
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn)).toMatchObject({ got: review, failed: false });
    // and when it is gone again the review that was shown is kept, with the failure said
    mark = "changed";
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn)).toMatchObject({ got: review, failed: true });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("keeps what it read when a later read of the developer's own folder fails", async () => {
    const read = vi.fn<() => Promise<LaneFolder | null>>().mockResolvedValueOnce(folder).mockRejectedValueOnce(new Error("git busy"));
    const host = { laneDiff: vi.fn(), folderDiff: read };
    let mark = "first";
    const useOwn = () => useLaneFolder("/Users/fon/shop", mark, host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn).got).toBe(folder);
    mark = "changed";
    render(useOwn);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useOwn)).toMatchObject({ got: folder, failed: true });
  });

  it("keeps what a lane's folder showed when a later read says nothing, without claiming settled", async () => {
    const read = vi.fn<() => Promise<LaneFolder | null>>().mockResolvedValueOnce(folder).mockResolvedValueOnce(null);
    const host = { laneDiff: read as () => Promise<LaneFolder> };
    let mark = "first";
    const useLane = () => useLaneFolder("/lane", mark, host);
    render(useLane);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useLane)).toMatchObject({ got: folder, failed: false, settled: true });
    mark = "changed";
    render(useLane);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(render(useLane)).toMatchObject({ got: folder, failed: false, settled: false });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says it could not read when the shell refuses the folder, and keeps nothing it did not read", async () => {
    const host = { laneDiff: vi.fn(), folderDiff: vi.fn(async () => { throw new Error("a_lane"); }) };
    const useOwn = () => useLaneFolder("/Users/fon/.manut/lanes/shop/fix", "same", host, SINCE);
    render(useOwn);
    await vi.advanceTimersByTimeAsync(5 * READ_GAP_MS);
    expect(render(useOwn)).toMatchObject({ got: null, failed: true, settled: false });
  });
});

describe("settled folder-read state across throttle windows and in-flight pokes", () => {
  it("is immediately settled when no folder is read, and stays unsettled until the initial read completes (even on null)", async () => {
    const host = { laneDiff: vi.fn<() => Promise<LaneFolder | null>>() };
    const useNone = () => useLaneFolder(null, "m0", host);
    expect(render(useNone)).toMatchObject({ got: null, busy: false, failed: false, settled: true });
    expect(host.laneDiff).not.toHaveBeenCalled();

    hooks.slots = [];
    hooks.effects = [];
    let finish!: (got: LaneFolder | null) => void;
    host.laneDiff.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const useNullHost = () => useLaneFolder("/lane", "m0", host);
    expect(render(useNullHost)).toMatchObject({ got: null, settled: false });
    expect(render(useNullHost)).toMatchObject({ got: null, busy: true, settled: false });
    finish(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useNullHost)).toMatchObject({ got: null, busy: false, failed: false, settled: true });
  });

  it("stays unsettled across the entire READ_GAP_MS throttle window after mark changes, including mark bounce-back, until the throttled read completes", async () => {
    const updated: LaneFolder = { files: [{ path: "b.ts", kind: "add", lines: ["+new"], added: 1, removed: 0 }], moreFiles: 0 };
    const host = {
      laneDiff: vi.fn<() => Promise<LaneFolder | null>>().mockResolvedValueOnce(folder).mockResolvedValueOnce(updated),
    };
    let mark = "run|1.0.0";
    const useRead = () => useLaneFolder("/lane", mark, host);

    render(useRead);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folder, busy: false, settled: true });

    // Mark moves inside the 1s throttle window -> settled flips false immediately even though busy is false and old folder is still shown.
    await vi.advanceTimersByTimeAsync(200);
    mark = "run|2.0.1";
    expect(render(useRead)).toMatchObject({ got: folder, busy: false, settled: false });

    // Even if mark bounces back to the earlier string before the timer fires, the queued read is still pending.
    await vi.advanceTimersByTimeAsync(200);
    mark = "run|1.0.0";
    expect(render(useRead)).toMatchObject({ got: folder, busy: false, settled: false });

    // Still unsettled just before READ_GAP_MS elapses.
    await vi.advanceTimersByTimeAsync(READ_GAP_MS - 450);
    expect(host.laneDiff).toHaveBeenCalledTimes(1);
    expect(render(useRead)).toMatchObject({ got: folder, busy: false, settled: false });

    // Once READ_GAP_MS elapses and the throttled read resolves, got updates and settled flips true.
    await vi.advanceTimersByTimeAsync(50);
    expect(host.laneDiff).toHaveBeenCalledTimes(2);
    expect(render(useRead)).toMatchObject({ got: updated, busy: false, settled: true });
  });

  it("stays unsettled if mark moves while a read is already in flight until the follow-up read completes", async () => {
    const mid: LaneFolder = { files: [{ path: "mid.ts", kind: "update", lines: ["+mid"], added: 1, removed: 0 }], moreFiles: 0 };
    const latest: LaneFolder = { files: [{ path: "latest.ts", kind: "update", lines: ["+latest"], added: 1, removed: 0 }], moreFiles: 0 };
    let resolveFirst!: (got: LaneFolder | null) => void;
    let resolveSecond!: (got: LaneFolder | null) => void;
    const host = {
      laneDiff: vi.fn<() => Promise<LaneFolder | null>>()
        .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
        .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; })),
    };
    let mark = "run|1.0.1";
    const useRead = () => useLaneFolder("/lane", mark, host);

    render(useRead);
    expect(render(useRead)).toMatchObject({ busy: true, settled: false });

    // Mark moves to turn.end while first read is still awaiting.
    mark = "idle|1.1.1";
    expect(render(useRead)).toMatchObject({ busy: true, settled: false });

    // First read resolves: folder shows mid, but settled MUST stay false because the follow-up read for idle|1.1.1 hasn't completed.
    resolveFirst(mid);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: mid, busy: false, settled: false });

    // After READ_GAP_MS, follow-up read runs and resolves -> settled flips true.
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    expect(host.laneDiff).toHaveBeenCalledTimes(2);
    expect(render(useRead)).toMatchObject({ got: mid, busy: true, settled: false });
    resolveSecond(latest);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: latest, busy: false, settled: true });
  });

  it("resets settled on dir switch, tracks useLaneReview on toggle, and recovers settled after failed retry", async () => {
    const folderB: LaneFolder = { files: [{ path: "b.ts", kind: "add", lines: ["+b"], added: 1, removed: 0 }], moreFiles: 0 };
    let resolveB!: (got: LaneFolder | null) => void;
    const host = {
      laneDiff: vi.fn<(d: string) => Promise<LaneFolder | null>>()
        .mockResolvedValueOnce(folder)
        .mockImplementationOnce(() => new Promise((r) => { resolveB = r; }))
        .mockRejectedValueOnce(new Error("git lock"))
        .mockResolvedValueOnce(folderB),
    };
    let dir = "/lane-a";
    let mark = "m1";
    const useRead = () => useLaneFolder(dir, mark, host);

    render(useRead);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folder, settled: true });

    // Switching dir immediately flips settled false before the new folder read finishes.
    dir = "/lane-b";
    expect(render(useRead)).toMatchObject({ got: null, settled: false });
    resolveB(folderB);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folderB, settled: true });

    // Failure keeps settled false; retry recovers settled true once the read resolves cleanly.
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    mark = "m2";
    render(useRead);
    await vi.advanceTimersByTimeAsync(0);
    const failed = render(useRead);
    expect(failed).toMatchObject({ got: folderB, failed: true, settled: false });

    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    failed.retry();
    expect(render(useRead)).toMatchObject({ busy: true, failed: true, settled: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folderB, busy: false, failed: false, settled: true });

    // useLaneReview on toggle: off -> settled: true, on -> unsettled until review resolves -> settled: true, off -> settled: true.
    hooks.slots = [];
    hooks.effects = [];
    let resolveReview!: (got: LaneReview | null) => void;
    const reviewHost = {
      laneReview: vi.fn<() => Promise<LaneReview | null>>().mockImplementationOnce(() => new Promise((r) => { resolveReview = r; })),
    };
    let on = false;
    const useRev = () => useLaneReview("/lane-a", "m1", on, reviewHost);
    expect(render(useRev)).toMatchObject({ got: null, settled: true });
    on = true;
    expect(render(useRev)).toMatchObject({ got: null, settled: false });
    resolveReview(review);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRev)).toMatchObject({ got: review, settled: true });
    on = false;
    expect(render(useRev)).toMatchObject({ settled: true });
  });

  it("snapshots completion flags synchronously before deferred React state updaters run, and preserves failure on stale null lane reads", async () => {
    let rejectSecond!: (err: Error) => void;
    let resolveThird!: (got: LaneFolder | null) => void;
    const host = {
      laneDiff: vi.fn<() => Promise<LaneFolder | null>>()
        .mockResolvedValueOnce(folder)
        .mockImplementationOnce(() => new Promise((_, rej) => { rejectSecond = rej; }))
        .mockImplementationOnce(() => new Promise((res) => { resolveThird = res; })),
    };
    let mark = "m1";
    const useRead = () => useLaneFolder("/lane", mark, host);

    render(useRead);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folder, failed: false, settled: true });

    // Start read #2 after READ_GAP_MS, advance another READ_GAP_MS while it is still pending, then poke mark -> m3 (`again = true`).
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    mark = "m2";
    render(useRead);
    await vi.advanceTimersByTimeAsync(READ_GAP_MS);
    mark = "m3";
    render(useRead);

    // Defer React setState updaters: read #2 rejects -> fail() + busy(false) enqueue updaters -> folderReader synchronously
    // starts read #3 (resetting attemptFailed = false) before read #2's deferred busy(false) updater executes.
    hooks.deferUpdates = true;
    rejectSecond(new Error("git busy"));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.laneDiff).toHaveBeenCalledTimes(3);

    // Flush all deferred updaters: read #2's failure MUST NOT be cleared by read #3's synchronous attemptFailed reset.
    hooks.deferUpdates = false;
    flushUpdates();
    expect(render(useRead)).toMatchObject({ got: folder, failed: true, busy: true, settled: false });

    // If read #3 returns null on a lane that already has a prior folder, failed stays true and settled stays false.
    resolveThird(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(render(useRead)).toMatchObject({ got: folder, failed: true, busy: false, settled: false });
  });
});
