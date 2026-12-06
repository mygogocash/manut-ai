// A key an input method takes while it composes (Chinese pinyin, Japanese kana, Thai, Korean jamo) is the input method's: Enter
// commits the word and Escape drops it, and neither may submit, save, pick or close (lib/ime.ts; the look editor and the
// dialogs' Escape, item 322).
import { describe, expect, it } from "vitest";
import { composing, holdImeEnter } from "./ime";

describe("a key an input method is composing with", () => {
  it("is told by the browser's own mark, on the event or on React's native event", () => {
    expect(composing({ isComposing: true })).toBe(true);
    expect(composing({ nativeEvent: { isComposing: true } })).toBe(true);
  });

  it("is told by WebKit's key code 229, which the macOS webview sends for a key the input method takes", () => {
    expect(composing({ keyCode: 229 })).toBe(true);
  });

  it("is not a plain key", () => {
    expect(composing({})).toBe(false);
    expect(composing({ isComposing: false, keyCode: 27 })).toBe(false);
    expect(composing({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false);
  });

  it("holds an Enter that commits a word from submitting a form, and lets any other key through", () => {
    let held = 0;
    const press = (key: string, isComposing: boolean) => holdImeEnter({ key, nativeEvent: { isComposing }, preventDefault: () => void held++ });
    press("Enter", true);
    expect(held).toBe(1);
    press("Enter", false);
    press("Escape", true);
    expect(held).toBe(1);
  });
});
