// The key that opens the second window (item 163n, keys.ts `open-window`): it has none by default, and a chord the person set for it acts
// only while the second window's switch is on (windows/secondWindowSetting.ts). With the switch off the press is left as it was, for
// whatever else would take it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore } from "../state/store";
import { closePalette } from "../palette/state";
import { closeKeySheet } from "../keysheet/state";
import { forgetKeys, setKeys, type Chord } from "./keys";
import { forgetSecondWindowSetting, setSecondWindowOn } from "../windows/secondWindowSetting";

const asked = vi.fn();
vi.mock("../windows/openInWindow", () => ({ openFromKey: (...a: unknown[]) => asked(...a) }));

const { onShortcutKey } = await import("./shortcuts");

const CHORD: Chord = { meta: true, ctrl: false, alt: false, shift: true, code: "KeyU" };
const press = (target: unknown = null) => {
  const e = { key: "u", code: "KeyU", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, repeat: false, target, defaultPrevented: false, preventDefault: vi.fn() };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
};

beforeEach(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  forgetKeys();
  forgetSecondWindowSetting();
  asked.mockClear();
  await getStore().actions.init();
  getStore().actions.firstRunEnd();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
  expect(setKeys("open-window", [CHORD], true)).toEqual({ ok: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetKeys();
  forgetSecondWindowSetting();
});

describe("the person's key for Open in its own window", () => {
  it("does nothing while the switch is off, and leaves the press for whatever else takes it", async () => {
    const e = press();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it("opens what has the keyboard once the switch is on, once per press and not for a held key's repeats", async () => {
    setSecondWindowOn(true);
    const target = { closest: () => null };
    const e = press(target);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    // the element that had the keyboard, and no lane in view (the page shown is not a lane's)
    expect(asked.mock.calls[0]).toEqual([target, null]);
    const held = { key: "u", code: "KeyU", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, repeat: true, target, defaultPrevented: false, preventDefault: vi.fn() };
    onShortcutKey(held as unknown as KeyboardEvent);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
