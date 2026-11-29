import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortFeed, readPortRows, TauriPortHost, type PortHost } from "./ports";
import { createPortHintReader, portHints } from "./portHints";
import { POLL_MS } from "./feed";
import type { PortRow } from "./portTypes";

const row = (over: Partial<PortRow> = {}): PortRow => ({ kind: "preview", session: 1, folder: "/lanes/shop/a", ports: [3000], config: null, url: "http://localhost:3000/", ...over });
const flush = async () => { for (let n = 0; n < 12; n++) await Promise.resolve(); };
afterEach(() => vi.useRealTimers());

it("asks the shell with no page-selected pid, port or folder", async () => {
  const invoke = vi.fn(async () => [row()]);
  class Host extends TauriPortHost { protected async core() { return { invoke } as unknown as Awaited<ReturnType<TauriPortHost["core"]>>; } }
  expect(await new Host().read()).toEqual([row()]);
  expect(invoke.mock.calls).toEqual([["lane_ports"]]);
});
it("refuses invalid listeners and a frame address not derived from a preview's own ports", () => {
  expect(readPortRows([row({ ports: [1.5] }), row({ ports: [0] }), row({ ports: [65536] })])).toEqual([]);
  expect(readPortRows([row({ kind: "chat" }), row({ url: "http://localhost:9000/" })]).map(r => r.url)).toEqual([null, null]);
});
describe("visible lane rows share a single feed", () => {
  it("reads at once and every running cadence, stops at the last reader, and ignores hidden hints", async () => {
    vi.useFakeTimers();
    let visible = true;
    const read = vi.fn(async () => [row()]);
    const feed = createPortFeed({ read }, { visible: () => visible });
    await feed.refresh();
    expect(read).toHaveBeenCalledTimes(0);
    const a = feed.start(), b = feed.start();
    await flush();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(read).toHaveBeenCalledTimes(2);
    visible = false;
    await feed.refresh();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
    visible = true;
    await feed.refresh();
    expect(read).toHaveBeenCalledTimes(3);
    a(); b();
    await feed.refresh();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(read).toHaveBeenCalledTimes(3);
    expect(feed.getState()).toEqual([]);
  });
  it("re-reads immediately on a Local line without waiting for the cadence, but not after unmount", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => []);
    const feed = createPortFeed({ read });
    const end = feed.start(); await flush();
    const output = createPortHintReader(() => portHints.emit());
    output("Local: http://localhost:3000/\n"); await flush();
    expect(read).toHaveBeenCalledTimes(2);
    end();
    output("Local: http://localhost:3001/\n"); await flush();
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("coalesces a flood during a read into one immediate follow-up", async () => {
    vi.useFakeTimers();
    let resolve!: (value: PortRow[]) => void;
    const read = vi.fn<PortHost["read"]>().mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValue([row()]);
    const feed = createPortFeed({ read });
    const end = feed.start();
    for (let n = 0; n < 100; n++) void feed.refresh();
    expect(read).toHaveBeenCalledTimes(1);
    resolve([]);
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(feed.getState()).toEqual([row()]);
    end();
  });
  it("drops a stale answer after the last reader leaves and resumes with a new read", async () => {
    vi.useFakeTimers();
    let resolve!: (value: PortRow[]) => void;
    const read = vi.fn<PortHost["read"]>().mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValue([]);
    const receive = vi.fn();
    const feed = createPortFeed({ read }, {}, receive);
    const a = feed.start(); a();
    const b = feed.start();
    resolve([row()]);
    await flush();
    expect(feed.getState()).toEqual([]);
    expect(receive.mock.calls.flat()).not.toContainEqual([row()]);
    expect(read).toHaveBeenCalledTimes(2);
    b();
  });
  it("removes stale listeners on a read failure and stops polling an unsupported shell", async () => {
    vi.useFakeTimers();
    const read = vi.fn<PortHost["read"]>().mockResolvedValueOnce([row()]).mockRejectedValueOnce(new Error("unreadable")).mockResolvedValue(null);
    const feed = createPortFeed({ read });
    const end = feed.start(); await flush();
    expect(feed.getState()).toHaveLength(1);
    await feed.refresh();
    expect(feed.getState()).toEqual([]);
    await feed.refresh();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(read).toHaveBeenCalledTimes(3);
    end();
  });
});
