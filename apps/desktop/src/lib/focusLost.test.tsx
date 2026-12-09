// @vitest-environment jsdom
// focusIfLost moves the focus only when it was lost to the body, never from a control the person moved to (CodeRabbit rule: focus
// goes somewhere on every close).
import { afterEach, describe, expect, it } from "vitest";
import { focusIfLost, focusLost } from "./focusLost";

afterEach(() => {
  document.body.innerHTML = "";
});

const page = () => {
  document.body.innerHTML = `<button id="a">a</button><button id="b">b</button><button id="c" disabled>c</button>`;
  return { a: document.getElementById("a") as HTMLButtonElement, b: document.getElementById("b") as HTMLButtonElement, c: document.getElementById("c") as HTMLButtonElement };
};

describe("focusIfLost", () => {
  it("moves the focus to the target once the focused control was removed", () => {
    const { a, b } = page();
    a.focus();
    a.remove();
    expect(focusLost()).toBe(true);
    expect(focusIfLost(b)).toBe(true);
    expect(document.activeElement).toBe(b);
  });

  it("leaves the focus where the person moved it", () => {
    const { a, b } = page();
    a.focus();
    expect(focusIfLost(b)).toBe(false);
    expect(document.activeElement).toBe(a);
  });

  it("does nothing for a missing, detached or disabled target", () => {
    const { a, c } = page();
    a.focus();
    a.remove();
    expect(focusIfLost(null)).toBe(false);
    expect(focusIfLost(c)).toBe(false);
    expect(focusIfLost(a)).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });
});
