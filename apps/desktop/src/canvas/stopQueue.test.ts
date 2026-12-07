// Tests for the workspace-scoped offline Stop queue (item 325b): idempotency, atomic take on reconnect, workspace
// isolation across shops, and bounded capacity (STOP_QUEUE_MAX + 1).
import { afterEach, describe, expect, it } from "vitest";
import { forgetShop, sessionFor } from "../runtime/http";
import { isStopQueued, queuedStopsForShop, queueStop, resetStopQueue, STOP_QUEUE_MAX, takeQueuedStop, unqueueStop } from "./stopQueue";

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
});
