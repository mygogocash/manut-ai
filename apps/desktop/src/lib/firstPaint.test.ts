// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVING_MS, arrive, fadeOutMs, flip, flipOffset, hasArrived, markArrived, resetArrived, stepsOf } from "./firstPaint";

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

interface FakeAnim {
  playState: AnimationPlayState;
  progress: number;
  dy: number;
  options: KeyframeAnimationOptions;
  cancelled: boolean;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
  cancel(): void;
  effect: { getComputedTiming(): { progress: number } };
}

describe("interrupt-safe FLIP slides and Move tokens", () => {
  const layoutTops = new Map<HTMLElement, number>();
  const activeAnims = new Map<HTMLElement, FakeAnim>();
  const calls: { key: string; frames: Keyframe[]; options: KeyframeAnimationOptions; anim: FakeAnim }[] = [];

  const rectOf = (top: number) =>
    ({ top, left: 0, right: 200, bottom: top + 44, width: 200, height: 44, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

  function makeRow(key: string, top: number): HTMLLIElement {
    const li = document.createElement("li");
    li.dataset.flip = key;
    layoutTops.set(li, top);
    li.getBoundingClientRect = () => {
      const rest = layoutTops.get(li) ?? 0;
      const anim = activeAnims.get(li);
      const visualOffset = anim && !anim.cancelled ? anim.dy * (1 - anim.progress) : 0;
      return rectOf(rest + visualOffset);
    };
    li.animate = (frames: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) => {
      const list = Array.isArray(frames) ? frames : [];
      const opts = typeof options === "object" && options ? options : {};
      const first = String(list[0]?.transform ?? "");
      const m = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(first);
      const dy = m ? Number(m[1]) : 0;
      const fake: FakeAnim = {
        playState: "running",
        progress: 0,
        dy,
        options: opts,
        cancelled: false,
        onfinish: null,
        oncancel: null,
        cancel() {
          if (fake.cancelled) return;
          fake.cancelled = true;
          fake.playState = "idle";
          if (activeAnims.get(li) === fake) activeAnims.delete(li);
          fake.oncancel?.();
        },
        effect: {
          getComputedTiming: () => ({ progress: fake.progress }),
        },
      };
      activeAnims.set(li, fake);
      calls.push({ key, frames: list, options: opts, anim: fake });
      return fake as unknown as Animation;
    };
    return li;
  }

  function makeList(keys: string[], scope = "all"): HTMLUListElement {
    document.body.innerHTML = "";
    const list = document.createElement("ul");
    list.setAttribute("data-flip-list", "");
    list.setAttribute("data-flip-scope", scope);
    list.getBoundingClientRect = () => rectOf(0);
    keys.forEach((k, i) => list.append(makeRow(k, i * 44)));
    document.body.append(list);
    return list;
  }

  beforeEach(() => {
    layoutTops.clear();
    activeAnims.clear();
    calls.length = 0;
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    document.documentElement.style.setProperty("--move-move", "360ms");
    document.documentElement.style.setProperty("--spring-move", "cubic-bezier(0.22, 1, 0.36, 1)");
    document.documentElement.style.setProperty("--move-fade-out", "150ms");
  });

  afterEach(() => {
    document.documentElement.style.removeProperty("--move-move");
    document.documentElement.style.removeProperty("--spring-move");
    document.documentElement.style.removeProperty("--move-fade-out");
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("slides moved rows with --move-move and --spring-move, and continues seamlessly on a second remove mid-slide", () => {
    const list = makeList(["a", "b", "c", "d"]);
    const [a, b, c, d] = [...list.children] as HTMLLIElement[];
    flip();
    expect(calls).toHaveLength(0);

    // First remove: row a leaves, b/c/d shift up by 44px.
    a.remove();
    layoutTops.set(b, 0);
    layoutTops.set(c, 44);
    layoutTops.set(d, 88);
    flip();
    expect(calls.map((x) => [x.key, x.frames[0]?.transform, x.options.duration, x.options.easing])).toEqual([
      ["b", "translateY(44px)", 360, "cubic-bezier(0.22, 1, 0.36, 1)"],
      ["c", "translateY(44px)", 360, "cubic-bezier(0.22, 1, 0.36, 1)"],
      ["d", "translateY(44px)", 360, "cubic-bezier(0.22, 1, 0.36, 1)"],
    ]);

    // Advance slide 1 halfway: each remaining row still has +22px visual offset.
    for (const call of calls) call.anim.progress = 0.5;
    expect(flipOffset(list, "b")).toBeCloseTo(22);

    // An unrelated DOM mutation outside the list (same keys & scope) must not cancel the running slides.
    flip();
    expect(calls).toHaveLength(3);
    expect(calls[1].anim.cancelled).toBe(false);

    // Second remove mid-slide: row b leaves while c is visually at 44 + 22 = 66 and d is at 88 + 22 = 110.
    // Their new resting tops are 0 and 44, so both must slide from +66px (0 + 66 = 66, 44 + 66 = 110).
    b.remove();
    layoutTops.set(c, 0);
    layoutTops.set(d, 44);
    flip();
    expect(calls[1].anim.cancelled).toBe(true);
    expect(calls[2].anim.cancelled).toBe(true);
    expect(calls.slice(3).map((x) => [x.key, x.frames[0]?.transform])).toEqual([
      ["c", "translateY(66px)"],
      ["d", "translateY(66px)"],
    ]);
  });

  it("reverses cleanly from the painted spot when Undo puts a removed row back mid-slide", () => {
    const list = makeList(["a", "b", "c"]);
    const [a, b, c] = [...list.children] as HTMLLIElement[];
    flip();

    // Remove a: b shifts 44 -> 0, c shifts 88 -> 44.
    a.remove();
    layoutTops.set(b, 0);
    layoutTops.set(c, 44);
    flip();
    expect(calls).toHaveLength(2);
    // Halfway through slide: b is visually at 22, c is visually at 66.
    calls[0].anim.progress = 0.5;
    calls[1].anim.progress = 0.5;

    // Undo puts a back at top: b rests at 44 (was visually 22 -> dy = -22), c rests at 88 (was visually 66 -> dy = -22).
    list.prepend(a);
    layoutTops.set(a, 0);
    layoutTops.set(b, 44);
    layoutTops.set(c, 88);
    flip();
    expect(calls.slice(2).map((x) => [x.key, x.frames[0]?.transform])).toEqual([
      ["b", "translateY(-22px)"],
      ["c", "translateY(-22px)"],
    ]);
  });

  it("cancels in-flight slides and starts nothing when reduced motion is on or scope changes", () => {
    const list = makeList(["a", "b"]);
    const [a, b] = [...list.children] as HTMLLIElement[];
    flip();
    a.remove();
    layoutTops.set(b, 0);
    flip();
    expect(calls).toHaveLength(1);

    // Scope change (search/filter) cancels the running slide and does not animate.
    list.setAttribute("data-flip-scope", "search");
    flip();
    expect(calls[0].anim.cancelled).toBe(true);
    expect(calls).toHaveLength(1);

    // Reduced motion prevents any new slide and makes fadeOutMs() return 0.
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    expect(fadeOutMs()).toBe(0);
    list.prepend(a);
    layoutTops.set(a, 0);
    layoutTops.set(b, 44);
    flip();
    expect(calls).toHaveLength(1);
  });

  it("reads --move-fade-out via fadeOutMs() and ignores leaving ghosts marked with data-leaving", () => {
    expect(fadeOutMs()).toBe(150);
    document.documentElement.style.setProperty("--move-fade-out", "120ms");
    expect(fadeOutMs()).toBe(120);
    const list = makeList(["a", "b"]);
    const [a, b] = [...list.children] as HTMLLIElement[];
    flip();
    // Marking a as data-leaving excludes it from FLIP measurement just like removing it from layout.
    a.setAttribute("data-leaving", "");
    layoutTops.set(b, 0);
    flip();
    expect(calls.map((x) => x.key)).toEqual(["b"]);
  });

  it("skips FLIP slides when the list container width changes (such as opening a side canvas)", () => {
    const list = makeList(["a", "b"]);
    const [a, b] = [...list.children] as HTMLLIElement[];
    flip();
    expect(calls).toHaveLength(0);

    // Narrowing the container reflows rows without reordering: cancel any slide and do not animate.
    list.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 120,
      bottom: 88,
      width: 120,
      height: 88,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    layoutTops.set(a, 0);
    layoutTops.set(b, 64);
    flip();
    expect(calls).toHaveLength(0);
  });
});
