// ⌘N starts a new chat with Manut, and a new coding session or terminal is ⌘⇧N on the Code page only (item 301). ChatGPT's ⌘⇧O starts a chat too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStore } from "../state/store";
import { closePalette } from "../palette/state";
import { closeKeySheet } from "../keysheet/state";
import { defaultKeys, forgetKeys } from "./keys";
import { onNewChat, resetNewChat } from "./newChat";
import { onOpenNewSessionMenu } from "../sessions/newMenu";

const { onShortcutKey, shortcutFor } = await import("./shortcuts");

const N = { key: "n", code: "KeyN" };
const O = { key: "o", code: "KeyO" };
const T = { key: "t", code: "KeyT" };
const press = (k: { key: string; code: string }, mods: { shift?: boolean; meta?: boolean } = {}, over: Record<string, unknown> = {}) => {
  const e = { ...k, metaKey: mods.meta ?? true, ctrlKey: false, altKey: false, shiftKey: !!mods.shift, repeat: false, target: null, defaultPrevented: false, preventDefault: vi.fn(), ...over };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
};

beforeEach(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  forgetKeys();
  resetNewChat();
  await getStore().actions.init();
  getStore().actions.firstRunEnd();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetKeys();
  resetNewChat();
});

describe("what the keys mean", () => {
  const ev = (k: { key: string; code: string }, shiftKey = false) => ({ ...k, metaKey: true, ctrlKey: false, altKey: false, shiftKey });
  it("⌘N and ⌘⇧O are a new chat, ⌘⇧N is a new session, and ⌘T is nothing", () => {
    expect(shortcutFor(ev(N), true)).toEqual({ kind: "new-chat" });
    expect(shortcutFor(ev(O, true), true)).toEqual({ kind: "new-chat" });
    expect(shortcutFor(ev(N, true), true)).toEqual({ kind: "new-session" });
    expect(shortcutFor(ev(T), true)).toBeNull();
  });
  it("is Ctrl elsewhere", () => {
    const ctrl = (k: { key: string; code: string }, shiftKey = false) => ({ ...k, metaKey: false, ctrlKey: true, altKey: false, shiftKey });
    expect(shortcutFor(ctrl(N), false)).toEqual({ kind: "new-chat" });
    expect(shortcutFor(ctrl(N, true), false)).toEqual({ kind: "new-session" });
  });
});

describe("⌘N and ⌘⇧O", () => {
  it("open Home and ask its box for the cursor, from any page", () => {
    const focus = vi.fn();
    onNewChat(focus);
    const a = getStore().actions;
    a.openPage("code");
    const e = press(N);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(getStore().getState().ui.view).toBe("home");
    expect(focus).toHaveBeenCalledOnce();
    a.openPage("history");
    press(O, { shift: true });
    expect(getStore().getState().ui.view).toBe("home");
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("on Home itself, only put the cursor back in the box", () => {
    const focus = vi.fn();
    onNewChat(focus);
    getStore().actions.openPage("home");
    press(N);
    expect(getStore().getState().ui.view).toBe("home");
    expect(focus).toHaveBeenCalledOnce();
  });

  it("wait for the box when Home is not drawn yet, and leave a held key's repeats alone", () => {
    getStore().actions.openPage("code");
    press(N);
    const focus = vi.fn();
    onNewChat(focus);
    expect(focus).toHaveBeenCalledOnce();
    const held = press(N, {}, { repeat: true });
    expect(held.preventDefault).not.toHaveBeenCalled();
  });
});

describe("⌘⇧N", () => {
  it("opens the + menu on the Code page", () => {
    const opened = vi.fn();
    const off = onOpenNewSessionMenu(opened);
    getStore().actions.openPage("code");
    const e = press(N, { shift: true });
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(opened).toHaveBeenCalledOnce();
    off();
  });

  it("does nothing anywhere else: the page is not changed and the key is left as it was", () => {
    const opened = vi.fn();
    const off = onOpenNewSessionMenu(opened);
    for (const page of ["home", "history", "team"] as const) {
      getStore().actions.openPage(page);
      const e = press(N, { shift: true });
      expect(e.preventDefault, page).not.toHaveBeenCalled();
      expect(getStore().getState().ui.view, page).toBe(page);
    }
    expect(opened).not.toHaveBeenCalled();
    off();
  });
});

describe("a saved key wins over a new default on the same chord (CodeRabbit, #438)", () => {
  const chordOf = (code: string, shift: boolean) => ({ meta: true, ctrl: false, alt: false, shift, code });
  const ev = (k: { key: string; code: string }, shift: boolean) => ({ ...k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: shift });

  it("a Find saved on ⌘⇧N runs Find, not New session", () => {
    const keys = { ...defaultKeys(true), find: [chordOf("KeyN", true)] };
    expect(shortcutFor(ev(N, true), true, keys)).toEqual({ kind: "find" });
    // the default alone still opens the session menu
    expect(shortcutFor(ev(N, true), true, defaultKeys(true))).toEqual({ kind: "new-session" });
  });

  it("a Stop saved on ⌘⇧O stops, instead of starting a new chat", () => {
    const keys = { ...defaultKeys(true), stop: [chordOf("KeyO", true)] };
    expect(shortcutFor(ev(O, true), true, keys)).toEqual({ kind: "stop" });
    expect(shortcutFor(ev(O, true), true, defaultKeys(true))).toEqual({ kind: "new-chat" });
  });

  it("a New session saved on ⌘N keeps ⌘N, and New chat keeps its other default, ⌘⇧O", () => {
    const keys = { ...defaultKeys(true), "new-session": [chordOf("KeyN", false)] };
    expect(shortcutFor(ev(N, false), true, keys)).toEqual({ kind: "new-session" });
    expect(shortcutFor(ev(O, true), true, keys)).toEqual({ kind: "new-chat" });
  });
});
