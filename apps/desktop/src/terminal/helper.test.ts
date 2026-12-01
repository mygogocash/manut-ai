// The terminal helper as the page reads it (helper.ts, item 153i; docs/terminal-daemon.md, rules S9 and S12). The page is given a
// read-only status and takes one press that names a count; nothing here ends a terminal by itself.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HELPER_OFF, HelperStore, cleanHelper, cleanStop, degradedWithSessions, helperStore, resetHelper, type HelperShell, type HelperStatus, type StopResult } from "./helper";

const DEGRADED: HelperStatus = { enabled: true, state: "running", version: "0.1.1", sessions: 3, health: "degraded" };

function fixture(status: HelperStatus = DEGRADED, stopped: StopResult = { result: "stopped", ended: 3 }) {
  let current = status;
  const shell: HelperShell = {
    read: vi.fn(async () => current),
    stop: vi.fn(async () => {
      if (stopped.result === "stopped") current = { ...HELPER_OFF, enabled: true, state: "not_running" };
      return stopped;
    }),
  };
  return { shell, store: new HelperStore(shell) };
}

describe("what the shell says is read as the type says it", () => {
  it("reads anything that is not a status as a helper that is not there", () => {
    for (const junk of [null, undefined, 3, "on", [], [DEGRADED]]) expect(cleanHelper(junk)).toEqual(HELPER_OFF);
  });
  it("keeps a good status and drops what it does not know", () => {
    expect(cleanHelper({ ...DEGRADED, path: "/Users/x/.manut/term-daemon/daemon.sock", key: "00" })).toEqual(DEGRADED);
    expect(cleanHelper({ ...DEGRADED, state: "weird", health: "sick" })).toEqual({ ...DEGRADED, state: "off", health: "unknown" });
    expect(cleanHelper({ ...DEGRADED, enabled: "yes" }).enabled).toBe(false);
  });
  it("takes only whole, small counts", () => {
    for (const sessions of [-1, 1.5, Number.NaN, 1e9, "3", null]) expect(cleanHelper({ ...DEGRADED, sessions }).sessions).toBe(0);
    expect(cleanHelper({ ...DEGRADED, sessions: 0 }).sessions).toBe(0);
    expect(cleanHelper({ ...DEGRADED, version: "x".repeat(200) }).version).toBeNull();
  });
  it("reads a press's answer, and anything else as no helper", () => {
    expect(cleanStop({ result: "stopped", ended: 3 })).toEqual({ result: "stopped", ended: 3 });
    expect(cleanStop({ result: "count_changed", now: 4 })).toEqual({ result: "count_changed", now: 4 });
    expect(cleanStop({ result: "still_running", left: 1 })).toEqual({ result: "still_running", left: 1 });
    for (const junk of [null, 7, { result: "ended" }, { ended: 3 }, []]) expect(cleanStop(junk)).toEqual({ result: "no_helper" });
  });
});

describe("the card is for a degraded helper that keeps terminals", () => {
  it("asks nothing of a helper that is off, healthy, unknown or empty", () => {
    expect(degradedWithSessions(DEGRADED)).toBe(true);
    for (const change of [{ enabled: false }, { health: "healthy" as const }, { health: "unknown" as const }, { sessions: 0 }]) {
      expect(degradedWithSessions({ ...DEGRADED, ...change })).toBe(false);
    }
    expect(degradedWithSessions(HELPER_OFF)).toBe(false);
  });
});

describe("the store", () => {
  it("reads the status, and keeps the last reading when a read fails", async () => {
    const { store, shell } = fixture();
    await store.load();
    expect(store.snapshot().status).toEqual(DEGRADED);
    vi.mocked(shell.read).mockRejectedValueOnce(new Error("no helper"));
    await store.load();
    expect(store.snapshot().status).toEqual(DEGRADED);
  });

  it("presses with the number the card showed, and reads again", async () => {
    const { store, shell } = fixture();
    await store.load();
    await store.restart(3);
    expect(shell.stop).toHaveBeenCalledExactlyOnceWith(3);
    expect(store.snapshot()).toMatchObject({ busy: false, note: { kind: "stopped", ended: 3 }, status: { enabled: true, state: "not_running", sessions: 0 } });
  });

  it("says what a press found when the number had changed, and ends nothing it was not asked to", async () => {
    const { store, shell } = fixture(DEGRADED, { result: "count_changed", now: 4 });
    await store.load();
    await store.restart(3);
    expect(store.snapshot().note).toEqual({ kind: "count_changed", now: 4 });
    expect(store.snapshot().status).toEqual(DEGRADED);
    expect(shell.stop).toHaveBeenCalledOnce();
  });

  it("says when some did not end in time, and when there was no helper or the call failed", async () => {
    const left = fixture(DEGRADED, { result: "still_running", left: 1 });
    await left.store.restart(3);
    expect(left.store.snapshot().note).toEqual({ kind: "still_running", left: 1 });
    const none = fixture(DEGRADED, { result: "no_helper" });
    await none.store.restart(3);
    expect(none.store.snapshot().note).toEqual({ kind: "failed" });
    const broken = fixture();
    vi.mocked(broken.shell.stop).mockRejectedValueOnce(new Error("refused"));
    await broken.store.restart(3);
    expect(broken.store.snapshot()).toMatchObject({ busy: false, note: { kind: "failed" } });
  });

  it("takes one press at a time", async () => {
    const { store, shell } = fixture();
    let finish!: (r: StopResult) => void;
    vi.mocked(shell.stop).mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const first = store.restart(3);
    await store.restart(3);
    expect(shell.stop).toHaveBeenCalledOnce();
    expect(store.snapshot().busy).toBe(true);
    finish({ result: "stopped", ended: 3 });
    await first;
    expect(store.snapshot().busy).toBe(false);
  });

  it("after a press that found another number, the next press carries the helper's own count, so the button never sticks", async () => {
    // the status counts this app's own 3 terminals, the helper's list 1: the press is compared with the list, as the shell does
    let current = DEGRADED;
    const shell: HelperShell = {
      read: vi.fn(async () => current),
      stop: vi.fn(async (named: number): Promise<StopResult> => {
        if (named !== 1) return { result: "count_changed", now: 1 };
        current = { ...HELPER_OFF, enabled: true, state: "not_running" };
        return { result: "stopped", ended: 1 };
      }),
    };
    const store = new HelperStore(shell);
    await store.load();
    await store.restart(store.snapshot().named ?? store.snapshot().status.sessions);
    expect(store.snapshot()).toMatchObject({ named: 1, note: { kind: "count_changed", now: 1 } });
    await store.restart(store.snapshot().named ?? store.snapshot().status.sessions);
    expect(shell.stop).toHaveBeenLastCalledWith(1);
    expect(store.snapshot()).toMatchObject({ named: null, note: { kind: "stopped", ended: 1 } });
  });

  it("clears the note when the card leaves", async () => {
    const { store } = fixture(DEGRADED, { result: "count_changed", now: 4 });
    await store.restart(3);
    store.clearNote();
    expect(store.snapshot().note).toBeNull();
  });
});

describe("the browser stand-in answers as the shell does", () => {
  afterEach(() => vi.unstubAllGlobals());
  function page(mock: Partial<HelperStatus> | null) {
    const data: Record<string, string> = mock ? { "manut.mock.helper": JSON.stringify(mock) } : {};
    const window = {} as { __manutHelperCalls?: number[] };
    vi.stubGlobal("window", window);
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => void (data[k] = v) });
    resetHelper();
    return { data, window };
  }

  it("is off until a spec turns it on", async () => {
    page(null);
    await helperStore().load();
    expect(helperStore().snapshot().status).toEqual(HELPER_OFF);
  });

  it("ends the helper's terminals only when the named count is the real one, and records each press", async () => {
    const { window, data } = page(DEGRADED);
    const store = helperStore();
    await store.load();
    expect(store.snapshot().status).toEqual(DEGRADED);
    await store.restart(2);
    expect(store.snapshot().note).toEqual({ kind: "count_changed", now: 3 });
    expect(JSON.parse(data["manut.mock.helper"]).sessions).toBe(3);
    await store.restart(3);
    expect(store.snapshot().note).toEqual({ kind: "stopped", ended: 3 });
    expect(store.snapshot().status).toMatchObject({ state: "not_running", sessions: 0, health: "unknown" });
    expect(window.__manutHelperCalls).toEqual([2, 3]);
  });

  it("compares a press with its helper's own count, not with the number the card shows", async () => {
    const { window } = page({ ...DEGRADED, running: 1 } as Partial<HelperStatus>);
    const store = helperStore();
    await store.load();
    await store.restart(3);
    expect(store.snapshot()).toMatchObject({ named: 1, note: { kind: "count_changed", now: 1 } });
    await store.restart(store.snapshot().named!);
    expect(store.snapshot().note).toEqual({ kind: "stopped", ended: 1 });
    expect(window.__manutHelperCalls).toEqual([3, 1]);
  });
});
