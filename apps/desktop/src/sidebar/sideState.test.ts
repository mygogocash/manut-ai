// The side menu's width and whether it shows (sideState.ts, the owner's ask of 27 Nov 2026): kept on this Mac, checked as it
// is read, a width held between the narrowest and widest, and the canvas's width back on a reset.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasOver } from "../canvas/width";
import { forgetSide, parseSide, setSideHidden, setSideWidth, sideState, SIDE_DEFAULT, SIDE_MAX, SIDE_MIN, toggleSide } from "./sideState";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  forgetSide();
});

describe("the side menu", () => {
  it("is the canvas's width and shown by default, and reads back only what can be used", () => {
    expect(sideState()).toEqual({ width: SIDE_DEFAULT, hidden: false });
    expect(parseSide("abc", "yes")).toEqual({ width: SIDE_DEFAULT, hidden: false });
    expect(parseSide("9999", "1")).toEqual({ width: SIDE_MAX, hidden: true });
    expect(parseSide("10", null)).toEqual({ width: SIDE_MIN, hidden: false });
  });

  it("keeps a width set and whether it shows, and a reset forgets the width", () => {
    setSideWidth(280.4);
    toggleSide();
    expect(sideState()).toEqual({ width: 280, hidden: true });
    forgetSide();
    expect(sideState()).toEqual({ width: 280, hidden: true });
    setSideHidden(false);
    setSideWidth(null);
    expect(sideState()).toEqual({ width: SIDE_DEFAULT, hidden: false });
    expect(store.size).toBe(0);
  });

  it("keeps a width someone dragged, the default before this one included, when the default changes (item 381b)", () => {
    store.set("manut.side.width", "196");
    expect(sideState().width).toBe(196);
    forgetSide();
    store.set("manut.side.width", "240");
    expect(sideState().width).toBe(240);
  });
});

describe("the menu's own width (item 381b)", () => {
  const file = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("is one number, in the state, in the window's grid and in the kit's sizes", () => {
    expect(SIDE_DEFAULT).toBe(260);
    expect(file("../theme/tokens.css")).toContain(`--side-w: ${SIDE_DEFAULT}px;`);
    const kit = JSON.parse(file("../../../../packages/ui-kit/tokens.json")) as { size: { name: string; value: unknown }[] };
    expect(kit.size.find((s) => s.name === "sideMenu")?.value).toBe(SIDE_DEFAULT);
  });

  it("is the widest that leaves a result its place beside the chat in the smallest window", () => {
    const window = (JSON.parse(file("../../src-tauri/tauri.conf.json")) as { app: { windows: { minWidth: number }[] } }).app.windows[0].minWidth;
    expect(canvasOver(window - SIDE_DEFAULT)).toBe(false);
    expect(canvasOver(window - SIDE_DEFAULT - 1)).toBe(true);
  });
});
