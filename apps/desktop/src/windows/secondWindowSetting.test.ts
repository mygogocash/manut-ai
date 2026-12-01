// The second window's switch (item 163n): off by default, so nothing a person sees changes until the owner turns it on, and every place
// that would open the window reads it. These read the switch itself and the lists that hide the key's row while it is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultKeys, KEY_ACTIONS } from "../app/keys";
import { listedKeyActions, sheetGroups } from "../app/keyList";
import { forgetSecondWindowSetting, onSecondWindowChange, SECOND_WINDOW_KEY, secondWindowOn, setSecondWindowOn } from "./secondWindowSetting";

/** A page's storage, as a map, so what is kept under the key is read off it. */
function storage(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  vi.stubGlobal("localStorage", store);
  return kept;
}

beforeEach(() => forgetSecondWindowSetting());
afterEach(() => {
  vi.unstubAllGlobals();
  forgetSecondWindowSetting();
});

describe("the second window's switch", () => {
  it("is off on a computer that never set it", () => {
    storage();
    expect(secondWindowOn()).toBe(false);
  });

  it("is off for anything kept under its key but the one value that turns it on, and when storage cannot be read", () => {
    for (const value of ["true", "1", "ON", "yes", ""]) {
      storage({ [SECOND_WINDOW_KEY]: value });
      forgetSecondWindowSetting();
      expect(secondWindowOn(), value).toBe(false);
    }
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("no storage"); } });
    forgetSecondWindowSetting();
    expect(secondWindowOn()).toBe(false);
  });

  it("is on once the owner turned it on, kept on this computer, and off again removes the key, telling who listens each time", () => {
    const kept = storage();
    const heard = vi.fn();
    const off = onSecondWindowChange(heard);
    setSecondWindowOn(true);
    expect(secondWindowOn()).toBe(true);
    expect(kept.get(SECOND_WINDOW_KEY)).toBe("on");
    // read again from storage, as the next start of the app reads it
    forgetSecondWindowSetting();
    expect(secondWindowOn()).toBe(true);
    setSecondWindowOn(false);
    expect(secondWindowOn()).toBe(false);
    expect(kept.has(SECOND_WINDOW_KEY)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(3);
    off();
  });
});

describe("the key that opens the window", () => {
  it("has no key by default on any system", () => {
    expect(defaultKeys(true)["open-window"]).toEqual([]);
    expect(defaultKeys(false)["open-window"]).toEqual([]);
  });

  it("is not listed while the switch is off, in Settings' Keyboard rows, its search or the key sheet, and is listed once it is on", () => {
    storage();
    expect(listedKeyActions()).toEqual(KEY_ACTIONS.filter((a) => a !== "open-window"));
    const sheet = () => sheetGroups(defaultKeys(true), true).flatMap((g) => g.rows.map((r) => r.action));
    expect(sheet()).not.toContain("open-window");
    setSecondWindowOn(true);
    expect(listedKeyActions()).toEqual(KEY_ACTIONS);
    const panels = sheetGroups(defaultKeys(true), true).find((g) => g.group === "panels")!;
    expect(panels.rows.find((r) => r.action === "open-window")).toMatchObject({ label: "Open in its own window", keys: [] });
  });
});
