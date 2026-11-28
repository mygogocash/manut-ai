import { afterEach, describe, expect, it, vi } from "vitest";
import { MockResourceHost, RESOURCE_POLL_MS, createResourceFeed, readResources, usageText, TauriResourceHost } from "./resources";

const snapshot = { app: { memoryBytes: 256_000_000, cpuPercent: 12.5 }, sessions: [], commands: [] };
afterEach(() => vi.useRealTimers());

describe("machine readings while the panel shows", () => {
  it("reads only with readers, every two seconds, sharing one poll and stopping with the last reader", async () => {
    vi.useFakeTimers();
    const h = new MockResourceHost();
    const f = createResourceFeed(h);
    await f.refresh();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.calls).toEqual([]);
    const stop = f.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.calls).toEqual([true]);
    const stopB = f.start();
    expect(RESOURCE_POLL_MS).toBe(2_000);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(h.calls).toEqual([true, false, false]);
    stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.calls).toHaveLength(4);
    stopB();
    stopB();
    await f.refresh();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.calls).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does no reads while the window hides and resets the CPU pair when it shows or remounts", async () => {
    vi.useFakeTimers();
    let shown = false;
    const h = new MockResourceHost();
    const f = createResourceFeed(h, { visible: () => shown });
    const stop = f.start();
    await vi.advanceTimersByTimeAsync(6_000);
    await f.refresh();
    expect(h.calls).toEqual([]);
    shown = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.calls).toEqual([true]);
    shown = false;
    await vi.advanceTimersByTimeAsync(4_000);
    shown = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.calls).toEqual([true, true]);
    stop();
    const stopB = f.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.calls).toEqual([true, true, true]);
    stopB();
  });

  it("discards a late answer on unmount and leaves one timer after mounting again during a read", async () => {
    vi.useFakeTimers();
    const h = new MockResourceHost();
    let release: (s: typeof snapshot) => void = () => {};
    h.read = vi.fn(() => new Promise<typeof snapshot>((r) => { release = r; }));
    const f = createResourceFeed(h);
    const stop = f.start();
    void f.refresh();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(h.read).toHaveBeenCalledTimes(1);
    stop();
    const stopB = f.start();
    release(snapshot);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.getState()).toBeNull();
    expect(vi.getTimerCount()).toBe(1);
    h.read = vi.fn(async () => snapshot);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.getState()).toEqual(snapshot);
    expect(h.read).toHaveBeenCalledWith(true);
    stopB();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("marks a failed read unavailable, retries with a fresh pair, and stops on unsupported", async () => {
    vi.useFakeTimers();
    const read = vi.fn().mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error("read failed")).mockResolvedValueOnce(snapshot).mockResolvedValue(null);
    const f = createResourceFeed({ read });
    const heard = vi.fn();
    const off = f.subscribe(heard);
    const stop = f.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.getState()).toEqual(snapshot);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.getState()).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenLastCalledWith(true);
    expect(f.getState()).toEqual(snapshot);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(read).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
    expect(heard).toHaveBeenCalled();
    stop();
    off();
  });
});

describe("readings from the shell", () => {
  it("rejects invalid identities and numbers without inventing a zero reading", () => {
    const row = { kind: "pty", session: 1, folder: "/project", pid: 10, started: 1, usage: snapshot.app };
    expect(readResources({ ...snapshot, sessions: [row, { ...row, pid: 0 }, { ...row, kind: "other" }, { ...row, session: 1.5 }, null] }).sessions).toEqual([row]);
    for (const bad of [null, {}, { memoryBytes: -1, cpuPercent: 1 }, { memoryBytes: 1, cpuPercent: Infinity }, { memoryBytes: NaN, cpuPercent: null }]) {
      expect(readResources({ ...snapshot, app: bad }).app).toBeNull();
    }
    expect(readResources(null)).toEqual({ app: null, sessions: [], commands: [] });
    expect(readResources({ ...snapshot, app: { memoryBytes: 0, cpuPercent: null } }).app).toEqual({ memoryBytes: 0, cpuPercent: null });
  });

  it("uses only the named command and reset flag, passing on a real failure", async () => {
    const invoke = vi.fn().mockResolvedValue(snapshot);
    class Bridged extends TauriResourceHost { protected override async core() { return { invoke: invoke as never }; } }
    const h = new Bridged();
    expect(await h.read(true)).toEqual(snapshot);
    expect(invoke).toHaveBeenCalledWith("running_resources", { reset: true });
    invoke.mockRejectedValueOnce(new Error("unsupported"));
    expect(await h.read(false)).toBeNull();
    invoke.mockRejectedValueOnce(new Error("Command running_resources not found"));
    expect(await h.read(false)).toBeNull();
    invoke.mockRejectedValueOnce(new Error("could not read"));
    await expect(h.read(false)).rejects.toThrow("could not read");
  });

  it("writes memory in decimal units and CPU per core, and says when a reading is missing", () => {
    expect(usageText(snapshot.app)).toBe("CPU 12.5% · Memory 256.0 MB");
    expect(usageText({ memoryBytes: 1_500_000_000, cpuPercent: 175 })).toBe("CPU 175.0% · Memory 1.50 GB");
    expect(usageText({ memoryBytes: 1, cpuPercent: null })).toContain("CPU Measuring");
    expect(usageText(null)).toBe("CPU Unavailable · Memory Unavailable");
  });
});
