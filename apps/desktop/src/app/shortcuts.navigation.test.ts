import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore } from "../state/store";
import { closePalette, openPalette } from "../palette/state";
import { closeKeySheet, openKeySheet } from "../keysheet/state";
import { defaultKeys, forgetKeys, setKeysRecording } from "./keys";
import { onShortcutKey, shortcutFor } from "./shortcuts";

const inside = (kept: string) => ({ closest: (selector: string) => selector.split(/,\s*/).includes(kept) ? {} : null });
const press = (mac: boolean, step: -1 | 1, target: unknown = null, extra: Partial<KeyboardEvent> = {}) => {
  const e = {
    key: step === -1 ? "[" : "]", code: step === -1 ? "BracketLeft" : "BracketRight",
    metaKey: mac, ctrlKey: !mac, altKey: false, shiftKey: false, target,
    defaultPrevented: false, preventDefault: vi.fn(), ...extra,
  };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
};

beforeEach(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  forgetKeys();
  await getStore().actions.init();
  getStore().actions.firstRunEnd();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
});
afterEach(() => {
  setKeysRecording(false);
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
  vi.unstubAllGlobals();
  forgetKeys();
});

for (const mac of [true, false]) describe(`history keys (${mac ? "Mac" : "other"})`, () => {
  const ready = () => {
    vi.stubGlobal("navigator", { platform: mac ? "MacIntel" : "Win32" });
    const store = getStore();
    store.actions.openPage("home");
    store.actions.openPage("code");
    return store;
  };

  it("goes back and forward from the page", () => {
    const store = ready();
    expect(press(mac, -1).preventDefault).toHaveBeenCalledOnce();
    expect(store.getState().ui.view).toBe("home");
    press(mac, 1);
    expect(store.getState().ui.view).toBe("code");
  });

  it.each(["input", "textarea", "select", '[contenteditable]:not([contenteditable="false"])', "[role=textbox]", ".xterm", ".tfind", "[data-own-find]", "[role=dialog]", "[role=menu]", "[role=listbox]"])("leaves both keys to %s, without preventing their meaning", (kept) => {
    const store = ready();
    for (const step of [-1, 1] as const) {
      expect(press(mac, step, inside(kept)).preventDefault).not.toHaveBeenCalled();
      expect(store.getState().ui.view).toBe("code");
    }
    press(mac, -1);
    expect(store.getState().ui.view).toBe("home");
  });

  it("does nothing for a claimed key, composition, recording, the palette or the key sheet", () => {
    const store = ready();
    const before = store.getState();
    press(mac, -1, null, { defaultPrevented: true });
    press(mac, -1, null, { isComposing: true });
    setKeysRecording(true);
    press(mac, -1);
    setKeysRecording(false);
    openPalette(null);
    press(mac, -1);
    closePalette({ restore: false });
    openKeySheet(null);
    press(mac, -1);
    closeKeySheet({ restore: false });
    expect(store.getState()).toBe(before);
  });

  it("keeps a pre-existing key choice ahead of the new default", () => {
    const keys = { ...defaultKeys(mac), details: defaultKeys(mac)["nav-back"] };
    expect(shortcutFor({ key: "[", code: "BracketLeft", metaKey: mac, ctrlKey: !mac, altKey: false, shiftKey: false }, mac, keys)).toEqual({ kind: "details" });
  });
});
