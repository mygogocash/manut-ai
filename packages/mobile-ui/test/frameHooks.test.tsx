// The frame's small hooks (src/frame/hooks.ts, item 330): the clock the pages' times are read against, how much of the screen
// the keyboard covers, whether the screen is a tablet's, one finger's swipe, and the note that a Mac is back.
import type { MacRemote, Machines, MacView } from "@manut/machine-client";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLOCK_MS,
  TABLET,
  useBackOnline,
  useKeyboardInset,
  useNow,
  useSheetDrag,
  useSheetExit,
  useSheetLeaving,
  useSwipe,
  useWide,
  type SheetDragDirection,
} from "../src/frame/hooks";
import { SHEET_CLOSE_MS, SHEET_GLIDE_MS } from "../src/frame/model";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the clock", () => {
  it("reads at once and again every half minute, so a page left open still says the right day and 'ago'", () => {
    vi.useFakeTimers();
    let time = 1_000;
    const clock = vi.fn(() => time);
    const { result } = renderHook(() => useNow(clock));
    expect(result.current).toBe(1_000);
    time = 2_000;
    act(() => {
      vi.advanceTimersByTime(CLOCK_MS - 1);
    });
    expect(result.current).toBe(1_000);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(2_000);
    time = 3_000;
    act(() => {
      vi.advanceTimersByTime(CLOCK_MS);
    });
    expect(result.current).toBe(3_000);
  });

  it("stops reading when the page goes", () => {
    vi.useFakeTimers();
    const clock = vi.fn(() => 5);
    const { unmount } = renderHook(() => useNow(clock));
    const reads = clock.mock.calls.length;
    unmount();
    act(() => {
      vi.advanceTimersByTime(CLOCK_MS * 3);
    });
    expect(clock).toHaveBeenCalledTimes(reads);
  });
});

/** A visual viewport as iOS keeps it: it shrinks (and may scroll) while the layout viewport keeps the page's height. */
function viewport(height: number, offsetTop = 0) {
  const target = new EventTarget() as EventTarget & { height: number; offsetTop: number };
  target.height = height;
  target.offsetTop = offsetTop;
  return target;
}

describe("the keyboard", () => {
  it("is the part of the page the keyboard covers, following the visual viewport as it shrinks, scrolls and recovers", () => {
    vi.stubGlobal("innerHeight", 800);
    const view = viewport(800);
    vi.stubGlobal("visualViewport", view);
    const { result } = renderHook(() => useKeyboardInset());
    expect(result.current).toBe(0);
    view.height = 500;
    act(() => {
      view.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(300);
    // the page was scrolled up by 40 to keep the field in view: that much of the viewport's top is not the keyboard's
    view.offsetTop = 40;
    act(() => {
      view.dispatchEvent(new Event("scroll"));
    });
    expect(result.current).toBe(260);
    view.height = 800;
    view.offsetTop = 0;
    act(() => {
      view.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(0);
  });

  it("is never below nothing, and rounds a fraction of a pixel", () => {
    vi.stubGlobal("innerHeight", 800);
    const view = viewport(812.4);
    vi.stubGlobal("visualViewport", view);
    const { result } = renderHook(() => useKeyboardInset());
    expect(result.current).toBe(0);
    view.height = 499.6;
    act(() => {
      view.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toBe(300);
  });

  it("is nothing where the page has no visual viewport", () => {
    vi.stubGlobal("visualViewport", undefined);
    expect(renderHook(() => useKeyboardInset()).result.current).toBe(0);
  });

  it("lets go of the viewport when the page goes", () => {
    vi.stubGlobal("innerHeight", 800);
    const view = viewport(800);
    vi.stubGlobal("visualViewport", view);
    const removed = vi.spyOn(view, "removeEventListener");
    renderHook(() => useKeyboardInset()).unmount();
    expect(removed.mock.calls.map((call) => call[0]).toSorted()).toEqual(["resize", "scroll"]);
  });
});

describe("the tablet", () => {
  /** A media query that a test can turn on and off, as the screen turning does. */
  function screenOf(matches: boolean) {
    const query = new EventTarget() as EventTarget & { matches: boolean; media: string };
    query.matches = matches;
    const asked: string[] = [];
    vi.stubGlobal("matchMedia", (text: string) => {
      asked.push(text);
      query.media = text;
      return query;
    });
    return { query, asked };
  }

  it("is a screen from 600 points wide, and follows the screen as it turns", () => {
    const { query, asked } = screenOf(false);
    const { result } = renderHook(() => useWide());
    expect(result.current).toBe(false);
    expect(asked.every((text) => text === TABLET)).toBe(true);
    expect(TABLET).toBe("(min-width: 600px)");
    query.matches = true;
    act(() => {
      query.dispatchEvent(new Event("change"));
    });
    expect(result.current).toBe(true);
    query.matches = false;
    act(() => {
      query.dispatchEvent(new Event("change"));
    });
    expect(result.current).toBe(false);
  });

  it("starts as a tablet when the screen is one", () => {
    screenOf(true);
    expect(renderHook(() => useWide()).result.current).toBe(true);
  });

  it("is a phone where the page cannot ask", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useWide()).result.current).toBe(false);
  });
});

describe("a swipe", () => {
  function Pad({ onSwipe, from }: { onSwipe: (swipe: string) => void; from?: (x: number, y: number) => boolean }) {
    const handlers = useSwipe(onSwipe, from);
    return <div data-testid="pad" {...handlers} />;
  }
  const down = (x: number, y: number, extra: Record<string, unknown> = {}) =>
    fireEvent.pointerDown(screen.getByTestId("pad"), { pointerId: 3, pointerType: "touch", clientX: x, clientY: y, button: 0, ...extra });
  const lift = (x: number, y: number, extra: Record<string, unknown> = {}) => fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: x, clientY: y, ...extra });

  it("is read when the finger lifts, wherever it lifts: right, left or down", () => {
    const heard = vi.fn();
    render(<Pad onSwipe={heard} />);
    down(10, 300);
    lift(100, 304);
    down(200, 300);
    lift(100, 296);
    down(100, 100);
    lift(104, 190);
    expect(heard.mock.calls).toEqual([["open"], ["close"], ["down"]]);
  });

  it("is nothing for a tap or a drag that is short, diagonal or up", () => {
    const heard = vi.fn();
    render(<Pad onSwipe={heard} />);
    down(10, 300);
    lift(12, 301);
    down(10, 300);
    lift(70, 360);
    down(100, 300);
    lift(100, 200);
    expect(heard).not.toHaveBeenCalled();
  });

  it("is refused by where it starts, when the element says so", () => {
    const heard = vi.fn();
    render(<Pad onSwipe={heard} from={(x) => x <= 24} />);
    down(120, 300);
    lift(260, 300);
    expect(heard).not.toHaveBeenCalled();
    down(8, 300);
    lift(140, 300);
    expect(heard).toHaveBeenCalledWith("open");
  });

  it("is not heard from another finger, a cancelled drag, or a mouse's other buttons", () => {
    const heard = vi.fn();
    render(<Pad onSwipe={heard} />);
    down(10, 300);
    lift(200, 300, { pointerId: 9 });
    expect(heard).not.toHaveBeenCalled();
    // the browser took the drag for a scroll: it is cancelled, and a lift after it is no swipe
    fireEvent.pointerCancel(window, { pointerId: 3 });
    lift(200, 300);
    expect(heard).not.toHaveBeenCalled();
    down(10, 300, { pointerType: "mouse", button: 2 });
    lift(200, 300, { pointerType: "mouse" });
    expect(heard).not.toHaveBeenCalled();
    down(10, 300, { pointerType: "mouse", button: 0 });
    lift(200, 300, { pointerType: "mouse" });
    expect(heard).toHaveBeenCalledWith("open");
  });

  it("is heard once, and not at all once the element has gone", () => {
    const heard = vi.fn();
    const { unmount } = render(<Pad onSwipe={heard} />);
    down(10, 300);
    lift(200, 300);
    lift(200, 300);
    expect(heard).toHaveBeenCalledTimes(1);
    down(10, 300);
    unmount();
    lift(200, 300);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("is heard by what the element says when the finger lifts, not by what it said when the finger went down", () => {
    const before = vi.fn(), after = vi.fn();
    const { rerender } = render(<Pad onSwipe={before} />);
    down(10, 300);
    // The element drew again with new state behind its callback while the finger was down (a sheet an answer made busy).
    rerender(<Pad onSwipe={after} />);
    lift(200, 300);
    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledWith("open");
  });

  it("does not take a click away from what was tapped: only the window hears the finger lift", () => {
    const clicked = vi.fn();
    render(
      <div onClick={clicked}>
        <Pad onSwipe={() => undefined} />
      </div>,
    );
    down(10, 300);
    lift(12, 300);
    fireEvent.click(screen.getByTestId("pad"));
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});

describe("a Mac that is back", () => {
  type Link = "connecting" | "live" | "down";
  const paired = (link: Link): MacView => ({ phase: "paired", link }) as unknown as MacView;
  const machines = (...views: MacView[]): Machines => ({ entries: views.map((view, i) => ({ id: `mac${i}`, remote: { view } as unknown as MacRemote })) }) as unknown as Machines;

  function watch(initial: Machines | null) {
    const back = vi.fn();
    const view = renderHook((props: { machines: Machines | null }) => useBackOnline(props.machines, back), { initialProps: { machines: initial } });
    return { back, step: (next: Machines | null) => view.rerender({ machines: next }) };
  }

  it("is said once each time a Mac that was connected, was lost, and is connected again", () => {
    const { back, step } = watch(machines(paired("live")));
    expect(back).not.toHaveBeenCalled();
    step(machines(paired("down")));
    expect(back).not.toHaveBeenCalled();
    step(machines(paired("down")));
    step(machines(paired("live")));
    expect(back).toHaveBeenCalledTimes(1);
    step(machines(paired("live")));
    expect(back).toHaveBeenCalledTimes(1);
    step(machines(paired("down")));
    step(machines(paired("live")));
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("is not said for a Mac that was never connected and now is, nor for one that is only being reached again", () => {
    const { back, step } = watch(machines(paired("connecting")));
    step(machines(paired("live")));
    expect(back).not.toHaveBeenCalled();
    step(machines(paired("connecting")));
    step(machines(paired("live")));
    expect(back).not.toHaveBeenCalled();
  });

  it("follows each Mac on its own", () => {
    const { back, step } = watch(machines(paired("live"), paired("live")));
    step(machines(paired("down"), paired("live")));
    step(machines(paired("down"), paired("down")));
    step(machines(paired("live"), paired("down")));
    expect(back).toHaveBeenCalledTimes(1);
    step(machines(paired("live"), paired("live")));
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("is quiet before the Macs are listed, and for a Mac that is not paired", () => {
    const { back, step } = watch(null);
    step(machines({ phase: "checking" }));
    step(machines(paired("live")));
    step(machines({ phase: "unpaired", failed: null }));
    step(null);
    expect(back).not.toHaveBeenCalled();
  });
});

describe("interactive sheet and drawer drag (useSheetDrag, M3)", () => {
  function stubRect(el: Element, rect: Partial<DOMRect>) {
    const full: DOMRect = {
      top: 0,
      left: 0,
      right: rect.width ?? 400,
      bottom: rect.height ?? 400,
      width: rect.width ?? 400,
      height: rect.height ?? 400,
      x: rect.left ?? 0,
      y: rect.top ?? 0,
      toJSON: () => ({}),
      ...rect,
    };
    return vi.spyOn(el, "getBoundingClientRect").mockReturnValue(full);
  }

  function SheetHarness({
    direction = "down",
    enabled = true,
    onComplete,
    now,
    from,
    withScroller = true,
  }: {
    direction?: SheetDragDirection;
    enabled?: boolean;
    onComplete: () => void;
    now?: () => number;
    from?: (x: number, y: number) => boolean;
    withScroller?: boolean;
  }) {
    const surface = useRef<HTMLDivElement>(null);
    const scrim = useRef<HTMLDivElement>(null);
    const handle = useRef<HTMLDivElement>(null);
    const scroller = useRef<HTMLDivElement>(null);
    const drag = useSheetDrag({
      direction,
      surface,
      scrim,
      handle: direction === "down" ? handle : undefined,
      scroller: direction === "down" && withScroller ? scroller : undefined,
      enabled,
      from,
      onComplete,
      now,
    });
    return (
      <div data-testid="host" {...(direction === "right-edge" ? drag : {})}>
        <div ref={scrim} data-testid="scrim" />
        <div ref={surface} data-testid="surface" {...(direction === "right-edge" ? {} : drag)}>
          <div ref={handle} data-testid="handle">
            Header
          </div>
          <div ref={scroller} data-testid="scroller">
            <button type="button" data-testid="inner-btn">
              Row
            </button>
          </div>
        </div>
      </div>
    );
  }

  it("follows the finger 1:1 downward, rubber-bands upward, returns at 44% with Glide, and completes at 46%", () => {
    vi.useFakeTimers();
    let t = 0;
    const onComplete = vi.fn();
    render(<SheetHarness onComplete={onComplete} now={() => t} />);
    const surface = screen.getByTestId("surface");
    const scrim = screen.getByTestId("scrim");
    const handle = screen.getByTestId("handle");
    stubRect(surface, { width: 400, height: 400 });
    stubRect(handle, { top: 0, bottom: 48, width: 400, height: 48 });

    // 44% slow drag (176 / 400 = 0.44): follows 1:1, does not close, springs back with Glide.
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 200;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 160 });
    expect(surface.getAttribute("data-motion")).toBe("drag");
    expect(surface.style.transform).toBe("translateY(60px)");
    expect(Number(scrim.style.opacity)).toBeCloseTo(1 - 60 / 400, 3);

    t = 700;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 276 });
    expect(surface.style.transform).toBe("translateY(176px)");

    // Pause before lifting so velocity is 0 (pure distance check at 44%).
    t = 900;
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 276 });
    expect(onComplete).not.toHaveBeenCalled();
    expect(surface.getAttribute("data-motion")).toBe("return");
    expect(surface.style.transform).toBe("");
    act(() => {
      vi.advanceTimersByTime(SHEET_GLIDE_MS + 50);
    });
    expect(surface.getAttribute("data-motion")).toBeNull();

    // Rubber-band when pulled upward past rest on the handle: gives way less than raw travel.
    t = 1000;
    fireEvent.pointerDown(handle, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 200, button: 0 });
    t = 1050;
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 120 });
    const match = /translateY\((-?[\d.]+)px\)/.exec(surface.style.transform);
    expect(match).not.toBeNull();
    const upOffset = Number(match![1]);
    expect(upOffset).toBeLessThan(0);
    expect(Math.abs(upOffset)).toBeLessThan(40);
    t = 1200;
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 120 });
    expect(onComplete).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(SHEET_GLIDE_MS + 50);
    });

    // 46% slow drag (184 / 400 = 0.46): completes cleanly.
    t = 2000;
    fireEvent.pointerDown(handle, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 2500;
    fireEvent.pointerMove(window, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 284 });
    expect(surface.style.transform).toBe("translateY(184px)");
    t = 2700;
    fireEvent.pointerUp(window, { pointerId: 3, pointerType: "touch", clientX: 100, clientY: 284 });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("closes on a flick faster than 0.5 px/ms even when dragged well under 45%", () => {
    let t = 0;
    const onComplete = vi.fn();
    render(<SheetHarness onComplete={onComplete} now={() => t} />);
    const surface = screen.getByTestId("surface");
    const handle = screen.getByTestId("handle");
    stubRect(surface, { width: 400, height: 400 });
    stubRect(handle, { top: 0, bottom: 48, width: 400, height: 48 });

    // 60px (only 15% of 400px) in 60ms = 1.0 px/ms > 0.5 px/ms -> flick closes.
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 30;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 130 });
    t = 60;
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 160 });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("never closes on pointercancel or when interrupted by a second finger, and glides back to rest", () => {
    let t = 0;
    const onComplete = vi.fn();
    render(<SheetHarness onComplete={onComplete} now={() => t} />);
    const surface = screen.getByTestId("surface");
    const handle = screen.getByTestId("handle");
    stubRect(surface, { width: 400, height: 400 });
    stubRect(handle, { top: 0, bottom: 48, width: 400, height: 48 });

    // pointercancel past 60% never closes.
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 200;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 360 });
    expect(surface.style.transform).toBe("translateY(260px)");
    fireEvent.pointerCancel(window, { pointerId: 1, pointerType: "touch" });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 360 });
    expect(onComplete).not.toHaveBeenCalled();
    expect(surface.getAttribute("data-motion")).toBe("return");
    expect(surface.style.transform).toBe("");

    // Second finger landing while primary finger is past 60% aborts safely back to rest and never closes.
    t = 500;
    fireEvent.pointerDown(handle, { pointerId: 4, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 650;
    fireEvent.pointerMove(window, { pointerId: 4, pointerType: "touch", clientX: 100, clientY: 350 });
    fireEvent.pointerDown(window, { pointerId: 5, pointerType: "touch", clientX: 200, clientY: 200, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 4, pointerType: "touch", clientX: 100, clientY: 360 });
    fireEvent.pointerUp(window, { pointerId: 5, pointerType: "touch", clientX: 200, clientY: 360 });
    expect(onComplete).not.toHaveBeenCalled();
    expect(surface.getAttribute("data-motion")).toBe("return");
  });

  it("lets a drag that begins in scrolled text scroll the sheet instead of dragging or closing it", () => {
    let t = 0;
    const onComplete = vi.fn();
    render(<SheetHarness onComplete={onComplete} now={() => t} />);
    const surface = screen.getByTestId("surface");
    const handle = screen.getByTestId("handle");
    const scroller = screen.getByTestId("scroller");
    stubRect(surface, { width: 400, height: 400 });
    stubRect(handle, { top: 0, bottom: 48, width: 400, height: 48 });

    // Scrolled down: dragging down inside scroller does NOT move or close the sheet.
    scroller.scrollTop = 60;
    fireEvent.pointerDown(scroller, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 160, button: 0 });
    t = 50;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 380 });
    expect(surface.style.transform).toBe("");
    expect(surface.getAttribute("data-motion")).toBeNull();
    t = 100;
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 380 });
    expect(onComplete).not.toHaveBeenCalled();

    // Dragging the fixed handle while the list is scrolled still follows and closes.
    t = 200;
    fireEvent.pointerDown(handle, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 20, button: 0 });
    t = 250;
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 240 });
    expect(surface.style.transform).toBe("translateY(220px)");
    t = 300;
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 100, clientY: 240 });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("tracks modal drawers 1:1 horizontally on close and edge-open and skips bounce under reduced motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("prefers-reduced-motion"),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    let t = 0;
    const onOpen = vi.fn();
    render(<SheetHarness direction="right-edge" onComplete={onOpen} now={() => t} from={(x) => x <= 24} />);
    const host = screen.getByTestId("host");
    const surface = screen.getByTestId("surface");
    stubRect(surface, { width: 300, height: 700 });

    // Edge swipe right 100px (< 45% of 300px = 135px), slow: tracks 1:1 from -300 -> -200, then snaps straight back with no Glide under reduced motion.
    fireEvent.pointerDown(host, { pointerId: 1, pointerType: "touch", clientX: 10, clientY: 300, button: 0 });
    t = 400;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 110, clientY: 302 });
    expect(surface.style.transform).toBe("translateX(-200px)");
    t = 600;
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 110, clientY: 302 });
    expect(onOpen).not.toHaveBeenCalled();
    expect(surface.getAttribute("data-motion")).toBeNull();
    expect(surface.style.transform).toBe("");

    // Edge swipe right 150px (50% > 45%): completes and opens drawer.
    t = 1000;
    fireEvent.pointerDown(host, { pointerId: 2, pointerType: "touch", clientX: 10, clientY: 300, button: 0 });
    t = 1400;
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: "touch", clientX: 160, clientY: 300 });
    expect(surface.style.transform).toBe("translateX(-150px)");
    t = 1600;
    fireEvent.pointerUp(window, { pointerId: 2, pointerType: "touch", clientX: 160, clientY: 300 });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("aborts cleanly when disabled mid-drag without calling onComplete", () => {
    let t = 0;
    const onComplete = vi.fn();
    const view = render(<SheetHarness enabled onComplete={onComplete} now={() => t} />);
    const surface = screen.getByTestId("surface");
    const handle = screen.getByTestId("handle");
    stubRect(surface, { width: 400, height: 400 });
    stubRect(handle, { top: 0, bottom: 48, width: 400, height: 48 });

    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    t = 100;
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 320 });
    expect(surface.style.transform).toBe("translateY(220px)");

    // Sheet becomes busy / modal opens mid-drag.
    view.rerender(<SheetHarness enabled={false} onComplete={onComplete} now={() => t} />);
    expect(surface.style.transform).toBe("");
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 350 });
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe("useSheetExit and useSheetLeaving (<= 250 ms close slide)", () => {
  it("slides out within SHEET_CLOSE_MS, answers double-close once, and closes immediately under reduced motion", () => {
    vi.useFakeTimers();
    const close = vi.fn();
    function Box() {
      const surface = useRef<HTMLDivElement>(null);
      const scrim = useRef<HTMLDivElement>(null);
      const { closing, requestClose } = useSheetExit(surface, scrim, { close });
      return (
        <>
          <div ref={scrim} data-testid="scrim" />
          <div ref={surface} data-testid="surface" data-closing={closing || undefined} />
          <button type="button" data-testid="close-btn" onClick={requestClose}>
            Close
          </button>
        </>
      );
    }
    const view = render(<Box />);
    fireEvent.click(screen.getByTestId("close-btn"));
    fireEvent.click(screen.getByTestId("close-btn"));
    expect(screen.getByTestId("surface").getAttribute("data-motion")).toBe("close");
    expect(close).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();

    // Under reduced motion, closes synchronously on the same tick.
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("prefers-reduced-motion"),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const instant = vi.fn();
    function InstantBox() {
      const surface = useRef<HTMLDivElement>(null);
      const scrim = useRef<HTMLDivElement>(null);
      const { requestClose } = useSheetExit(surface, scrim, { close: instant });
      return (
        <>
          <div ref={scrim} />
          <div ref={surface} />
          <button type="button" data-testid="close-instant" onClick={requestClose}>
            Close
          </button>
        </>
      );
    }
    render(<InstantBox />);
    fireEvent.click(screen.getByTestId("close-instant"));
    expect(instant).toHaveBeenCalledTimes(1);
  });

  it("holds a leaving snapshot for SHEET_CLOSE_MS, bumps seq on reopen, and drops immediately when dropNow is true", () => {
    vi.useFakeTimers();
    const initial: { current: { id: string } | null; dropNow: boolean } = { current: { id: "a" }, dropNow: false };
    const { result, rerender } = renderHook(
      (props: { current: { id: string } | null; dropNow: boolean }) => useSheetLeaving(props.current, props.dropNow),
      { initialProps: initial },
    );
    expect(result.current.value).toEqual({ id: "a" });
    expect(result.current.leaving).toBe(false);
    const seq1 = result.current.seq;

    // Closing enters leaving for at most SHEET_CLOSE_MS.
    rerender({ current: null, dropNow: false });
    expect(result.current.value).toEqual({ id: "a" });
    expect(result.current.leaving).toBe(true);
    expect(result.current.seq).toBe(seq1);

    // Reopening during leaving immediately replaces with fresh seq.
    rerender({ current: { id: "b" }, dropNow: false });
    expect(result.current.value).toEqual({ id: "b" });
    expect(result.current.leaving).toBe(false);
    expect(result.current.seq).toBe(seq1 + 1);

    // Closing with dropNow (sign-out / workspace switch / AskSheet) drops immediately.
    rerender({ current: null, dropNow: true });
    expect(result.current.value).toBeNull();
    expect(result.current.leaving).toBe(false);
  });

  it("stays pure under React StrictMode double-renders without losing the leaving snapshot or looping on inline objects", () => {
    vi.useFakeTimers();
    const initial: { current: { id: string } | null; dropNow: boolean } = { current: { id: "a" }, dropNow: false };
    const { result, rerender } = renderHook(
      (props: { current: { id: string } | null; dropNow: boolean }) => useSheetLeaving(props.current, props.dropNow),
      { initialProps: initial, wrapper: StrictMode },
    );
    expect(result.current.value).toEqual({ id: "a" });
    expect(result.current.leaving).toBe(false);

    // Fresh object reference while open updates the committed snapshot without triggering an extra state transition.
    rerender({ current: { id: "a-fresh" }, dropNow: false });
    expect(result.current.value).toEqual({ id: "a-fresh" });
    expect(result.current.leaving).toBe(false);

    // Closing under StrictMode invokes render twice before commit and must still preserve the snapshot.
    rerender({ current: null, dropNow: false });
    expect(result.current.value).toEqual({ id: "a-fresh" });
    expect(result.current.leaving).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SHEET_CLOSE_MS);
    });
    expect(result.current.value).toBeNull();
    expect(result.current.leaving).toBe(false);

    // Reopening from closed, then closing again under StrictMode preserves the new snapshot cleanly.
    rerender({ current: { id: "b" }, dropNow: false });
    expect(result.current.value).toEqual({ id: "b" });
    expect(result.current.leaving).toBe(false);
    rerender({ current: null, dropNow: false });
    expect(result.current.value).toEqual({ id: "b" });
    expect(result.current.leaving).toBe(true);
  });
});
