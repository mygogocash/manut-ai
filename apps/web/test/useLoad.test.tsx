import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLoad } from "../src/ops/useLoad";
import { deferred } from "./helpers";

const FIRST = Date.parse("2026-12-04T07:02:00Z");
const LATER = Date.parse("2026-12-04T07:09:00Z");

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
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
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
    await waitFor(() => expect(result.current.data).toBe("a"));
    expect(result.current.loadedAt).toBe(FIRST);

    vi.setSystemTime(LATER);
    down = true;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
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
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    vi.setSystemTime(LATER);
    down = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toBe("b"));
    expect(result.current.error).toBeNull();
    expect(result.current.loadedAt).toBe(LATER);
  });

  it("starts again from null for a new key, so one shop's time is never shown under another shop's name", async () => {
    const held = deferred<string>();
    const { result, rerender } = renderHook(({ id }) => useLoad(() => (id === "b" ? held.promise : Promise.resolve(id)), id), {
      initialProps: { id: "a" },
    });
    await waitFor(() => expect(result.current.loadedAt).not.toBeNull());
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
