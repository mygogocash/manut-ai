// The shell's rules without the drawing (src/shell/model.ts, item 336): which pinned tabs the bar draws, the back stack, and
// when the bar tucks away for the keyboard.
import { describe, expect, it } from "vitest";
import { MAX_PINNED, ROOT_TABS, canGoBack, pinTab, pinnedOf, popOff, pushOnto, rootOf, topOf, tucked } from "../src/shell/model";

describe("the tabs", () => {
  it("are Home, Manut and More, in that order, always", () => {
    expect(ROOT_TABS).toEqual(["home", "manut", "more"]);
  });

  it("draw no pinned tab by default", () => {
    expect(pinnedOf(undefined)).toEqual([]);
    expect(pinnedOf([])).toEqual([]);
  });

  it("draw at most two pinned tabs, in the host's order, each once, none named like a root tab", () => {
    expect(MAX_PINNED).toBe(2);
    const list = [
      { id: "needs", label: "Needs you" },
      { id: "needs", label: "Needs you again" },
      { id: "home", label: "Home" },
      { id: "files", label: "Files" },
      { id: "voice", label: "Voice" },
    ];
    expect(pinnedOf(list).map((t) => t.id)).toEqual(["needs", "files"]);
  });

  it("leave out a pinned tab the host cannot open, rather than draw it dead", () => {
    expect(pinnedOf([{ id: "files", label: "Files" }, { id: "needs", label: "Needs you" }], (id) => id === "needs").map((t) => t.id)).toEqual(["needs"]);
  });

  it("name a pinned tab apart from the roots", () => {
    expect(pinTab("needs")).toBe("pin:needs");
  });
});

describe("the back stack", () => {
  it("starts at a root, with nowhere to go back to", () => {
    const stack = rootOf("home");
    expect(topOf(stack)).toBe("home");
    expect(canGoBack(stack)).toBe(false);
    expect(popOff(stack)).toBe(stack);
  });

  it("puts a page opened from another on top, and Back returns to where the person was", () => {
    const stack = pushOnto(pushOnto(rootOf("more"), "tile"), "chat");
    expect(topOf(stack)).toBe("chat");
    expect(canGoBack(stack)).toBe(true);
    const once = popOff(stack);
    expect(topOf(once)).toBe("tile");
    expect(topOf(popOff(once))).toBe("more");
  });
});

describe("the keyboard", () => {
  it("tucks the bar away only while the keyboard covers part of the screen", () => {
    expect(tucked(0)).toBe(false);
    expect(tucked(336)).toBe(true);
  });
});
