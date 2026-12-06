// @vitest-environment jsdom
// The keys of the app that close the Settings window, or go from it to another place, save a name that was typed into a field of it and
// not yet saved (item 326, CodeRabbit on #478). The window's own ways out do that (its ✕, a press outside it and Esc: SettingsWindow.tsx,
// AppearanceSaves.test.tsx); a key of the app is not the window's, and the window takes its field away without the field being left, which
// no browser reports for a removed element. Here the real key handler runs on the real store, with the real window and the real page
// drawn as App.tsx draws them: while the store's view is Settings, and gone when it is not.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { closeKeySheet, keySheetOpen } from "../keysheet/state";
import { closePalette, paletteOpen } from "../palette/state";
import { Appearance } from "../settings/Appearance";
import { SettingsWindow } from "../settings/window/SettingsWindow";
import { getStore, useStore } from "../state/store";
import { reloadThemes, themeById } from "../theme/library";
import type { UserTheme } from "../theme/themes";
import { forgetKeys } from "./keys";
import { isMac, onShortcutKey } from "./shortcuts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const harbor: UserTheme = { id: "mine-harbor01", name: "Harbor Night", from: "vscode", dark: { "--main": "#1b2330", "--aui-ink": "#d8dee9", "--side": "#161d28" } };

/** What App.tsx draws for Settings: the window over the app while the store's view is Settings, and nothing of it otherwise. */
function Host() {
  const s = useStore();
  return s.ui.view === "settings" ? (
    <SettingsWindow onClose={() => s.closeSettings()}>
      <Appearance />
    </SettingsWindow>
  ) : (
    <p data-testid="behind">the app</p>
  );
}

describe("the keys that leave the Settings window, with a name typed in a field of it", () => {
  const store = getStore();
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const field = () => q("theme-name") as HTMLInputElement;
  const view = () => store.getState().ui.view;
  /** The name that the copy on this computer holds, which is what the next start reads. */
  const stored = () => (JSON.parse(localStorage.getItem("manut.themes")!) as { themes: UserTheme[] }).themes.find((th) => th.id === harbor.id)?.name;
  /** Type into the field the way a person does: React reads the value the browser holds, so it is set through the browser's own setter. */
  const type = (value: string) =>
    act(() => {
      field().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  /** A key goes to the element that holds the keyboard (the page's body when none does) and on up to the window, as in a browser. */
  const press = (key: string, code: string, extra: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, code, ctrlKey: !isMac(), metaKey: isMac(), bubbles: true, cancelable: true, ...extra });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
  };
  const esc = () => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
  };

  beforeEach(async () => {
    const saved = new Map([["manut.themes", JSON.stringify({ v: 1, themes: [harbor] })]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    setLang("en");
    forgetKeys();
    reloadThemes();
    await store.actions.init();
    store.actions.firstRunEnd();
    closePalette({ restore: false });
    closeKeySheet({ restore: false });
    // the person's own theme is the colours in use, so its editor, with the name field, is on the page
    store.actions.setLook({ palette: harbor.id });
    store.actions.openPage("home");
    store.actions.openSettings();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Host />));
    window.addEventListener("keydown", onShortcutKey);
  });
  afterEach(() => {
    window.removeEventListener("keydown", onShortcutKey);
    closePalette({ restore: false });
    closeKeySheet({ restore: false });
    act(() => root.unmount());
    host.remove();
    store.actions.setLook({ palette: "manut" });
    vi.unstubAllGlobals();
    reloadThemes();
    forgetKeys();
  });

  it.each([
    ["⌘, (Settings, the key that opened it)", ",", "Comma", {}],
    ["Details (⌘.)", ".", "Period", {}],
    ["the graph (⌘⇧G)", "G", "KeyG", { shiftKey: true }],
    ["a member's chat (⌘2)", "2", "Digit2", {}],
  ] as const)("%s closes the window, and the name that was typed is kept", (_label, key, code, extra) => {
    expect(view()).toBe("settings");
    type("Harbor Day");
    expect(themeById(harbor.id)?.name).toBe("Harbor Night");
    press(key, code, extra);
    // the window is gone, and with it the field, so what was typed has to have been saved before
    expect(view()).not.toBe("settings");
    expect(host.querySelector('[data-testid="theme-name"]')).toBeNull();
    expect(themeById(harbor.id)?.name).toBe("Harbor Day");
    expect(stored()).toBe("Harbor Day");
  });

  it("closes without a word to say when the keyboard is not in a field: nothing to save, nothing changed", () => {
    act(() => q("settings-window").focus());
    press(",", "Comma");
    expect(view()).not.toBe("settings");
    expect(themeById(harbor.id)?.name).toBe("Harbor Night");
    expect(stored()).toBe("Harbor Night");
  });

  it("opens Settings from the page behind with no window to let go of, and the key goes on as it did", () => {
    act(() => store.actions.closeSettings());
    expect(host.querySelector('[data-testid="settings-window"]')).toBeNull();
    press(",", "Comma");
    expect(view()).toBe("settings");
    expect(q("settings-window")).not.toBeNull();
  });

  // A key that acts and does not take the person out of the window must not leave the keyboard on nothing: the window hears Tab and Esc
  // only for keys that come from inside it, and a keyboard that is on the page's body is outside (the same mistake as an Enter that blurs).
  it("saves the name and gives the keyboard back to the field for a key that takes the person nowhere (the next ask, with none waiting)", () => {
    type("Harbor Day");
    const typed = field();
    press("j", "KeyJ");
    expect(view()).toBe("settings");
    expect(themeById(harbor.id)?.name).toBe("Harbor Day");
    expect(document.activeElement).toBe(typed);
    // the window still hears the keys of the field: its Esc, with nothing in the field to undo, closes it
    expect(esc().defaultPrevented).toBe(true);
    expect(view()).not.toBe("settings");
  });

  it.each([
    ["the side menu (⌘⇧S)", "S", "KeyS", { shiftKey: true }],
    ["the key sheet (⌘/)", "/", "Slash", {}],
    ["the command palette (⌘K)", "k", "KeyK", {}],
  ] as const)("leaves the field and the keyboard as they are for %s, which takes the keyboard itself or changes nothing the field holds", (_label, key, code, extra) => {
    type("Harbor Day");
    const typed = field();
    press(key, code, extra);
    expect(view()).toBe("settings");
    // not saved: the field has not been left, and it is not this key's to leave
    expect(themeById(harbor.id)?.name).toBe("Harbor Night");
    expect(document.activeElement).toBe(typed);
    expect(typed.value).toBe("Harbor Day");
    // put back what the key changed in the app, so no other test finds it open
    if (key === "S") press(key, code, extra);
    if (key === "/") expect(keySheetOpen()).toBe(true);
    if (key === "k") expect(paletteOpen()).toBe(true);
  });
});
