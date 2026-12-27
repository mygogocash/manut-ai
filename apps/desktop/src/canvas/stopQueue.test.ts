// Tests for the workspace-scoped offline Stop queue (item 325b): idempotency, atomic take on reconnect, workspace
// isolation across shops, and bounded capacity (STOP_QUEUE_MAX + 1).
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetShop, sessionFor } from "../runtime/http";
import {
  getStopStatus,
  getStoppedFence,
  isStopQueued,
  noteStopObserved,
  queuedStopsForShop,
  queueStop,
  readBeforeStop,
  recordStoppedFence,
  resetStopQueue,
  scheduleBackgroundStopTimer,
  setStopStatus,
  STOP_QUEUE_MAX,
  takeQueuedStop,
  takeQueuedStopAttempt,
  takeQueuedStopEntry,
  takeStopObserved,
  unqueueStop,
} from "./stopQueue";
import { STOP_MAX_RETRIES } from "./stopSender";

afterEach(() => resetStopQueue());

describe("offline stop queue (item 325b)", () => {
  it("queues a stop once, removes it atomically on take, and lets the user cancel it", () => {
    expect(isStopQueued("shop-a", "job-1")).toBe(false);
    queueStop("shop-a", "job-1");
    queueStop("shop-a", "job-1");
    expect(isStopQueued("shop-a", "job-1")).toBe(true);
    expect(queuedStopsForShop("shop-a")).toEqual(["job-1"]);

    // Atomic take succeeds only once so reconnect flapping never double-sends Stop.
    expect(takeQueuedStop("shop-a", "job-1")).toBe(true);
    expect(takeQueuedStop("shop-a", "job-1")).toBe(false);
    expect(isStopQueued("shop-a", "job-1")).toBe(false);

    queueStop("shop-a", "job-2");
    expect(unqueueStop("shop-a", "job-2")).toBe(true);
    expect(unqueueStop("shop-a", "job-2")).toBe(false);
  });

  it("isolates queued stops by workspace so switching shops never flushes another shop's stop", () => {
    queueStop("shop-a", "job-1");
    queueStop("shop-b", "job-2");
    expect(isStopQueued("shop-a", "job-1")).toBe(true);
    expect(isStopQueued("shop-b", "job-1")).toBe(false);
    expect(queuedStopsForShop("shop-a")).toEqual(["job-1"]);
    expect(queuedStopsForShop("shop-b")).toEqual(["job-2"]);
    expect(takeQueuedStop("shop-b", "job-1")).toBe(false);
    expect(isStopQueued("shop-a", "job-1")).toBe(true);
  });

  it("bounds the queue at STOP_QUEUE_MAX and evicts the oldest entry at limit plus one", () => {
    for (let i = 0; i < STOP_QUEUE_MAX + 1; i++) {
      queueStop("shop-a", `job-${i}`);
    }
    const all = queuedStopsForShop("shop-a");
    expect(all).toHaveLength(STOP_QUEUE_MAX);
    expect(isStopQueued("shop-a", "job-0")).toBe(false);
    expect(isStopQueued("shop-a", `job-${STOP_QUEUE_MAX}`)).toBe(true);
  });

  it("counts the limit per workspace, so one workspace never evicts another's queued stop", () => {
    for (let i = 0; i < STOP_QUEUE_MAX; i++) queueStop("shop-a", `job-${i}`);
    queueStop("shop-b", "other-job");
    expect(queuedStopsForShop("shop-a")).toHaveLength(STOP_QUEUE_MAX);
    expect(isStopQueued("shop-a", "job-0")).toBe(true);
    expect(isStopQueued("shop-b", "other-job")).toBe(true);
  });

  it("keeps the attempt a deferred stop resumes at, and starts a fresh one at 0", () => {
    queueStop("shop-a", "job-1", 1);
    queueStop("shop-a", "job-2");
    expect(takeQueuedStopAttempt("shop-a", "job-1")).toBe(1);
    expect(takeQueuedStopAttempt("shop-a", "job-1")).toBeNull();
    expect(takeQueuedStopAttempt("shop-a", "job-2")).toBe(0);
  });

  it("evicts a note first, then requeues an armed retry as attempt 1 and cancels its timer so it never sends twice", () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      setStopStatus("shop-a", "retry-job", { kind: "retrying" });
      scheduleBackgroundStopTimer("shop-a", "retry-job", 100, run);
      setStopStatus("shop-a", "note-job", { kind: "note", note: "stopped" });
      for (let i = 0; i < STOP_QUEUE_MAX - 2; i++) setStopStatus("shop-a", `fill-${i}`, { kind: "error", message: "x" });
      setStopStatus("shop-a", "new-1", { kind: "error", message: "x" });
      expect(getStopStatus("shop-a", "note-job")).toBeNull();
      expect(getStopStatus("shop-a", "retry-job")).not.toBeNull();
      // The first overflow after the note went removes an error, never the armed retry: it is still retrying and not queued.
      setStopStatus("shop-a", "new-2", { kind: "error", message: "x" });
      expect(getStopStatus("shop-a", "fill-0")).toBeNull();
      expect(getStopStatus("shop-a", "retry-job")).toEqual({ kind: "retrying" });
      expect(isStopQueued("shop-a", "retry-job")).toBe(false);
      // Errors go before an armed retry; with none left, the armed retry (its timer still pending) goes back to the queue.
      for (let i = 0; i < STOP_QUEUE_MAX; i++) setStopStatus("shop-a", `more-${i}`, { kind: "retrying" });
      expect(getStopStatus("shop-a", "retry-job")).toBeNull();
      expect(takeQueuedStopAttempt("shop-a", "retry-job")).toBe(1);
      // the one retry there is: a retry handed back never starts the sequence again
      expect(STOP_MAX_RETRIES).toBe(1);
      vi.advanceTimersByTime(100);
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not requeue a retry already in flight when the status map is full: its request keeps ownership", () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      setStopStatus("shop-a", "flying", { kind: "retrying" });
      scheduleBackgroundStopTimer("shop-a", "flying", 100, run);
      vi.advanceTimersByTime(100);
      expect(run).toHaveBeenCalledTimes(1);
      // The timer fired, so the request is pending and `flying` is the oldest entry; all others are in flight too.
      for (let i = 0; i < STOP_QUEUE_MAX; i++) setStopStatus("shop-a", `other-${i}`, { kind: "retrying" });
      expect(getStopStatus("shop-a", "flying")).toBeNull();
      expect(isStopQueued("shop-a", "flying")).toBe(false);
      expect(queuedStopsForShop("shop-a")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears all queued stops when forgetShop or session signOut runs in-place", async () => {
    queueStop("shop-a", "job-1");
    queueStop("shop-b", "job-2");
    expect(isStopQueued("shop-a", "job-1")).toBe(true);
    expect(isStopQueued("shop-b", "job-2")).toBe(true);

    await forgetShop();
    expect(isStopQueued("shop-a", "job-1")).toBe(false);
    expect(isStopQueued("shop-b", "job-2")).toBe(false);

    // Signing out through sessionFor fires its onEnd -> forgetShop hook and wipes queued stops in-place.
    queueStop("shop-a", "job-3");
    expect(isStopQueued("shop-a", "job-3")).toBe(true);
    await sessionFor("https://signout-stopqueue.test").signOut();
    expect(isStopQueued("shop-a", "job-3")).toBe(false);
  });

  it("records workspace-scoped confirmed stop fences bounded at STOP_QUEUE_MAX and clears them on sign-out (#1156)", async () => {
    for (let i = 0; i < STOP_QUEUE_MAX + 1; i++) {
      recordStoppedFence("shop-a", `job-${i}`, 100 + i, i + 1);
    }
    recordStoppedFence("shop-b", "other-job", 500, 3);
    expect(getStoppedFence("shop-a", "job-0")).toBeNull();
    expect(getStoppedFence("shop-a", `job-${STOP_QUEUE_MAX}`)).toEqual({ at: 100 + STOP_QUEUE_MAX, rev: STOP_QUEUE_MAX + 1 });
    expect(getStoppedFence("shop-b", "other-job")).toEqual({ at: 500, rev: 3 });

    await forgetShop();
    expect(getStoppedFence("shop-a", `job-${STOP_QUEUE_MAX}`)).toBeNull();
    expect(getStoppedFence("shop-b", "other-job")).toBeNull();
  });

  it("tells a read of a job from before its confirmed Stop by the revision, and by the time only where one of them has none (item 383c3a)", () => {
    // the revision decides, whatever the clocks say
    expect(readBeforeStop({ at: 100, rev: 4 }, { at: 500, rev: 4 })).toBe(true);
    expect(readBeforeStop({ at: 100, rev: 4 }, { at: 50, rev: 5 })).toBe(false);
    expect(readBeforeStop({ at: 100, rev: null }, { at: 100, rev: 9 })).toBe(true);
    expect(readBeforeStop({ at: 100, rev: null }, { at: 101, rev: 1 })).toBe(false);
    expect(readBeforeStop({ at: 100, rev: 4 }, { at: 100 })).toBe(true);
    expect(readBeforeStop({ at: 100, rev: 4 }, { at: 101 })).toBe(false);
  });

  it("carries observed { at, rev } on queued and in-flight stops, preserves it on retry eviction, and clears on unqueue/reset", () => {
    queueStop("shop-a", "job-1", 0, { at: 200, rev: 3 });
    // Re-queueing with a fresher observation monotonically advances the stored observation without duplicating the entry.
    queueStop("shop-a", "job-1", 0, { at: 210, rev: 4 });
    expect(takeQueuedStopEntry("shop-a", "job-1")).toEqual({ attempt: 0, observed: { at: 210, rev: 4 } });
    expect(takeStopObserved("shop-a", "job-1")).toEqual({ at: 210, rev: 4 });
    expect(takeStopObserved("shop-a", "job-1")).toBeNull();

    // Unqueueing clears any stored observed fence.
    queueStop("shop-a", "job-2", 0, { at: 300, rev: 2 });
    expect(unqueueStop("shop-a", "job-2")).toBe(true);
    expect(takeStopObserved("shop-a", "job-2")).toBeNull();

    // Evicting an armed retry back to the queue preserves its observed fence.
    vi.useFakeTimers();
    try {
      noteStopObserved("shop-a", "retry-job", { at: 400, rev: 7 });
      setStopStatus("shop-a", "retry-job", { kind: "retrying" });
      scheduleBackgroundStopTimer("shop-a", "retry-job", 100, vi.fn());
      for (let i = 0; i < STOP_QUEUE_MAX; i++) setStopStatus("shop-a", `fill-${i}`, { kind: "retrying" });
      expect(takeQueuedStopEntry("shop-a", "retry-job")).toEqual({ attempt: 1, observed: { at: 400, rev: 7 } });
    } finally {
      vi.useRealTimers();
    }

    noteStopObserved("shop-a", "job-3", { at: 500, rev: 9 });
    resetStopQueue();
    expect(takeStopObserved("shop-a", "job-3")).toBeNull();
  });
});
