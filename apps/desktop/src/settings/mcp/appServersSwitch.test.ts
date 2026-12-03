// The switch that keeps "Manut AI's servers" hidden until slice b (docs/mcp-servers.md): off on a computer that never set it, off for
// anything kept under its key but the one value that turns it on, and kept on this computer once the owner turns it on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_SERVERS_KEY, appServersOn, forgetAppServersSetting, onAppServersChange, setAppServersOn } from "./appServersSwitch";

/** A page's storage, as a map, so what is kept under the key is read off it. */
function storage(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  return kept;
}

beforeEach(() => forgetAppServersSetting());
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAppServersSetting();
});

describe("the switch for Manut AI's servers", () => {
  it("is off on a computer that never set it", () => {
    storage();
    expect(appServersOn()).toBe(false);
  });

  it("is off for anything kept under its key but the one value that turns it on, and when storage cannot be read", () => {
    for (const value of ["true", "1", "ON", "yes", ""]) {
      storage({ [APP_SERVERS_KEY]: value });
      forgetAppServersSetting();
      expect(appServersOn(), value).toBe(false);
    }
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("no storage");
      },
    });
    forgetAppServersSetting();
    expect(appServersOn()).toBe(false);
  });

  it("is on once the owner turned it on, kept on this computer, and off again removes the key, telling who listens each time", () => {
    const kept = storage();
    const heard = vi.fn();
    const off = onAppServersChange(heard);
    setAppServersOn(true);
    expect(appServersOn()).toBe(true);
    expect(kept.get(APP_SERVERS_KEY)).toBe("on");
    // read again from storage, as the next start of the app reads it
    forgetAppServersSetting();
    expect(appServersOn()).toBe(true);
    setAppServersOn(false);
    expect(appServersOn()).toBe(false);
    expect(kept.has(APP_SERVERS_KEY)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(3);
    off();
  });

  it("holds the choice until the app closes when storage cannot be written", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {
        throw new Error("full");
      },
    });
    setAppServersOn(true);
    expect(appServersOn()).toBe(true);
    setAppServersOn(false);
    expect(appServersOn()).toBe(false);
  });
});
