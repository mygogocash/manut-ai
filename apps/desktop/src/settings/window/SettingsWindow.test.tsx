// @vitest-environment jsdom
// The Settings window's frame (SettingsWindow.tsx, item 326): a dialog that takes the keyboard, keeps Tab inside, closes on Esc, on its
// ✕ and on a press outside it, and gives the keyboard back to the person's name in the sidebar.
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { setLang } from "../../i18n";
import { keepsFindInSettings } from "../search/state";
import { NAME_SELECTOR, SettingsWindow } from "./SettingsWindow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SettingsWindow", () => {
  let host: HTMLDivElement;
  let root: Root;
  let name: HTMLButtonElement;
  let elsewhere: HTMLInputElement;
  let onClose: Mock<() => void>;
  let log: string[];
  /** the field takes Esc as a menu, a suggestion or a search that is open does, and says so by preventing the default */
  let fieldTakesEsc: boolean;
  const q = <T extends HTMLElement>(testId: string) => document.querySelector<T>(`[data-testid="${testId}"]`)!;
  const press = (el: Element, key: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => void el.dispatchEvent(e));
    return e;
  };
  const mouseDown = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));

  /** the window with a list of two tabs (the first chosen, the second out of the Tab order as the list keeps it) and a field */
  const open = () =>
    act(() =>
      root.render(
        <SettingsWindow onClose={onClose}>
          <nav>
            <button type="button" role="tab" aria-selected data-testid="tab-1">
              General
            </button>
            <button type="button" role="tab" aria-selected={false} tabIndex={-1} data-testid="tab-2">
              Voice
            </button>
          </nav>
          <input
            data-testid="field"
            onBlur={() => log.push("blur")}
            onKeyDown={(e) => {
              if (e.key === "Escape" && fieldTakesEsc) e.preventDefault();
            }}
          />
        </SettingsWindow>,
      ),
    );

  beforeEach(() => {
    setLang("en");
    log = [];
    fieldTakesEsc = false;
    onClose = vi.fn(() => void log.push("close"));
    host = document.createElement("div");
    name = document.createElement("button");
    name.setAttribute("data-testid", "nav-settings");
    elsewhere = document.createElement("input");
    document.body.append(name, elsewhere, host);
    name.focus();
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    name.remove();
    elsewhere.remove();
  });

  it("finds the person's name in the sidebar by the id the sidebar and the browser specs already use", () => {
    expect(document.querySelector(NAME_SELECTOR)).toBe(name);
  });

  it("is a modal dialog named Settings, with a ✕ that says what it closes", () => {
    open();
    const win = q("settings-window");
    expect(win.getAttribute("role")).toBe("dialog");
    expect(win.getAttribute("aria-modal")).toBe("true");
    expect(win.getAttribute("aria-label")).toBe("Settings");
    expect(q("settings-close").getAttribute("aria-label")).toBe("Close settings");
  });

  it("puts the keyboard on the page that is open, the list's selected tab, so the arrow keys work at once", () => {
    open();
    expect(document.activeElement).toBe(q("tab-1"));
  });

  it("leaves the keyboard on what a page took as the window opened (the key sheet's Change, focused in its row)", () => {
    // a page's effect runs before the window's own, as a child's does
    function Takes() {
      const ref = useRef<HTMLButtonElement>(null);
      useEffect(() => ref.current?.focus(), []);
      return <button ref={ref} type="button" data-testid="taken" />;
    }
    act(() =>
      root.render(
        <SettingsWindow onClose={onClose}>
          <button type="button" role="tab" aria-selected data-testid="tab-1" />
          <Takes />
        </SettingsWindow>,
      ),
    );
    expect(document.activeElement).toBe(q("taken"));
  });

  it("closes on Esc, once, and says it took the key", () => {
    open();
    const e = press(q("tab-1"), "Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it("does not close on an Esc that a field in it took first (a menu, a suggestion or a search that was open)", () => {
    open();
    fieldTakesEsc = true;
    q("field").focus();
    press(q("field"), "Escape");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not close on an Esc that only cancels what an input method is composing (Japanese, Korean, Chinese)", () => {
    open();
    q("field").focus();
    // the browser's own flag, and the key code Safari's webview sends for the same key
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      const e = press(q("field"), "Escape", init);
      expect(e.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(onClose).not.toHaveBeenCalled();
    // the next Esc, with nothing composing, is a way out as ever
    press(q("field"), "Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves the first Esc to a popover that is open in it, which closes on an Esc it hears at the document, after the window", () => {
    open();
    const pop = document.createElement("div");
    pop.className = "ui-pop";
    q("settings-window").append(pop);
    const e = press(q("tab-1"), "Escape");
    expect(onClose).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(false);
    // the popover is fading out as the next Esc comes: it is nothing to wait for any more, and the window closes
    pop.setAttribute("data-leaving", "");
    press(q("tab-1"), "Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    pop.remove();
  });

  it("leaves a field before it closes, so a field that saves when it is left has saved by then", () => {
    open();
    q("field").focus();
    press(q("field"), "Escape");
    expect(log).toEqual(["blur", "close"]);
  });

  it("closes on its ✕", () => {
    open();
    act(() => q("settings-close").click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a press outside it, on the dimmed back, and not on a press inside it", () => {
    open();
    mouseDown(q("settings-window"));
    mouseDown(q("tab-1"));
    expect(onClose).not.toHaveBeenCalled();
    mouseDown(q("settings-scrim"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab inside: from the last stop to the first, and Shift+Tab from the first to the last, passing over a tab the list keeps out", () => {
    open();
    // the stops are the ✕, the chosen tab and the field; the other tab has tabindex -1
    q("field").focus();
    const forward = press(q("field"), "Tab");
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q("settings-close"));
    const back = press(q("settings-close"), "Tab", { shiftKey: true });
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q("field"));
  });

  it("leaves Tab to the browser in the middle of the window, where it already stays inside", () => {
    open();
    q("tab-1").focus();
    expect(press(q("tab-1"), "Tab").defaultPrevented).toBe(false);
    q("settings-close").focus();
    expect(press(q("settings-close"), "Tab").defaultPrevented).toBe(false);
  });

  it("takes Shift+Tab from the window itself to the last stop, not out to the app behind it, as a press on a part that takes no keyboard leaves it", () => {
    open();
    // a click on the whitespace of a row gives the keyboard to the window (tabindex -1), which is not one of the stops
    q("settings-window").focus();
    expect(document.activeElement).toBe(q("settings-window"));
    const back = press(q("settings-window"), "Tab", { shiftKey: true });
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q("field"));
  });

  it("leaves Tab from the window itself to the browser, whose next stop is the first one inside it", () => {
    open();
    q("settings-window").focus();
    expect(press(q("settings-window"), "Tab").defaultPrevented).toBe(false);
  });

  it("gives the keyboard back to the person's name in the sidebar when it is gone", () => {
    open();
    expect(document.activeElement).toBe(q("tab-1"));
    act(() => root.render(null));
    expect(document.activeElement).toBe(name);
  });

  it("leaves the keyboard where something else took it as the window went, a page that opened with its own place for it", () => {
    open();
    elsewhere.focus();
    act(() => root.render(null));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("is the search field's place for ⌘F though it is a dialog: only a place nearer than the window keeps the key", () => {
    open();
    // anything in the window, the field and the list included, is in a dialog; the window is that dialog, and keeps nothing
    expect(keepsFindInSettings(q("field"))).toBe(false);
    expect(keepsFindInSettings(q("tab-1"))).toBe(false);
    expect(keepsFindInSettings(elsewhere)).toBe(false);
    // a card over the page, an open menu and a list each keep it, as they do over a chat
    for (const role of ["dialog", "menu", "listbox"]) {
      const card = document.createElement("div");
      card.setAttribute("role", role);
      const inner = document.createElement("button");
      card.append(inner);
      q("settings-window").append(card);
      expect(keepsFindInSettings(inner), role).toBe(true);
      card.remove();
    }
    expect(keepsFindInSettings(null)).toBe(false);
  });
});
