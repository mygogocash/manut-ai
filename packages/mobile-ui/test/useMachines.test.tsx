// useMachines (item 335b) starts a list of Macs in the state the app is in: a phone that opens already in the background or
// offline must not start its Macs as if they were in view, and wait for an event that may never come (item 335d, answering a
// review on #501). The order is read by spying on the class, so no pairing record or secret is needed.
import { memoryVault, systemTimers, Machines, type MacBackend } from "@manut/machine-client";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMachines } from "../src";

function backend(): MacBackend {
  return {
    vault: memoryVault(),
    timers: systemTimers,
    now: () => Date.now(),
    passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: false, end: { why: "refused" } }),
  };
}

/** Sets what the browser says before the hook mounts, and fires no event. */
function browserSays(visibility: DocumentVisibilityState, onLine: boolean) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(onLine);
}

/** What the hook did to the list, in order, as it mounted. */
function mountLog(): string[] {
  const log: string[] = [];
  vi.spyOn(Machines.prototype, "setVisible").mockImplementation((v) => void log.push(`visible:${v}`));
  vi.spyOn(Machines.prototype, "setOnline").mockImplementation((v) => void log.push(`online:${v}`));
  vi.spyOn(Machines.prototype, "start").mockImplementation(async () => void log.push("start"));
  return log;
}

afterEach(() => vi.restoreAllMocks());

describe("useMachines", () => {
  it("gives a list made while the app is hidden and offline that state before it starts, with no event fired", () => {
    browserSays("hidden", false);
    const log = mountLog();
    const stable = backend();
    renderHook(() => useMachines(stable)).unmount();
    expect(log).toEqual(["visible:false", "online:false", "start"]);
  });

  it("starts a visible, online list as before", () => {
    browserSays("visible", true);
    const log = mountLog();
    const stable = backend();
    renderHook(() => useMachines(stable)).unmount();
    expect(log).toEqual(["visible:true", "online:true", "start"]);
  });
});

describe("useMachines sharing", () => {
  it("makes one list for every screen on a backend, and closes it only when the last one leaves", () => {
    browserSays("visible", true);
    const made: Machines[] = [];
    const real = Machines.prototype.dispose;
    vi.spyOn(Machines.prototype, "start").mockImplementation(async function (this: Machines) { made.push(this); });
    const disposed = vi.spyOn(Machines.prototype, "dispose").mockImplementation(function (this: Machines) { return real.call(this); });
    const stable = backend();
    const page = renderHook(() => useMachines(stable));
    const search = renderHook(() => useMachines(stable));
    expect(made).toHaveLength(1);
    expect(search.result.current).toBe(page.result.current);
    search.unmount();
    expect(disposed).not.toHaveBeenCalled();
    page.unmount();
    expect(disposed).toHaveBeenCalledTimes(1);
    // A screen opened after that makes a fresh list.
    renderHook(() => useMachines(stable)).unmount();
    expect(made).toHaveLength(2);
  });
});
