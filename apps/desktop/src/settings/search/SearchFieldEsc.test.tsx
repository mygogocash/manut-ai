// @vitest-environment jsdom
// Esc in the search field of Settings, with the field drawn in the real window (item 326, CodeRabbit on #478). Esc clears what is typed
// and, with nothing typed, lets the keyboard go; the window hears Tab and Esc only for a key that comes from an element inside it, so a
// keyboard let go onto the page's body is out of its hearing: the next Esc closes nothing and Tab walks off to the app behind the dim.
// The same mistake as an Enter that blurs a field (AppearanceSaves.test.tsx), and the keyboard goes to the window instead.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetKeys } from "../../app/keys";
import { setLang } from "../../i18n";
import { SettingsWindow } from "../window/SettingsWindow";
import { SearchField } from "./SearchField";
import { clearSettingsQuery, getSettingsQuery, setSettingsQuery } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Esc in the search field of Settings", () => {
  const closed = vi.fn();
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const field = () => q("settings-search") as HTMLInputElement;
  /** A key goes to the element that holds the keyboard (the page's body when none does) and on up to the window, as in a browser. */
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
  };

  beforeEach(() => {
    setLang("en");
    forgetKeys();
    clearSettingsQuery();
    closed.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearSettingsQuery();
    forgetKeys();
  });

  describe("in the window", () => {
    beforeEach(() => {
      act(() =>
        root.render(
          <SettingsWindow onClose={closed}>
            <SearchField />
            <button type="button" data-testid="last-stop">
              Last
            </button>
          </SettingsWindow>,
        ),
      );
      act(() => field().focus());
      expect(document.activeElement).toBe(field());
    });

    it("clears what is typed and keeps the keyboard in the field, with the window open", () => {
      act(() => setSettingsQuery("font"));
      expect(field().value).toBe("font");
      press("Escape");
      expect(getSettingsQuery()).toBe("");
      expect(document.activeElement).toBe(field());
      expect(closed).not.toHaveBeenCalled();
    });

    it("lets the field go with nothing typed, to the window and not to the page's body, and does not close it yet", () => {
      press("Escape");
      expect(document.activeElement).not.toBe(field());
      expect(document.activeElement).toBe(q("settings-window"));
      expect(closed).not.toHaveBeenCalled();
    });

    it("hears the next Esc in the window, which closes it", () => {
      press("Escape");
      expect(closed).not.toHaveBeenCalled();
      press("Escape");
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it("keeps Tab inside: Shift+Tab from where the keyboard went is the window's last stop, not the app behind it", () => {
      press("Escape");
      const back = press("Tab", { shiftKey: true });
      expect(back.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(q("last-stop"));
    });

    it("leaves an Esc that only cancels an input method's word to the method: the field keeps the keyboard", () => {
      press("Escape", { isComposing: true });
      expect(document.activeElement).toBe(field());
      expect(closed).not.toHaveBeenCalled();
    });
  });

  it("lets the field go to the page's body when no window is around it, as it did", () => {
    act(() => root.render(<SearchField />));
    act(() => field().focus());
    press("Escape");
    expect(document.activeElement).toBe(document.body);
  });
});
