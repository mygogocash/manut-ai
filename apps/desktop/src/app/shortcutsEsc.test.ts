// Esc and a maximised side panel (the lead's review of item 99, 99c). A bare Esc takes the panel back to its own width whatever key
// Stop has been given, and a key the person gave Stop only stops. The store is a fake with an answer running on demand, so what a
// key did is read from the calls it made, on a Mac and off it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ panelMax: false, running: false, restore: vi.fn(), interrupt: vi.fn() }));
vi.mock("../state/store", () => ({
  getStore: () => ({
    getState: () => ({ ui: { firstRun: null, view: "chat", session: null, panelMax: h.panelMax, panelOpen: true }, selectedBot: "kami", chats: { kami: { turn: h.running ? { id: "turn-1" } : null } } }),
    actions: { setPanelMax: h.restore, interrupt: h.interrupt },
  }),
}));
import { onShortcutKey } from "./shortcuts";
import { forgetKeys, resetKeys, setKeys, setKeysRecording, type Chord } from "./keys";
import { closePalette, openPalette } from "../palette/state";
import { closeKeySheet, openKeySheet } from "../keysheet/state";

const PLATFORMS = [
  { name: "macOS", platform: "MacIntel", mac: true },
  { name: "Windows", platform: "Win32", mac: false },
];
/** Stop's key in these tests: ⌘\ on a Mac, Ctrl+\ elsewhere. */
const moved = (mac: boolean): Chord => ({ meta: mac, ctrl: !mac, alt: false, shift: false, code: "Backslash" });
const movedPress = (mac: boolean) => ({ key: "\\", code: "Backslash", metaKey: mac, ctrlKey: !mac });
/** A keydown that nothing has handled yet, at `target` (none: the page itself). */
const press = (over: Record<string, unknown> = {}, target: unknown = null) => {
  const e = new Event("keydown", { cancelable: true });
  Object.assign(e, { key: "Escape", code: "Escape", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...over });
  Object.defineProperty(e, "target", { value: target });
  return e as KeyboardEvent;
};
const inside = (...kept: string[]) => ({ closest: (sel: string) => (sel.split(/\s*,\s*/).some((s) => kept.includes(s)) ? {} : null) });

beforeEach(() => {
  h.panelMax = false;
  h.running = false;
  h.restore.mockReset();
  h.interrupt.mockReset();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
  setKeysRecording(false);
  resetKeys();
  forgetKeys();
});

describe.each(PLATFORMS)("on $name", ({ platform, mac }) => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { platform });
    forgetKeys();
    resetKeys();
  });

  it("with Stop on Esc, as it begins: Esc takes a maximised panel back first, and stops the answer on the next press", () => {
    h.panelMax = true;
    h.running = true;
    const first = press();
    onShortcutKey(first);
    expect(first.defaultPrevented).toBe(true);
    expect(h.restore).toHaveBeenCalledWith(false);
    expect(h.interrupt).not.toHaveBeenCalled();
    h.panelMax = false;
    const second = press();
    onShortcutKey(second);
    expect(second.defaultPrevented).toBe(true);
    expect(h.interrupt).toHaveBeenCalledTimes(1);
  });

  it("with Stop on another key: Esc still takes a maximised panel back, and does not stop the answer", () => {
    expect(setKeys("stop", [moved(mac)], mac)).toEqual({ ok: true });
    h.panelMax = true;
    h.running = true;
    const e = press();
    onShortcutKey(e);
    expect(e.defaultPrevented).toBe(true);
    expect(h.restore).toHaveBeenCalledWith(false);
    expect(h.interrupt).not.toHaveBeenCalled();
  });

  it("with Stop on another key and the panel at its own width: Esc does nothing and is left to whatever else wants it", () => {
    expect(setKeys("stop", [moved(mac)], mac)).toEqual({ ok: true });
    h.running = true;
    const e = press();
    onShortcutKey(e);
    expect(e.defaultPrevented).toBe(false);
    expect(h.restore).not.toHaveBeenCalled();
    expect(h.interrupt).not.toHaveBeenCalled();
  });

  it("the key Stop moved to only stops: it does not take a maximised panel back, and stops the answer at once", () => {
    expect(setKeys("stop", [moved(mac)], mac)).toEqual({ ok: true });
    h.panelMax = true;
    h.running = true;
    const e = press(movedPress(mac));
    onShortcutKey(e);
    expect(e.defaultPrevented).toBe(true);
    expect(h.interrupt).toHaveBeenCalledTimes(1);
    expect(h.restore).not.toHaveBeenCalled();
  });

  it("Stop with no key at all: Esc takes a maximised panel back and nothing stops an answer", () => {
    expect(setKeys("stop", [], mac)).toEqual({ ok: true });
    h.panelMax = true;
    h.running = true;
    const e = press();
    onShortcutKey(e);
    expect(h.restore).toHaveBeenCalledWith(false);
    h.panelMax = false;
    onShortcutKey(press());
    expect(h.interrupt).not.toHaveBeenCalled();
  });

  it("leaves Esc to whatever has it first, as when Stop is on Esc: a field, dialog, menu or list, the terminal panel, a key already handled, the palette, the key sheet, an input method, or Esc with a modifier", () => {
    expect(setKeys("stop", [moved(mac)], mac)).toEqual({ ok: true });
    h.panelMax = true;
    h.running = true;
    for (const own of ["input", "[role=dialog]", "[role=menu]", "[role=listbox]", ".termpanel"]) {
      const e = press({}, inside(own));
      onShortcutKey(e);
      expect(e.defaultPrevented, own).toBe(false);
    }
    const handled = press();
    handled.preventDefault();
    onShortcutKey(handled);
    openPalette(null);
    onShortcutKey(press());
    closePalette({ restore: false });
    openKeySheet(null);
    onShortcutKey(press());
    closeKeySheet({ restore: false });
    onShortcutKey(press({ isComposing: true }));
    for (const m of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) onShortcutKey(press(m));
    setKeysRecording(true);
    onShortcutKey(press());
    setKeysRecording(false);
    expect(h.restore).not.toHaveBeenCalled();
    expect(h.interrupt).not.toHaveBeenCalled();
  });
});
