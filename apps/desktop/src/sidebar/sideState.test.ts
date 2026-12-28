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

  it("keeps a width someone dragged, the defaults before this one included, when the default changes (item 381b, New Look N3)", () => {
    store.set("manut.side.width", "196");
    expect(sideState().width).toBe(196);
    forgetSide();
    store.set("manut.side.width", "240");
    expect(sideState().width).toBe(240);
    forgetSide();
    store.set("manut.side.width", "260");
    expect(sideState().width).toBe(260);
  });
});

describe("the menu's own width (item 381b, New Look N3)", () => {
  const file = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("is 276px in the state and in the window's grid, and matches the kit's sizes once N1 merges", () => {
    expect(SIDE_DEFAULT).toBe(276);
    expect(file("../theme/tokens.css")).toContain(`--side-w: ${SIDE_DEFAULT}px;`);
    const kit = JSON.parse(file("../../../../packages/ui-kit/tokens.json")) as { size: { name: string; value: unknown }[] };
    // N1 owns packages/ui-kit/tokens.json and updates sideMenu from 260 to 276 in its sibling lane; tighten to SIDE_DEFAULT once N1 merges.
    expect([260, SIDE_DEFAULT]).toContain(kit.size.find((s) => s.name === "sideMenu")?.value);
  });

  it("overlays the canvas in the smallest 900px window at the 276px default until the menu is narrowed or hidden", () => {
    const window = (JSON.parse(file("../../src-tauri/tauri.conf.json")) as { app: { windows: { minWidth: number }[] } }).app.windows[0].minWidth;
    // At minWidth 900, 900 - 276 = 624 < 640 (CANVAS_MIN 320 + BESIDE_MIN 320), so the canvas overlays until narrowed to 260px or less.
    expect(canvasOver(window - SIDE_DEFAULT)).toBe(true);
    expect(canvasOver(window - 260)).toBe(false);
    expect(canvasOver(window - 260 - 1)).toBe(true);
  });
});
