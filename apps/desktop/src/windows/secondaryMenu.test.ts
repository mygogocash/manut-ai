// Close Window (⌘W) in the second window (item 163l): the target goes back to main, or the window closes when there is nothing to give
// back, and only for a request the shell handed over. The page holds no copy of the keyboard and acts on nothing it is merely emitted at.
import { describe, expect, it, vi } from "vitest";
import type { MenuRequest, MenuSource } from "./menuRequest";
import { onCloseRequest, watchMenu } from "./secondaryMenu";

/** A shell that has the requests the test gives it, handed out one at a time as the real one does, and a hint the test can send. */
function shell(requests: (MenuRequest | null)[] = []) {
  let wake: (() => void) | null = null;
  const queue = [...requests];
  const source: MenuSource = {
    listen: async (fn) => {
      wake = fn;
      return () => void (wake = null);
    },
    take: async () => queue.shift() ?? null,
  };
  const hint = async () => {
    wake?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { source, hint, listening: () => wake !== null, requests: queue };
}

describe("Close Window in the second window", () => {
  it("gives the target back once for the one request the shell handed over, and closes nothing itself", async () => {
    const s = shell(["close"]);
    const closeSelf = vi.fn(async () => {});
    const giveBack = vi.fn(async () => {});
    const off = onCloseRequest(giveBack);
    await watchMenu(s.source, closeSelf);
    await s.hint();
    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(closeSelf).not.toHaveBeenCalled();
    // the same hint heard again (a held key repeats it) finds no request: the shell gave it once
    await s.hint();
    await s.hint();
    expect(giveBack).toHaveBeenCalledTimes(1);
    off();
  });

  it("does nothing for a hint the shell has no request for, which is all an event the page was emitted at is", async () => {
    const s = shell([]);
    const closeSelf = vi.fn(async () => {});
    const giveBack = vi.fn();
    const off = onCloseRequest(giveBack);
    await watchMenu(s.source, closeSelf);
    for (let i = 0; i < 5; i++) await s.hint();
    expect(giveBack).not.toHaveBeenCalled();
    expect(closeSelf).not.toHaveBeenCalled();
    off();
  });

  it("closes its own window when there is nothing to give back, and never in place of a lane that is there", async () => {
    const s = shell(["close", "close"]);
    const closeSelf = vi.fn(async () => {});
    await watchMenu(s.source, closeSelf);
    // no lane or terminal has been registered yet (the first view has not come), or it has gone: the window closes as its red button does
    await s.hint();
    expect(closeSelf).toHaveBeenCalledTimes(1);
    // a target that is there is given back, and the window is left to the shell to close after it: a return that could not pass the
    // words in the box on says so and leaves them, which closing would lose
    const giveBack = vi.fn(async () => ({ kind: "unavailable" }));
    const off = onCloseRequest(giveBack);
    await s.hint();
    expect(giveBack).toHaveBeenCalledTimes(1);
    expect(closeSelf).toHaveBeenCalledTimes(1);
    off();
  });

  it("uses the newest registration, and a page that is replaced does not leave its handler behind", async () => {
    const s = shell(["close", "close", "close"]);
    const closeSelf = vi.fn(async () => {});
    await watchMenu(s.source, closeSelf);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = onCloseRequest(first);
    const offSecond = onCloseRequest(second);
    await s.hint();
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1]);
    // the old registration's removal does not take the newer one away
    offFirst();
    await s.hint();
    expect(second).toHaveBeenCalledTimes(2);
    offSecond();
    await s.hint();
    expect(second).toHaveBeenCalledTimes(2);
    expect(closeSelf).toHaveBeenCalledTimes(1);
  });

  it("is not stopped by a handler that fails or a close the shell refuses, and is told of neither", async () => {
    const s = shell(["close", "close"]);
    const closeSelf = vi.fn(async () => {
      throw "not_available";
    });
    await watchMenu(s.source, closeSelf);
    await expect(s.hint()).resolves.toBeUndefined();
    const off = onCloseRequest(() => {
      throw new Error("lane_unavailable");
    });
    await expect(s.hint()).resolves.toBeUndefined();
    off();
    expect(s.listening()).toBe(true);
  });

  it("costs only its own Close Window when the shell cannot be listened to, and stops listening when told to", async () => {
    const broken: MenuSource = { listen: async () => Promise.reject(new Error("no events")), take: async () => "close" };
    const stop = await watchMenu(broken, async () => {});
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
    const s = shell(["close"]);
    const off = await watchMenu(s.source, async () => {});
    expect(s.listening()).toBe(true);
    off();
    expect(s.listening()).toBe(false);
  });
});
