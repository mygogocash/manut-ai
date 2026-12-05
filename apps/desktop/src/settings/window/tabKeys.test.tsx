// @vitest-environment jsdom
// The keys of the Settings list, a vertical tab list (tabKeys.ts): the arrows, Home and End move the keyboard and choose the page, so
// the page follows without an Enter (the flow's "arrow keys move, the page follows"); the two lists are one run; the hood's button and
// the search field keep their own keys.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { landing, tabKeys } from "./tabKeys";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("landing", () => {
  it("steps down and up and wraps round at the ends", () => {
    expect(landing("ArrowDown", 0, 4)).toBe(1);
    expect(landing("ArrowDown", 3, 4)).toBe(0);
    expect(landing("ArrowUp", 2, 4)).toBe(1);
    expect(landing("ArrowUp", 0, 4)).toBe(3);
  });

  it("goes to the first on Home and the last on End", () => {
    expect(landing("Home", 2, 4)).toBe(0);
    expect(landing("End", 1, 4)).toBe(3);
  });

  it("moves nothing for another key (Left and Right are for a horizontal list, and a letter is a letter), or with no tab", () => {
    for (const key of ["ArrowLeft", "ArrowRight", "a", "Enter", " ", "Tab"]) expect(landing(key, 1, 4), key).toBeNull();
    expect(landing("ArrowDown", 0, 0)).toBeNull();
  });
});

describe("tabKeys on the list", () => {
  let host: HTMLDivElement;
  let root: Root;
  let picked: string[];
  const tab = (id: string) => host.querySelector<HTMLElement>(`[data-testid="t-${id}"]`)!;
  const press = (el: Element, key: string, mods: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
    act(() => void el.dispatchEvent(e));
    return e;
  };

  beforeEach(() => {
    picked = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const t = (id: string) =>
      h("button", { type: "button", role: "tab", "data-testid": `t-${id}`, tabIndex: id === "a" ? 0 : -1, onClick: () => picked.push(id) }, id);
    act(() =>
      root.render(
        h(
          "nav",
          null,
          h("input", { "data-testid": "search", onKeyDown: tabKeys }),
          h("div", { role: "tablist", onKeyDown: tabKeys }, t("a"), t("b"), t("c")),
          h("button", { type: "button", "data-testid": "hood", onKeyDown: tabKeys }, "Under the hood"),
          h("div", { role: "tablist", onKeyDown: tabKeys }, t("d"), t("e")),
        ),
      ),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("moves to the next tab, focuses it and chooses it, so the page follows the keyboard", () => {
    tab("a").focus();
    const e = press(tab("a"), "ArrowDown");
    expect(document.activeElement).toBe(tab("b"));
    expect(picked).toEqual(["b"]);
    expect(e.defaultPrevented).toBe(true);
  });

  it("runs on from the pages into the developer pages and back, passing over the hood's button, which is not a tab", () => {
    tab("c").focus();
    press(tab("c"), "ArrowDown");
    expect(document.activeElement).toBe(tab("d"));
    press(tab("d"), "ArrowUp");
    expect(document.activeElement).toBe(tab("c"));
    expect(picked).toEqual(["d", "c"]);
  });

  it("wraps from the last tab to the first and from the first to the last", () => {
    tab("e").focus();
    press(tab("e"), "ArrowDown");
    expect(document.activeElement).toBe(tab("a"));
    press(tab("a"), "ArrowUp");
    expect(document.activeElement).toBe(tab("e"));
  });

  it("goes to the first and the last with Home and End", () => {
    tab("c").focus();
    press(tab("c"), "End");
    expect(document.activeElement).toBe(tab("e"));
    press(tab("e"), "Home");
    expect(document.activeElement).toBe(tab("a"));
    expect(picked).toEqual(["e", "a"]);
  });

  it("leaves the keys of the search field and of the hood's button alone", () => {
    const field = host.querySelector<HTMLElement>('[data-testid="search"]')!;
    field.focus();
    expect(press(field, "ArrowDown").defaultPrevented).toBe(false);
    expect(press(field, "Home").defaultPrevented).toBe(false);
    const hood = host.querySelector<HTMLElement>('[data-testid="hood"]')!;
    hood.focus();
    expect(press(hood, "ArrowDown").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(hood);
    expect(picked).toEqual([]);
  });

  it("leaves a key pressed with a modifier alone, which belongs to the system or the person's own shortcut", () => {
    tab("a").focus();
    for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
      expect(press(tab("a"), "ArrowDown", mods).defaultPrevented, JSON.stringify(mods)).toBe(false);
    }
    expect(document.activeElement).toBe(tab("a"));
    expect(picked).toEqual([]);
  });

  it("leaves a key that is not one of its own alone, so Tab and Enter do what they do", () => {
    tab("a").focus();
    for (const key of ["Tab", "Enter", " ", "ArrowRight"]) expect(press(tab("a"), key).defaultPrevented, key).toBe(false);
    expect(picked).toEqual([]);
  });
});
