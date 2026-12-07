import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLoad } from "../src/ops/useLoad";
import { deferred } from "./helpers";

const FIRST = Date.parse("2026-12-04T07:02:00Z");
const LATER = Date.parse("2026-12-04T07:09:00Z");

/// Lets resolved load promises settle and commit to React without waiting on waitFor's 50 ms polling interval.
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useLoad's loadedAt, the time of the last good read", () => {
  it("is null until the first good read, and then the moment that read came in", async () => {
    // Only the clock is faked: the promises and the waits below are real.
    vi.setSystemTime(FIRST);
    const read = deferred<string>();
    const { result } = renderHook(() => useLoad(() => read.promise, "k"));
    expect(result.current.loading).toBe(true);
    expect(result.current.loadedAt).toBeNull();
    await act(async () => {
      read.resolve("a");
    });
    expect(result.current.data).toBe("a");
    expect(result.current.loadedAt).toBe(FIRST);
    expect(result.current.loading).toBe(false);
  });

  it("stays null when the first read fails, since there is no good read to date", async () => {
    const { result } = renderHook(() =>
      useLoad(async () => {
        throw new Error("down");
      }, "k"),
    );
    await flush();
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.data).toBeNull();
    expect(result.current.loadedAt).toBeNull();
  });

  it("keeps the data and its time when a later read fails, so a screen can say when it was last good and never pass it off as new", async () => {
    vi.setSystemTime(FIRST);
    let down = false;
    const { result } = renderHook(() =>
      useLoad(async () => {
        if (down) throw new Error("down");
        return "a";
      }, "k"),
    );
    await flush();
    expect(result.current.data).toBe("a");
    expect(result.current.loadedAt).toBe(FIRST);

    vi.setSystemTime(LATER);
    down = true;
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.data).toBe("a");
    expect(result.current.loadedAt).toBe(FIRST);
    expect(result.current.loading).toBe(false);
  });

  it("moves to the new time, and drops the error, when a read after a failure is good", async () => {
    vi.setSystemTime(FIRST);
    let down = true;
    const { result } = renderHook(() =>
      useLoad(async () => {
        if (down) throw new Error("down");
        return "b";
      }, "k"),
    );
    await flush();
    expect(result.current.error).toBeInstanceOf(Error);
    vi.setSystemTime(LATER);
    down = false;
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.data).toBe("b");
    expect(result.current.error).toBeNull();
    expect(result.current.loadedAt).toBe(LATER);
  });

  it("starts again from null for a new key, so one shop's time is never shown under another shop's name", async () => {
    const held = deferred<string>();
    const { result, rerender } = renderHook(({ id }) => useLoad(() => (id === "b" ? held.promise : Promise.resolve(id)), id), {
      initialProps: { id: "a" },
    });
    await flush();
    expect(result.current.loadedAt).not.toBeNull();
    rerender({ id: "b" });
    expect(result.current.data).toBeNull();
    expect(result.current.loadedAt).toBeNull();
    expect(result.current.loading).toBe(true);
    await act(async () => {
      held.resolve("b");
    });
    expect(result.current.data).toBe("b");
    expect(result.current.loadedAt).not.toBeNull();
  });

  it("loads nothing for a null load, and says it is not loading", () => {
    const { result } = renderHook(() => useLoad<string>(null, "k"));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toBeNull();
    expect(result.current.loadedAt).toBeNull();
  });
});

describe("useLoad's hold, for a page that says it is frozen", () => {
  it("starts no read while held, and reads once when the hold ends", async () => {
    const load = vi.fn(async () => "a");
    const { result, rerender } = renderHook(({ hold }) => useLoad(load, "k", { hold }), { initialProps: { hold: true } });
    await act(async () => {});
    expect(load).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
    rerender({ hold: false });
    await flush();
    expect(result.current.data).toBe("a");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("drops the answer of a read that was on its way when the hold began, keeps what it had, and reads again on release", async () => {
    const slow = deferred<string>();
    const reads: Promise<string>[] = [Promise.resolve("old")];
    const load = vi.fn(() => reads.shift() ?? Promise.resolve("unexpected"));
    const { result, rerender } = renderHook(({ hold }) => useLoad(load, "k", { hold }), { initialProps: { hold: false } });
    await flush();
    expect(result.current.data).toBe("old");
    const readAt = result.current.loadedAt;

    reads.push(slow.promise);
    act(() => result.current.reload());
    rerender({ hold: true });
    await act(async () => {
      slow.resolve("too late");
    });
    expect(result.current.data).toBe("old");
    expect(result.current.loadedAt).toBe(readAt);

    reads.push(Promise.resolve("caught up"));
    rerender({ hold: false });
    await flush();
    expect(result.current.data).toBe("caught up");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("drops a failure that arrives while held, so a frozen page does not grow an error", async () => {
    const slow = deferred<string>();
    const reads: Promise<string>[] = [Promise.resolve("old")];
    const load = vi.fn(() => reads.shift() ?? Promise.resolve("caught up"));
    const { result, rerender } = renderHook(({ hold }) => useLoad(load, "k", { hold }), { initialProps: { hold: false } });
    await flush();
    expect(result.current.data).toBe("old");

    reads.push(slow.promise);
    act(() => result.current.reload());
    rerender({ hold: true });
    await act(async () => {
      slow.reject(new Error("offline"));
    });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe("old");

    rerender({ hold: false });
    await flush();
    expect(result.current.data).toBe("caught up");
    expect(result.current.error).toBeNull();
  });

  it("does not read again on release when it was never held, and a reload pressed while held is read on release", async () => {
    const load = vi.fn(async () => "a");
    const { result, rerender } = renderHook(({ hold }) => useLoad(load, "k", { hold }), { initialProps: { hold: false } });
    await flush();
    expect(result.current.data).toBe("a");
    rerender({ hold: false });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);

    rerender({ hold: true });
    act(() => result.current.reload());
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    rerender({ hold: false });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("useLoad's reads, how many have come back", () => {
  it("counts a read that came back well and one that failed, even when the second says what the first did", async () => {
    // The same answer twice, and the same failure twice: `data` and `error` cannot tell a screen that a second read has answered.
    const sameFailure = new Error("down");
    let calls = 0;
    const { result } = renderHook(() =>
      useLoad(async () => {
        calls += 1;
        if (calls > 2) throw sameFailure;
        return "a";
      }, "k"),
    );
    expect(result.current.reads).toBe(0);
    await flush();
    expect(result.current.reads).toBe(1);
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.reads).toBe(2);
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.reads).toBe(3);
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.reads).toBe(4);
    expect(result.current.error).toBe(sameFailure);
  });

  it("does not count a read that was dropped for a newer one, or one that came back while held", async () => {
    const slow = deferred<string>();
    const reads = [slow.promise, Promise.resolve("b")];
    const { result, rerender } = renderHook(({ hold }) => useLoad(() => reads.shift() ?? Promise.resolve("c"), "k", { hold }), {
      initialProps: { hold: false },
    });
    // A newer read begins before the first has answered, and the first's answer is dropped: one read has come back, not two.
    await act(async () => {
      result.current.reload();
    });
    expect(result.current.reads).toBe(1);
    await act(async () => {
      slow.resolve("a");
    });
    expect(result.current.reads).toBe(1);
    expect(result.current.data).toBe("b");
    // Held, the hook asks for nothing, and what is not asked for is not counted.
    rerender({ hold: true });
    act(() => result.current.reload());
    expect(result.current.reads).toBe(1);
  });

  it("starts again from zero for a new key", async () => {
    const { result, rerender } = renderHook(({ key }) => useLoad(async () => key, key), { initialProps: { key: "k1" } });
    await flush();
    expect(result.current.reads).toBe(1);
    rerender({ key: "k2" });
    expect(result.current.reads).toBe(0);
    await flush();
    expect(result.current.reads).toBe(1);
  });
});
