// The keys of an answer (item 324): C presses the row's Copy, R its Regenerate, and nothing else happens; never with a
// modifier, while an input method composes, or from a field inside the answer.
import { describe, expect, it } from "vitest";
import { answerButton, answerKeys, type AnswerKey } from "./answerKeys";

/** A key event on an answer holding the given row buttons, recording what was pressed and whether the key was kept. */
function press(key: string, over: Partial<AnswerKey> = {}, buttons = ["copy-answer", "bubble-regenerate"], inField = false) {
  const pressed: string[] = [];
  let kept = false;
  const e: AnswerKey = {
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    nativeEvent: { isComposing: false },
    target: { closest: (selector: string) => (inField && selector.includes("textarea") ? {} : null) },
    currentTarget: {
      querySelector: (selector: string) => {
        const id = buttons.find((b) => selector === `[data-testid="${b}"]`);
        return id ? { click: () => void pressed.push(id) } : null;
      },
    },
    preventDefault: () => {
      kept = true;
    },
    ...over,
  };
  answerKeys(e);
  return { pressed, kept };
}

describe("an answer's keys", () => {
  it("name the row button each presses", () => {
    expect(answerButton("c")).toBe("copy-answer");
    expect(answerButton("C")).toBe("copy-answer");
    expect(answerButton("r")).toBe("bubble-regenerate");
    expect(answerButton("R")).toBe("bubble-regenerate");
    expect(answerButton("x")).toBeNull();
    expect(answerButton("Enter")).toBeNull();
  });

  it("press Copy for C and Regenerate for R, and keep the key", () => {
    expect(press("c")).toEqual({ pressed: ["copy-answer"], kept: true });
    expect(press("r")).toEqual({ pressed: ["bubble-regenerate"], kept: true });
  });

  it("leave any other key alone", () => {
    expect(press("x")).toEqual({ pressed: [], kept: false });
    expect(press("Tab")).toEqual({ pressed: [], kept: false });
  });

  it("do nothing with a modifier held, so ⌘C still copies a selection", () => {
    expect(press("c", { metaKey: true })).toEqual({ pressed: [], kept: false });
    expect(press("c", { ctrlKey: true })).toEqual({ pressed: [], kept: false });
    expect(press("r", { altKey: true })).toEqual({ pressed: [], kept: false });
  });

  it("do nothing while an input method composes", () => {
    expect(press("c", { nativeEvent: { isComposing: true } })).toEqual({ pressed: [], kept: false });
  });

  it("do nothing from a field inside the answer, where the letter is typed", () => {
    expect(press("r", {}, undefined, true)).toEqual({ pressed: [], kept: false });
  });

  it("do nothing when the answer has no such button (no Regenerate given, or an answer with no text to copy)", () => {
    expect(press("r", {}, ["copy-answer"])).toEqual({ pressed: [], kept: false });
    expect(press("c", {}, [])).toEqual({ pressed: [], kept: false });
  });
});
