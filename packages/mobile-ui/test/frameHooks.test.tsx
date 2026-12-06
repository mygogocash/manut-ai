// The frame's small hooks (src/frame/hooks.ts, item 330): the clock the pages' times are read against, how much of the screen
// the keyboard covers, whether the screen is a tablet's, one finger's swipe, and the note that a Mac is back.
import type { MacRemote, Machines, MacView } from "@manut/machine-client";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOCK_MS, TABLET, useBackOnline, useKeyboardInset, useNow, useSwipe, useWide } from "../src/frame/hooks";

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
    step(machines({ phase: "checking" } as MacView));
    step(machines(paired("live")));
    step(machines({ phase: "unpaired", failed: null } as MacView));
    step(null);
    expect(back).not.toHaveBeenCalled();
  });
});
