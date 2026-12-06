import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ModelUsage, type PilotApi, type ReadOptions, type RoutinesView } from "../src/api";
import type { ShopReading } from "../src/ops/console/rows";
import { SEARCH_DEBOUNCE_MS, useDebounced } from "../src/ops/console/useDebounced";
import { IDLE_MS, useIdleTimeout } from "../src/ops/console/useIdleTimeout";
import { useNarrow } from "../src/ops/console/useNarrow";
import { useNow } from "../src/ops/console/useNow";
import { useOnline } from "../src/ops/console/useOnline";
import {
  newestReadAt,
  READ_CONCURRENCY,
  READ_TIMEOUT_MS,
  RECHECK_MS,
  REREAD_MS,
  type ShopReadings,
  useShopReadings,
} from "../src/ops/console/useShopReadings";
import { deferred, stubApi } from "./helpers";

describe("whether the browser is online", () => {
  it("follows the browser's online and offline events", () => {
    const { result } = renderHook(() => useOnline());
    expect(result.current).toBe(true);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(result.current).toBe(false);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(result.current).toBe(true);
  });

  it("starts offline when the browser already says so", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { result } = renderHook(() => useOnline());
    expect(result.current).toBe(false);
  });

  it("stops listening when the page goes", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useOnline());
    unmount();
    expect(remove.mock.calls.map((call) => call[0])).toEqual(expect.arrayContaining(["online", "offline"]));
  });
});

describe("a staff session ends after 30 minutes idle", () => {
  it("calls back once, 30 minutes after the last use, and not before", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    vi.advanceTimersByTime(IDLE_MS - 1000);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(IDLE_MS * 3);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("counts a key, a click, a scroll or a touch as use, each of which puts the end back by 30 minutes", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    for (const name of ["keydown", "pointerdown", "wheel", "touchstart"]) {
      vi.advanceTimersByTime(IDLE_MS - 60_000);
      window.dispatchEvent(new Event(name));
      expect(onTimeout).not.toHaveBeenCalled();
    }
    // The last use was 60 s ago at the most; 30 minutes after it, and not before, the session ends.
    vi.advanceTimersByTime(IDLE_MS - 61_000);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(61_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("is not moved by anything that is not a person: a timer's own work is not use", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    vi.advanceTimersByTime(IDLE_MS - 1000);
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pointermove"));
    vi.advanceTimersByTime(1000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("does nothing while it is not active, and starts counting when it becomes active", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const { rerender } = renderHook(({ active }) => useIdleTimeout(active, onTimeout), { initialProps: { active: false } });
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(onTimeout).not.toHaveBeenCalled();
    rerender({ active: true });
    vi.advanceTimersByTime(IDLE_MS - 1000);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("checks the clock when the page is seen again, because a sleeping tab may not have run its timer", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    // The clock moves on while no timer runs, as it does with a laptop's lid shut.
    vi.setSystemTime(Date.now() + IDLE_MS + 5000);
    expect(onTimeout).not.toHaveBeenCalled();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("does not let a key pressed after the deadline start another 30 minutes, even if the timer has not run yet", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    // The clock is past the deadline and the page's timer has not run: a browser may serve a person's input before a timer that
    // has been due for a while. That input ends the session; it does not renew it.
    vi.setSystemTime(Date.now() + IDLE_MS + 5000);
    expect(onTimeout).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("keydown"));
    expect(onTimeout).toHaveBeenCalledTimes(1);
    // And only once: the late timer finds the session already over.
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("does not end the session on seeing the page again if there was use in time", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    renderHook(() => useIdleTimeout(true, onTimeout));
    vi.setSystemTime(Date.now() + IDLE_MS - 5000);
    window.dispatchEvent(new Event("keydown"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("stops listening and never calls back once the page is gone", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const { unmount } = renderHook(() => useIdleTimeout(true, onTimeout));
    unmount();
    vi.advanceTimersByTime(IDLE_MS * 2);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("calls the newest callback, not the one it started with", () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ onTimeout }) => useIdleTimeout(true, onTimeout), { initialProps: { onTimeout: first } });
    rerender({ onTimeout: second });
    vi.advanceTimersByTime(IDLE_MS);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe("a search's debounce", () => {
  it("applies a value it is told to at once, and does not bring back the value before it when the next is typed before its pause is over", () => {
    vi.useFakeTimers();
    const cleared = (value: string) => value === "";
    const { result, rerender } = renderHook(({ value }) => useDebounced(value, SEARCH_DEBOUNCE_MS, cleared), { initialProps: { value: "" } });
    rerender({ value: "sabai" });
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(result.current).toBe("sabai");
    // Cleared: in that very render, with no pause.
    rerender({ value: "" });
    expect(result.current).toBe("");
    // Typed again before any pause is over: the term that was cleared is not what is applied while the new one waits for its own.
    rerender({ value: "b" });
    expect(result.current).toBe("");
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    });
    expect(result.current).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("b");
  });

  it("keeps a value that is a function as it is, and never calls it", () => {
    vi.useFakeTimers();
    // Handed bare to `useState`, a function is an initializer, and to its setter an updater: the hook would hold what it returned.
    const first = vi.fn(() => "first");
    const second = vi.fn(() => "second");
    const { result, rerender } = renderHook(({ value }) => useDebounced(value), { initialProps: { value: first } });
    expect(result.current).toBe(first);
    rerender({ value: second });
    act(() => {
      vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    expect(result.current).toBe(second);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it("follows the typed value once typing has paused for 0.15 s, and not before", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebounced(value), { initialProps: { value: "" } });
    expect(result.current).toBe("");
    rerender({ value: "s" });
    rerender({ value: "sa" });
    vi.advanceTimersByTime(149);
    expect(result.current).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("sa");
  });
});

describe("the time now, for a page that says how long something has waited", () => {
  const START = Date.parse("2026-12-04T07:00:00Z");

  it("is drawn again every interval while it runs, and between intervals it stands still", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { result } = renderHook(() => useNow(15_000, true));
    expect(result.current).toBe(START);
    act(() => {
      vi.advanceTimersByTime(14_999);
    });
    expect(result.current).toBe(START);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(START + 15_000);
    act(() => {
      vi.advanceTimersByTime(45_000);
    });
    expect(result.current).toBe(START + 60_000);
  });

  it("stands where it was while it does not run, and catches up to the clock when it runs again", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const { result, rerender } = renderHook(({ running }) => useNow(15_000, running), { initialProps: { running: true } });
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(result.current).toBe(START + 15_000);
    rerender({ running: false });
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(result.current).toBe(START + 15_000);
    // Running again, it says the time it is, at once, and does not wait out an interval to do so.
    rerender({ running: true });
    expect(result.current).toBe(START + 15_000 + 10 * 60_000);
  });

  it("stops its timer when the page goes", () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useNow(15_000, true));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("phone width", () => {
  function stubMedia(matches: boolean) {
    const listeners = new Set<() => void>();
    const media = {
      matches,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal("matchMedia", vi.fn(() => media));
    return {
      set(next: boolean) {
        media.matches = next;
        for (const listener of listeners) listener();
      },
      listeners,
    };
  }

  it("is not narrow where the browser cannot say, so the table is the default", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useNarrow());
    expect(result.current).toBe(false);
    vi.unstubAllGlobals();
  });

  it("follows the screen as it is turned or resized, and stops listening when the page goes", () => {
    const media = stubMedia(false);
    const { result, unmount } = renderHook(() => useNarrow());
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
    act(() => media.set(false));
    expect(result.current).toBe(false);
    unmount();
    expect(media.listeners.size).toBe(0);
    vi.unstubAllGlobals();
  });

  it("asks about the phone width the cards start at", () => {
    stubMedia(true);
    const { result } = renderHook(() => useNarrow());
    expect(result.current).toBe(true);
    expect(vi.mocked(window.matchMedia)).toHaveBeenCalledWith("(max-width: 640px)");
    vi.unstubAllGlobals();
  });
});

function usageOf(tenant: string, spentSatang = 100): ModelUsage {
  return { tenant, month: "2026-12", capSatang: 1000, capSource: "default", capOverride: null, spentSatang,
    spentMillisatang: spentSatang * 1000, heldSatang: 0, heldMillisatang: 0, remainingSatang: 1000 - spentSatang,
    counts: { ok: 1, failed: 0, unreadable: 0, abandoned: 0, refused: 0 }, tokens: { input: 0, output: 0 } };
}

function routinesOf(tenant: string, paused = false): RoutinesView {
  return { tenant, team: { paused, since: paused ? "2026-12-04T05:00:00.000Z" : null, members: ["nam", "pim", "ton"] }, routines: [] };
}

async function settle(ms = 100) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/// Draws the hook for `tenants` and waits until `started` says its reads are on their way, then draws it paused, and calls `land` inside the
/// commit that draws the paused page, after the hook's own layout effect: what `land` makes happen (an answer, a refusal) is heard before
/// React's cleanup of the run that was reading, which waits for a task of its own. That is the gap an answer can land in. Not under `act`,
/// which would end the run of the effect in the same breath as the paused page is drawn: a page drawn for a browser event that is not a click
/// or a key (the offline event is one) has its effects run in a later task. Gives what the hook returned last, after time for what landed to
/// be heard, for the run to end, and for anything drawn from it to be drawn.
async function pausedAsAnAnswerLands(api: PilotApi, tenants: readonly string[], started: () => boolean, land: () => void): Promise<ShopReadings> {
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
  const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  let last: ShopReadings = { byTenant: new Map(), reload: () => {}, refused: false };
  let landed = false;
  function Probe({ paused }: { paused: boolean }) {
    last = useShopReadings(api, tenants, paused);
    useLayoutEffect(() => {
      if (!paused) return;
      landed = true;
      land();
    }, [paused]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    root.render(<Probe paused={false} />);
    await vi.waitFor(() => expect(started()).toBe(true));
    root.render(<Probe paused />);
    await vi.waitFor(() => expect(landed).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return last;
  } finally {
    root.unmount();
    environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  }
}

describe("each shop's spend and routines, read a few at a time", () => {
  it("is pending for every shop until its reads answer, then ok, each as it comes in", async () => {
    vi.useFakeTimers();
    const slow = deferred<ModelUsage>();
    const getModelUsage = vi.fn((tenant: string, _month?: string, _options?: ReadOptions) =>
      tenant === "t2" ? slow.promise : Promise.resolve(usageOf(tenant)));
    const getRoutines = vi.fn((tenant: string, _options?: ReadOptions) => Promise.resolve(routinesOf(tenant)));
    const api = stubApi({ getModelUsage, getRoutines });
    const { result } = renderHook(() => useShopReadings(api, ["t1", "t2"], false));
    expect(result.current.byTenant.size).toBe(0);
    await settle();
    // t1 is whole, and t2's slow spend does not hold up t1 or t2's own routines.
    expect(result.current.byTenant.get("t1")).toMatchObject({ usage: { status: "ok" }, routines: { status: "ok" } });
    expect(result.current.byTenant.get("t2")).toMatchObject({ usage: { status: "pending" }, routines: { status: "ok" } });
    slow.resolve(usageOf("t2", 250));
    await settle();
    expect(result.current.byTenant.get("t2")).toMatchObject({ usage: { status: "ok", value: { spentSatang: 250 } } });
    // Each read names its shop, and is given a signal to be taken back by (`ReadOptions`).
    expect(getModelUsage.mock.calls.map(([tenant]) => tenant)).toEqual(["t1", "t2"]);
    expect(getRoutines.mock.calls.map(([tenant]) => tenant)).toEqual(["t1", "t2"]);
    expect(getModelUsage.mock.calls.every(([, month, options]) => month === undefined && options?.signal instanceof AbortSignal)).toBe(true);
    expect(getRoutines.mock.calls.every(([, options]) => options?.signal instanceof AbortSignal)).toBe(true);
    expect(newestReadAt(result.current.byTenant, ["t1", "t2"])).not.toBeNull();
  });

  it("has at most six reads on their way at once, however many shops there are", async () => {
    vi.useFakeTimers();
    let open = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const wait = <T,>(value: T) =>
      new Promise<T>((resolve) => {
        open += 1;
        most = Math.max(most, open);
        gates.push(() => {
          open -= 1;
          resolve(value);
        });
      });
    const tenants = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const api = stubApi({ getModelUsage: (tenant: string) => wait(usageOf(tenant)), getRoutines: (tenant: string) => wait(routinesOf(tenant)) });
    renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    expect(open).toBe(READ_CONCURRENCY);
    // Letting them finish lets the next ones start, until all 40 have been asked, never more than six at a time.
    let released = 0;
    while (released < 40) {
      const release = gates[released];
      if (!release) break;
      release();
      released += 1;
      await settle(0);
    }
    expect(released).toBe(40);
    expect(most).toBe(READ_CONCURRENCY);
  });

  it("counts the reads of a round that was dropped for a new one, so a Refresh pressed again and again never puts more than six on their way", async () => {
    vi.useFakeTimers();
    let open = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const wait = <T,>(value: T) =>
      new Promise<T>((resolve) => {
        open += 1;
        most = Math.max(most, open);
        gates.push(() => {
          open -= 1;
          resolve(value);
        });
      });
    const tenants = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const api = stubApi({ getModelUsage: (tenant: string) => wait(usageOf(tenant)), getRoutines: (tenant: string) => wait(routinesOf(tenant)) });
    const { result } = renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    expect(open).toBe(READ_CONCURRENCY);
    // Each press drops the round that is running for a new one, and the six reads the old round sent are still on their way (these
    // do not end when they are taken back, as one whose answer is already coming back does not): the new round waits for places and
    // does not start six more beside them.
    for (let press = 0; press < 3; press += 1) {
      act(() => {
        result.current.reload();
      });
      await settle(0);
      expect(open).toBe(READ_CONCURRENCY);
    }
    // As they finish, only the last round's reads start, all 40 of them, and never more than six are open.
    let released = 0;
    while (released < gates.length) {
      gates[released]!();
      released += 1;
      await settle(0);
    }
    expect(released).toBe(READ_CONCURRENCY + 40);
    expect(most).toBe(READ_CONCURRENCY);
    expect(open).toBe(0);
    expect([...result.current.byTenant.values()].every((reading) => reading.usage.status === "ok" && reading.routines.status === "ok")).toBe(true);
    expect(result.current.byTenant.size).toBe(20);
  });

  it("counts the reads of another drawing of the page, so the menu's Shops button does not give it a fresh six", async () => {
    vi.useFakeTimers();
    let open = 0;
    const wait = <T,>(value: T) =>
      new Promise<T>((resolve) => {
        open += 1;
        // Never answered: what matters here is how many are asked for.
        void resolve;
        void value;
      });
    const tenants = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const api = stubApi({ getModelUsage: (tenant: string) => wait(usageOf(tenant)), getRoutines: (tenant: string) => wait(routinesOf(tenant)) });
    const first = renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    expect(open).toBe(READ_CONCURRENCY);
    // The page is left and drawn again, its reads still on their way.
    first.unmount();
    renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    expect(open).toBe(READ_CONCURRENCY);
    // Another client has its own places.
    const other = stubApi({ getModelUsage: (tenant: string) => wait(usageOf(tenant)), getRoutines: (tenant: string) => wait(routinesOf(tenant)) });
    renderHook(() => useShopReadings(other, tenants, false));
    await settle(0);
    expect(open).toBe(READ_CONCURRENCY * 2);
  });

  it("gives up on a read that has not come back by the deadline, says it could not be read, and gives its place to the next", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    const late: (() => void)[] = [];
    // Three shops whose two reads never come back, in time, and five that answer at once.
    const stalled = new Set(["t0", "t1", "t2"]);
    const answer = <T,>(tenant: string, value: T) => {
      asked.push(tenant);
      return stalled.has(tenant)
        ? new Promise<T>((resolve) => late.push(() => resolve(value)))
        : Promise.resolve(value);
    };
    const tenants = Array.from({ length: 8 }, (_, i) => `t${i}`);
    const api = stubApi({
      getModelUsage: (tenant: string) => answer(tenant, usageOf(tenant)),
      getRoutines: (tenant: string) => answer(tenant, routinesOf(tenant)),
    });
    const { result } = renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    // The six stalled reads hold every place, and nothing else is asked for.
    expect(asked).toHaveLength(READ_CONCURRENCY);
    const lateAnswers = late.splice(0);
    await settle(READ_TIMEOUT_MS - 1);
    expect(asked).toHaveLength(READ_CONCURRENCY);
    expect(result.current.byTenant.get("t3")?.usage.status ?? "pending").toBe("pending");
    // At the deadline they are given up on, and the five shops that answer are read at last (the shops that failed are asked
    // again by the recheck that falls at the same moment, which is not what this is about).
    await settle(1);
    expect(asked.slice(READ_CONCURRENCY, READ_CONCURRENCY + 10)).toEqual(["t3", "t3", "t4", "t4", "t5", "t5", "t6", "t6", "t7", "t7"]);
    for (const tenant of stalled) {
      expect(result.current.byTenant.get(tenant)?.usage.status).toBe("failed");
      expect(result.current.byTenant.get(tenant)?.routines.status).toBe("failed");
    }
    for (const tenant of ["t3", "t4", "t5", "t6", "t7"]) {
      expect(result.current.byTenant.get(tenant)?.usage.status).toBe("ok");
      expect(result.current.byTenant.get(tenant)?.routines.status).toBe("ok");
    }
    // A request that lands after it was given up on changes nothing: the shop says it could not be read until it is read again.
    for (const answerLate of lateAnswers) answerLate();
    await settle(0);
    expect(result.current.byTenant.get("t0")?.usage.status).toBe("failed");
  });

  it("takes a read back when its deadline passes, and leaves one that answered in time alone", async () => {
    vi.useFakeTimers();
    const asked: { tenant: string; signal: AbortSignal }[] = [];
    // t1's spend answers at once, and t2's never does. Routines answer at once for both.
    const getModelUsage = vi.fn((tenant: string, _month?: string, options?: ReadOptions) => {
      asked.push({ tenant, signal: options!.signal! });
      return tenant === "t1" ? Promise.resolve(usageOf(tenant)) : new Promise<ModelUsage>(() => {});
    });
    const api = stubApi({ getModelUsage, getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)) });
    renderHook(() => useShopReadings(api, ["t1", "t2"], false));
    await settle(0);
    const [answered, stalled] = [asked[0]!, asked[1]!];
    expect([answered.tenant, stalled.tenant]).toEqual(["t1", "t2"]);
    await settle(READ_TIMEOUT_MS - 1);
    expect(stalled.signal.aborted).toBe(false);
    await settle(1);
    expect(stalled.signal.aborted).toBe(true);
    // A read that came back in time is not taken back after the fact.
    expect(answered.signal.aborted).toBe(false);
  });

  it("takes back the reads on their way when they are dropped for a new round, and the new round's reads start at once, not after the old ones' deadline", async () => {
    vi.useFakeTimers();
    const asked: AbortSignal[] = [];
    // A request that is taken back ends at once, as the client's does when its signal is aborted.
    const hung = <T,>(signal: AbortSignal) =>
      new Promise<T>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new ApiError(0, "network")));
      });
    const api = stubApi({
      getModelUsage: (_tenant: string, _month?: string, options?: ReadOptions) => {
        asked.push(options!.signal!);
        return hung<ModelUsage>(options!.signal!);
      },
      getRoutines: (_tenant: string, options?: ReadOptions) => {
        asked.push(options!.signal!);
        return hung<RoutinesView>(options!.signal!);
      },
    });
    const tenants = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const { result } = renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    expect(asked).toHaveLength(READ_CONCURRENCY);
    const first = [...asked];
    act(() => {
      result.current.reload();
    });
    await settle(0);
    // The six that were on their way are taken back, their places go to the new round, and its six are on their way with no wait.
    expect(first.every((signal) => signal.aborted)).toBe(true);
    expect(asked).toHaveLength(READ_CONCURRENCY * 2);
    expect(asked.slice(READ_CONCURRENCY).some((signal) => signal.aborted)).toBe(false);
  });

  it("takes back the reads on their way when it is paused and when the page goes, and starts clean when it is let go", async () => {
    vi.useFakeTimers();
    const asked: AbortSignal[] = [];
    const hung = <T,>(signal: AbortSignal) =>
      new Promise<T>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new ApiError(0, "network")));
      });
    const api = stubApi({
      getModelUsage: (_tenant: string, _month?: string, options?: ReadOptions) => {
        asked.push(options!.signal!);
        return hung<ModelUsage>(options!.signal!);
      },
      getRoutines: (_tenant: string, options?: ReadOptions) => {
        asked.push(options!.signal!);
        return hung<RoutinesView>(options!.signal!);
      },
    });
    const { rerender, unmount, result } = renderHook(({ paused }) => useShopReadings(api, ["t1", "t2", "t3"], paused), {
      initialProps: { paused: false },
    });
    await settle(0);
    expect(asked).toHaveLength(6);
    expect(asked.some((signal) => signal.aborted)).toBe(false);
    // The browser goes offline: what was on its way is dropped, and taken back so its connections go.
    rerender({ paused: true });
    await settle(0);
    expect(asked.every((signal) => signal.aborted)).toBe(true);
    // Nothing that was taken back is shown as a failure: the answers were dropped, and the shops are still not read.
    expect([...result.current.byTenant.values()]).toEqual([]);
    rerender({ paused: false });
    await settle(0);
    const second = asked.slice(6);
    expect(second).toHaveLength(6);
    expect(second.some((signal) => signal.aborted)).toBe(false);
    unmount();
    expect(second.every((signal) => signal.aborted)).toBe(true);
  });

  it("shows a read that throws on the spot as one that could not be read, and leaves no deadline running behind it", async () => {
    vi.useFakeTimers();
    const api = stubApi({
      getModelUsage: () => {
        throw new Error("broken stub");
      },
      getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)),
    });
    const { result } = renderHook(() => useShopReadings(api, ["t1"], false));
    await settle(100);
    expect(result.current.byTenant.get("t1")).toMatchObject({ usage: { status: "failed" }, routines: { status: "ok" } });
    // Only the two intervals (a minute and fifteen seconds) are left: a deadline timer here would be a read that never ended.
    expect(vi.getTimerCount()).toBe(2);
  });

  it("says a read that failed is failed, and a state whose routines failed is not told as anything else", async () => {
    vi.useFakeTimers();
    const api = stubApi({
      getModelUsage: vi.fn(async (tenant: string) => usageOf(tenant)),
      getRoutines: vi.fn(async () => {
        throw new ApiError(503, "routines_unavailable");
      }),
    });
    const { result } = renderHook(() => useShopReadings(api, ["t1"], false));
    await settle();
    expect(result.current.byTenant.get("t1")?.routines).toMatchObject({ status: "failed" });
    expect(result.current.byTenant.get("t1")?.usage).toMatchObject({ status: "ok" });
    expect(result.current.refused).toBe(false);
  });

  it("says when the API refused the key, so the console can draw nothing more", async () => {
    vi.useFakeTimers();
    const api = stubApi({
      getModelUsage: vi.fn(async () => {
        throw new ApiError(403, "forbidden");
      }),
      getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)),
    });
    const { result } = renderHook(() => useShopReadings(api, ["t1"], false));
    await settle();
    expect(result.current.refused).toBe(true);
  });

  it("reads everything again on reload, and a read that fails the second time replaces the good one before it", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const getRoutines = vi.fn(async (tenant: string) => routinesOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines });
    const { result } = renderHook(() => useShopReadings(api, ["t1"], false));
    await settle();
    expect(result.current.byTenant.get("t1")?.routines.status).toBe("ok");
    getRoutines.mockRejectedValue(new ApiError(503, "routines_unavailable"));
    act(() => result.current.reload());
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(2);
    expect(getRoutines).toHaveBeenCalledTimes(2);
    expect(result.current.byTenant.get("t1")?.routines.status).toBe("failed");
    expect(result.current.byTenant.get("t1")?.usage.status).toBe("ok");
  });

  it("reads only what has no good answer when the shops on screen change, and asks no shop twice", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const getRoutines = vi.fn(async (tenant: string) => routinesOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines });
    const { result, rerender } = renderHook(({ tenants }) => useShopReadings(api, tenants, false), { initialProps: { tenants: ["t1", "t2"] } });
    await settle();
    rerender({ tenants: ["t2", "t3"] });
    await settle();
    expect(getModelUsage.mock.calls.map((call) => call[0])).toEqual(["t1", "t2", "t3"]);
    expect(getRoutines.mock.calls.map((call) => call[0])).toEqual(["t1", "t2", "t3"]);
    expect([...result.current.byTenant.keys()].sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("reads nothing while paused, keeps what it had, and reads everything again when it is let go", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const getRoutines = vi.fn(async (tenant: string) => routinesOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines });
    const { result, rerender } = renderHook(({ paused }) => useShopReadings(api, ["t1"], paused), { initialProps: { paused: false } });
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    rerender({ paused: true });
    await settle(REREAD_MS * 3);
    // Offline: no read was made in three minutes, and the table still has what it had.
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    expect(getRoutines).toHaveBeenCalledTimes(1);
    expect(result.current.byTenant.get("t1")?.usage.status).toBe("ok");
    rerender({ paused: false });
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(2);
    expect(getRoutines).toHaveBeenCalledTimes(2);
  });

  it("does not draw an answer that lands once the paused page is on screen, even before the run that asked for it has ended", async () => {
    const spend = deferred<ModelUsage>();
    const getModelUsage = vi.fn((_tenant: string, _month?: string, _options?: ReadOptions) => spend.promise);
    const api = stubApi({ getModelUsage, getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)) });
    const drawn = await pausedAsAnAnswerLands(api, ["t1"], () => getModelUsage.mock.calls.length === 1, () => spend.resolve(usageOf("t1", 777)));
    expect(drawn.byTenant.get("t1")?.usage.status ?? "pending").toBe("pending");
  });

  it("does not take a refusal that lands once the paused page is on screen for the key being refused, so a frozen table is not replaced by Not staff", async () => {
    const spend = deferred<ModelUsage>();
    const getModelUsage = vi.fn((_tenant: string, _month?: string, _options?: ReadOptions) => spend.promise);
    const routines = deferred<RoutinesView>();
    const getRoutines = vi.fn((_tenant: string, _options?: ReadOptions) => routines.promise);
    const api = stubApi({ getModelUsage, getRoutines });
    const drawn = await pausedAsAnAnswerLands(
      api,
      ["t1"],
      () => getModelUsage.mock.calls.length === 1 && getRoutines.mock.calls.length === 1,
      () => {
        // Both readers hear a refusal at the moment the paused page is drawn.
        spend.reject(new ApiError(403, "forbidden"));
        routines.reject(new ApiError(401, "unauthorized"));
      },
    );
    expect(drawn.refused).toBe(false);
    expect(drawn.byTenant.get("t1")?.usage.status ?? "pending").toBe("pending");
  });

  it("starts no read once the paused page is on screen, even when a read that was on its way settles before the run that asked for it has ended", async () => {
    // Seven shops are fourteen reads, six at a time: the first read to settle would, to its worker, be the place for the seventh.
    const tenants = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    const first = deferred<ModelUsage>();
    const getModelUsage = vi.fn((tenant: string, _month?: string, _options?: ReadOptions) =>
      tenant === "t1" ? first.promise : new Promise<ModelUsage>(() => {}));
    const getRoutines = vi.fn((_tenant: string, _options?: ReadOptions) => new Promise<RoutinesView>(() => {}));
    const api = stubApi({ getModelUsage, getRoutines });
    await pausedAsAnAnswerLands(
      api,
      tenants,
      () => getModelUsage.mock.calls.length + getRoutines.mock.calls.length === READ_CONCURRENCY,
      () => first.resolve(usageOf("t1")),
    );
    // Still the six that were on their way when the table was paused; nothing was started for the shops that were waiting.
    expect(getModelUsage.mock.calls.length + getRoutines.mock.calls.length).toBe(READ_CONCURRENCY);
  });

  it("asks a shop whose state could not be read again on its own, and only that shop", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    let routinesCalls = 0;
    const getRoutines = vi.fn(async (tenant: string) => {
      routinesCalls += 1;
      if (tenant === "t2" && routinesCalls <= 2) throw new ApiError(503, "routines_unavailable");
      return routinesOf(tenant);
    });
    const api = stubApi({ getModelUsage, getRoutines });
    const { result } = renderHook(() => useShopReadings(api, ["t1", "t2"], false));
    await settle();
    expect(result.current.byTenant.get("t2")?.routines.status).toBe("failed");
    await settle(RECHECK_MS);
    expect(result.current.byTenant.get("t2")?.routines.status).toBe("ok");
    // t1 was whole and was not asked again by the recheck, and nor was any shop's spend.
    expect(getRoutines.mock.calls.map((call) => call[0])).toEqual(["t1", "t2", "t2"]);
    expect(getModelUsage).toHaveBeenCalledTimes(2);
  });

  it("reads everything on screen again every minute, but not while the tab is hidden", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const getRoutines = vi.fn(async (tenant: string) => routinesOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines });
    renderHook(() => useShopReadings(api, ["t1"], false));
    await settle();
    await settle(REREAD_MS);
    expect(getModelUsage).toHaveBeenCalledTimes(2);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await settle(REREAD_MS * 2);
    expect(getModelUsage).toHaveBeenCalledTimes(2);
  });

  it("starts nothing while the tab is hidden, not even its first round, and starts that round when the tab is seen", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const getRoutines = vi.fn(async (tenant: string) => routinesOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { result } = renderHook(() => useShopReadings(api, ["t1", "t2"], false));
    // The shops came in after the operator had switched away: neither timer starts a round for a tab that is not in view, and nor does
    // the page's first one.
    await settle(REREAD_MS * 2);
    expect(getModelUsage).not.toHaveBeenCalled();
    expect(getRoutines).not.toHaveBeenCalled();
    expect(result.current.byTenant.size).toBe(0);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(getModelUsage.mock.calls.map(([tenant]) => tenant)).toEqual(["t1", "t2"]);
    expect(result.current.byTenant.get("t1")).toMatchObject({ usage: { status: "ok" }, routines: { status: "ok" } });
    // Seen once, started once: coming into view again starts nothing more.
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(2);
  });

  it("keeps what a first round that had to wait for the tab was to read: everything, when the browser came back while the tab was hidden", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)) });
    const { rerender } = renderHook(({ paused }) => useShopReadings(api, ["t1"], paused), { initialProps: { paused: false } });
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    // Offline, and the tab is put away: back online, the round to come reads everything, as it does for a tab in view, even though
    // what was read is only seconds old.
    rerender({ paused: true });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    rerender({ paused: false });
    await settle(1000);
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(getModelUsage).toHaveBeenCalledTimes(2);
  });

  it("stops listening for the tab to be seen when the page goes", () => {
    vi.useFakeTimers();
    const api = stubApi({ getModelUsage: vi.fn(async (tenant: string) => usageOf(tenant)), getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)) });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const seenBy = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === "visibilitychange").map(([, listener]) => listener);
    const { unmount } = renderHook(() => useShopReadings(api, ["t1"], false));
    expect(seenBy(added)).toHaveLength(1);
    expect(seenBy(removed)).toHaveLength(0);
    unmount();
    // The very listener that was added is the one taken away.
    expect(seenBy(removed)).toEqual(seenBy(added));
  });

  it("reads a shop again that comes back on screen after a minute or more, and not one that comes back sooner", async () => {
    vi.useFakeTimers();
    const getModelUsage = vi.fn(async (tenant: string) => usageOf(tenant));
    const api = stubApi({ getModelUsage, getRoutines: vi.fn(async (tenant: string) => routinesOf(tenant)) });
    const asked = (tenant: string) => getModelUsage.mock.calls.filter(([name]) => name === tenant).length;
    const { rerender } = renderHook(({ tenants }) => useShopReadings(api, tenants, false), { initialProps: { tenants: ["t1"] } });
    await settle();
    expect(asked("t1")).toBe(1);
    // Away for ten seconds: what was read is still new, and is not read again.
    rerender({ tenants: ["t2"] });
    await settle(10_000);
    rerender({ tenants: ["t1"] });
    await settle();
    expect(asked("t1")).toBe(1);
    // Away for more than a minute: the minute's timer went with the run that read it, so the figure is read again as it comes back.
    rerender({ tenants: ["t2"] });
    await settle(REREAD_MS);
    rerender({ tenants: ["t1"] });
    await settle();
    expect(asked("t1")).toBe(2);
  });

  it("reads a part again whose good answer is a minute old when the next round comes, so a minute lost to a slow round is made up", async () => {
    vi.useFakeTimers();
    const asked: string[] = [];
    // One shop that answers at once, and seven whose reads never come back, so a round that reads them is busy for three deadlines.
    const answer = <T,>(tenant: string, value: T) => {
      asked.push(tenant);
      return tenant === "ok" ? Promise.resolve(value) : new Promise<T>(() => {});
    };
    const tenants = ["ok", ...Array.from({ length: 7 }, (_, i) => `s${i + 1}`)];
    const api = stubApi({
      getModelUsage: (tenant: string) => answer(tenant, usageOf(tenant)),
      getRoutines: (tenant: string) => answer(tenant, routinesOf(tenant)),
    });
    renderHook(() => useShopReadings(api, tenants, false));
    await settle(0);
    const okReads = () => asked.filter((tenant) => tenant === "ok").length;
    expect(okReads()).toBe(2);
    // The minute falls while that round is still on and is not run (a round is not started over another). Nothing asks for the shop that
    // answered while it is still new.
    await settle(READ_TIMEOUT_MS * 3 - 1);
    expect(okReads()).toBe(2);
    // The round is over at 90 s, and the next one that follows (the recheck's, within 15 s) reads the part that is now more than a minute old,
    // instead of leaving it until the minute after.
    await settle(RECHECK_MS + 1);
    expect(okReads()).toBe(4);
  });

  it("reads nothing for no shops", async () => {
    vi.useFakeTimers();
    const api = stubApi({});
    const { result } = renderHook(() => useShopReadings(api, [], false));
    await settle(REREAD_MS);
    expect(result.current.byTenant.size).toBe(0);
    expect(newestReadAt(result.current.byTenant, [])).toBeNull();
  });
});

describe("the time of the newest good read of the shops named", () => {
  const ok = (tenant: string, at: number): ShopReading => ({
    usage: { status: "ok", value: usageOf(tenant), at },
    routines: { status: "ok", value: routinesOf(tenant), at },
  });
  const readings = new Map<string, ShopReading>([
    ["t1", ok("t1", 1_000)],
    ["t2", ok("t2", 5_000)],
    // A part that failed, or has not answered, gives no time: it has nothing on screen.
    ["t3", { usage: { status: "failed", error: new Error("x") }, routines: { status: "pending" } }],
    ["t4", { usage: { status: "ok", value: usageOf("t4"), at: 3_000 }, routines: { status: "failed", error: new Error("x") } }],
  ]);

  it("counts only the shops it is asked about, so a read of one that is not on screen is not the time of what is", () => {
    expect(newestReadAt(readings, ["t1"])).toBe(1_000);
    expect(newestReadAt(readings, ["t1", "t2"])).toBe(5_000);
    expect(newestReadAt(readings, ["t2"])).toBe(5_000);
  });

  it("takes the newest of a shop's two parts, and ignores the part that failed or has not answered", () => {
    expect(newestReadAt(readings, ["t4"])).toBe(3_000);
    expect(newestReadAt(readings, ["t3"])).toBeNull();
    expect(newestReadAt(readings, ["t1", "t3"])).toBe(1_000);
  });

  it("is null for no shops and for a shop that was never read", () => {
    expect(newestReadAt(readings, [])).toBeNull();
    expect(newestReadAt(readings, ["t9"])).toBeNull();
    expect(newestReadAt(new Map(), ["t1"])).toBeNull();
  });
});
