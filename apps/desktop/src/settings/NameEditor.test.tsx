// @vitest-environment jsdom
// Renaming a bot from its page (item 326), used in a browser document: closing the editor takes its field away, and the keyboard with it,
// so the keyboard goes back to the pencil that opened the editor (a keyboard that is nowhere is outside the Settings window, which keeps
// Tab and Esc to itself only for keys that are inside it), and the keys of an input method are the method's, not the field's (CodeRabbit
// on #478). How the editor looks and what a rename does to the bot are e2e/bots.spec.ts's.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import type { Bot } from "../lib/protocol";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { name: "kami", display_name: "Kami" } as Bot;

let NameEditor: (p: { bot: Bot }) => React.ReactElement;
beforeAll(async () => {
  // the page's own module loads the store and with it the app, which takes a few seconds on a cold run
  NameEditor = (await import("./BotIdentity")).NameEditor;
}, 30_000);

describe("Renaming a bot, used", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = <E extends HTMLElement>(testId: string) => host.querySelector<E>(`[data-testid="${testId}"]`);
  const pen = () => q<HTMLButtonElement>("rename");
  const field = () => q<HTMLInputElement>("rename-input");
  const cancel = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cancel")!;
  /** The keyboard is on `el`, as it is for a person who pressed the pencil and is now in the field. */
  const into = (el: HTMLElement) =>
    act(() => {
      el.focus();
    });
  const open = async () => {
    into(pen()!);
    await act(async () => {
      pen()!.click();
    });
  };
  /** A key pressed in the field: marked as an input method's (`isComposing`), sent as WebKit sends the Enter that commits a word
   *  (keyCode 229), or an ordinary one. */
  const press = async (name: string, how: "plain" | "marked" | "committing" = "plain") => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, isComposing: how === "marked" });
    if (how === "committing") Object.defineProperty(event, "keyCode", { value: 229 });
    await act(async () => {
      field()!.dispatchEvent(event);
    });
    return event;
  };
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field()!, value);
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeEach(async () => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      // an element of its own beside the editor, for a keyboard that something other than the editor has taken
      root.render(
        <>
          <button type="button" data-testid="elsewhere">
            Elsewhere
          </button>
          <NameEditor bot={bot} />
        </>,
      );
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("does not take the keyboard just by being drawn", () => {
    expect(document.activeElement).toBe(document.body);
  });

  it("puts the keyboard back on the pencil when Esc closes the editor, and the Esc goes no further", async () => {
    await open();
    into(field()!);
    const esc = await press("Escape");
    expect(esc.defaultPrevented).toBe(true);
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(pen());
  });

  it("puts the keyboard back on the pencil when Cancel closes the editor", async () => {
    await open();
    into(cancel());
    await act(async () => {
      cancel().click();
    });
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(pen());
  });

  it("puts the keyboard back on the pencil when Enter closes the editor on a name that was not changed", async () => {
    await open();
    into(field()!);
    await press("Enter");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(pen());
  });

  it("leaves the keyboard where something else took it while the editor was open", async () => {
    await open();
    into(q("elsewhere")!);
    await act(async () => {
      cancel().click();
    });
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(q("elsewhere"));
  });

  it("keeps the editor and the draft for the Esc that cancels an input method's word, and closes it for the Esc after it", async () => {
    await open();
    into(field()!);
    type("カミ");
    const cancelled = await press("Escape", "marked");
    expect(cancelled.defaultPrevented).toBe(false);
    expect(field()?.value).toBe("カミ");
    await press("Escape");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(pen());
  });

  it("does not save the draft for an Enter that only commits a word, marked as composing or sent as keyCode 229", async () => {
    await open();
    into(field()!);
    type("カミ");
    for (const how of ["marked", "committing"] as const) {
      await press("Enter", how);
      expect(field()?.value, how).toBe("カミ");
      expect(field()?.disabled, how).toBe(false);
      expect(q("rename-save")?.textContent, how).toBe("Save");
    }
  });
});
