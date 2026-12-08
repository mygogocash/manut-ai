// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVING_MS, arrive, hasArrived, markArrived, resetArrived, stepsOf } from "./firstPaint";

describe("first paint", () => {
  beforeEach(resetArrived);

  it("spends a page's key once, for the session, and keeps pages apart", () => {
    expect(hasArrived("home")).toBe(false);
    markArrived("home");
    expect(hasArrived("home")).toBe(true);
    expect(hasArrived("history")).toBe(false);
  });

  it("starts a fresh session on reset", () => {
    markArrived("team");
    resetArrived();
    expect(hasArrived("team")).toBe(false);
  });

  it("counts steps per list, so each part of a page starts from the first step", () => {
    const a = {};
    const b = {};
    expect(stepsOf([a, a, a, b, b])).toEqual([0, 1, 2, 0, 1]);
  });

  it("counts a window as long as Rise with its four steps", () => {
    expect(ARRIVING_MS).toBeGreaterThanOrEqual(500 + 4 * 50);
    expect(ARRIVING_MS).toBeLessThan(1000);
  });
});

describe("arrivals with reduced motion", () => {
  beforeEach(() => {
    resetArrived();
    document.body.innerHTML = `<div id="b" data-arrive-body="t"></div><ul data-arrive="t"><li id="r">row</li></ul>`;
  });
  afterEach(() => vi.unstubAllGlobals());
  const media = (reduce: boolean) => vi.stubGlobal("matchMedia", () => ({ matches: reduce }));

  it("puts no class on a page's body or rows, and still spends their keys", () => {
    media(true);
    arrive();
    expect(document.getElementById("b")!.classList.contains("arriving")).toBe(false);
    expect(document.getElementById("r")!.className).toBe("");
    expect(hasArrived("body:t")).toBe(true);
    expect(hasArrived("t")).toBe(true);
  });

  it("with motion on, the body and rows arrive as before", () => {
    media(false);
    arrive();
    expect(document.getElementById("b")!.classList.contains("arriving")).toBe(true);
    expect(document.getElementById("r")!.classList.contains("mo-rise")).toBe(true);
  });
});
