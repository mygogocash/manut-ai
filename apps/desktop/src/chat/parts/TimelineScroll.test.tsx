// @vitest-environment jsdom
// Manual scroll-lock disengagement, live streaming row ResizeObserver tracking, and immediate Jump-to-latest
// visibility in the chat timeline.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot, ChatOpenResult } from "../../lib/protocol";
import { getStore } from "../../state/store";
import { Timeline } from "./Timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 29, 9, 0);
const S = NOW / 1000;
const BOT_KEY = "buddy";
const BOT: Bot = {
  name: BOT_KEY,
  display_name: "Manut",
  description: "",
  is_default: true,
  model: "m",
  provider: "openai",
  status: "online",
  running: false,
};

type Row = ChatOpenResult["messages"][number];
const userMsg = (n: number, text: string): Row => ({ id: `u${n}`, role: "user", text, ts: S + n });
const botMsg = (n: number, text: string): Row => ({ id: `a${n}`, role: "assistant", text, ts: S + n });

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  disconnected = false;
  constructor(private readonly cb: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.add(el);
  }
  unobserve(el: Element): void {
    this.observed.delete(el);
  }
  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }
  fire(): void {
    if (!this.disconnected) this.cb([], this);
  }
}

interface ScrollModel {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}

/** Binds browser-accurate clamped scroll geometry onto a jsdom element so assigning `scrollTop = scrollHeight`
 *  clamps to `max(0, scrollHeight - clientHeight)` just as a real layout engine does. */
function attachScrollModel(el: HTMLElement, initial: { scrollHeight: number; clientHeight: number; scrollTop?: number }): ScrollModel {
  let _sh = initial.scrollHeight;
  let _ch = initial.clientHeight;
  let _st = Math.min(Math.max(0, initial.scrollTop ?? Math.max(0, _sh - _ch)), Math.max(0, _sh - _ch));
  const model: ScrollModel = {
    get scrollHeight() {
      return _sh;
    },
    set scrollHeight(v: number) {
      _sh = v;
      _st = Math.min(_st, Math.max(0, _sh - _ch));
    },
    get clientHeight() {
      return _ch;
    },
    set clientHeight(v: number) {
      _ch = v;
      _st = Math.min(_st, Math.max(0, _sh - _ch));
    },
    get scrollTop() {
      return _st;
    },
    set scrollTop(v: number) {
      _st = Math.min(Math.max(0, v), Math.max(0, _sh - _ch));
    },
  };
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, get: () => model.scrollHeight },
    clientHeight: { configurable: true, get: () => model.clientHeight },
    scrollTop: {
      configurable: true,
      get: () => model.scrollTop,
      set: (v: number) => {
        model.scrollTop = v;
      },
    },
  });
  el.scrollTo = (opts?: ScrollToOptions | number, y?: number) => {
    const top = typeof opts === "number" ? (y ?? 0) : (opts?.top ?? 0);
    model.scrollTop = top;
  };
  return model;
}

describe("Timeline manual scroll-lock disengagement and immediate Jump pill", () => {
  let host: HTMLDivElement;
  let root: Root;
  const dispatch = getStore().dispatch;

  const timeline = () => host.querySelector<HTMLDivElement>('[data-testid="timeline"]')!;
  const jumpPill = () => host.querySelector<HTMLButtonElement>('[data-testid="jump-bottom"]');

  beforeEach(() => {
    setLang("en");
    FakeResizeObserver.instances = [];
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    dispatch({ type: "conn", status: "open" });
    dispatch({ type: "bots", bots: [BOT] });
    dispatch({
      type: "chat.opened",
      bot: BOT_KEY,
      res: {
        session_id: "s1",
        messages: [userMsg(1, "Question one"), botMsg(2, "Answer one")],
        running: false,
        model: "m",
        provider: "openai",
        reasoning: "",
      },
      now: NOW,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    dispatch({ type: "chat.forget", bot: BOT_KEY });
    dispatch({ type: "bots", bots: [] });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("disengages scroll lock and shows Jump to latest immediately on a small upward scroll (< 40 px and << clientHeight)", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    // Sync lastTop at bottom via a bottom scroll event.
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).toBeNull();

    // Small upward scroll of 15 px (inside the old 40 px re-pin trap and far below clientHeight = 600 px).
    act(() => {
      geom.scrollTop = 1385;
      el.dispatchEvent(new Event("scroll"));
    });

    // Jump to latest appears immediately without waiting for a full viewport scroll.
    expect(jumpPill()).not.toBeNull();
    expect(jumpPill()!.textContent).toBe("Jump to latest");

    // Next streaming token arrives and makes the column taller: viewport MUST NOT yank back down.
    act(() => {
      geom.scrollHeight = 2120;
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "First streaming line\n" } });
    });
    expect(geom.scrollTop).toBe(1385);
    expect(jumpPill()).not.toBeNull();
  });

  it("disengages scroll lock immediately on upward wheel before a scroll event fires, so streaming never yanks back", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });

    // Upward wheel nudge at the very bottom before the browser dispatches scroll.
    act(() => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -12, bubbles: true, cancelable: true }));
    });

    // Streaming grows immediately on the next tick: must stay at 1400 (not jump to 1520).
    act(() => {
      geom.scrollHeight = 2120;
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "Streaming line\n" } });
    });
    expect(geom.scrollTop).toBe(1400);
    expect(jumpPill()).not.toBeNull();
  });

  it("disengages scroll lock on upward touch scroll intent (finger moving down) before streaming grows", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });

    const mkTouchEvent = (type: string, clientY: number, clientX = 100) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "touches", { value: [{ clientX, clientY }] });
      return ev;
    };
    act(() => {
      el.dispatchEvent(mkTouchEvent("touchstart", 300, 100));
      el.dispatchEvent(mkTouchEvent("touchmove", 320, 102));
    });

    act(() => {
      geom.scrollHeight = 2150;
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "Touch streaming line\n" } });
    });
    expect(geom.scrollTop).toBe(1400);
    expect(jumpPill()).not.toBeNull();
  });

  it("observes the live streaming row in ResizeObserver: follows growth while pinned and never yanks while detached", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });

    // Start turn in render 1 (without streaming text yet), then deliver delta in render 2 so `items` does NOT change
    // when the live streaming row mounts — verifying ResizeObserver attaches specifically to the new streaming row.
    act(() => {
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
    });
    expect(el.querySelector('[data-kind="streaming"]')).toBeNull();
    act(() => {
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "Streaming paragraph\n" } });
    });
    const streamingRow = el.querySelector<HTMLElement>('[data-kind="streaming"]');
    expect(streamingRow).not.toBeNull();

    // Active ResizeObserver must observe the newly mounted streaming row.
    const activeObservers = FakeResizeObserver.instances.filter((ro) => !ro.disconnected);
    expect(activeObservers.some((ro) => ro.observed.has(streamingRow!))).toBe(true);

    // While pinned, growing the streaming row keeps viewport smoothly at bottom.
    act(() => {
      geom.scrollHeight = 2250;
      for (const ro of activeObservers) ro.fire();
    });
    expect(geom.scrollTop).toBe(1650);

    // User scrolls up 20 px to detach, then streaming row grows again: ResizeObserver must NOT yank back down.
    act(() => {
      geom.scrollTop = 1630;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).not.toBeNull();
    act(() => {
      geom.scrollHeight = 2500;
      for (const ro of activeObservers) ro.fire();
    });
    expect(geom.scrollTop).toBe(1630);
    expect(jumpPill()).not.toBeNull();
  });

  it("stays pinned on column reflow and content shrink, and re-pins cleanly when scrolling down or clicking Jump", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });

    // Reflow: scrollHeight grows while scrollTop stays unchanged (not scrolling up) -> stays pinned, no pill flash.
    act(() => {
      geom.scrollHeight = 2200;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).toBeNull();
    act(() => {
      for (const ro of FakeResizeObserver.instances.filter((r) => !r.disconnected)) ro.fire();
    });
    expect(geom.scrollTop).toBe(1600);

    // Content shrink: scrollHeight shrinks and browser clamps scrollTop to exact bottom (dist = 0) -> stays pinned.
    act(() => {
      geom.scrollHeight = 1800;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(geom.scrollTop).toBe(1200);
    expect(jumpPill()).toBeNull();

    // Scroll up 25 px -> detaches and shows pill; arriving message increments unread counter without yanking.
    act(() => {
      geom.scrollTop = 1175;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()!.textContent).toBe("Jump to latest");
    act(() => {
      geom.scrollHeight = 1900;
      dispatch({ type: "event", now: NOW + 2000, ev: { event: "message", bot: BOT_KEY, id: "a3", text: "Late arrival" } });
    });
    expect(geom.scrollTop).toBe(1175);
    expect(jumpPill()!.textContent).toBe("Jump to latest · 1 new");

    // Clicking Jump to latest goes to bottom, hides pill, and re-enables auto-follow.
    act(() => {
      jumpPill()!.click();
    });
    expect(geom.scrollTop).toBe(1300);
    expect(jumpPill()).toBeNull();

    // Detach again, then verify scrolling up inside the bottom 40 px zone and partial downward scrolling stay detached.
    act(() => {
      geom.scrollTop = 1275;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).not.toBeNull();
    // Scrolling further UP inside the bottom 40 px zone stays detached.
    act(() => {
      geom.scrollTop = 1265;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).not.toBeNull();
    // Partial downward scroll (still 20 px above bottom) stays detached.
    act(() => {
      geom.scrollTop = 1280;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).not.toBeNull();
    // Scrolling all the way down to bottom re-pins and hides pill.
    act(() => {
      geom.scrollTop = 1300;
      el.dispatchEvent(new Event("scroll"));
    });
    expect(jumpPill()).toBeNull();
  });

  it("never detaches on horizontal, shiftKey, or defaultPrevented wheel events or horizontal touchmove gestures", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });

    // Horizontal/diagonal trackpad swipe over wide content (|deltaX| >= |deltaY|).
    act(() => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaX: -30, deltaY: -6, bubbles: true, cancelable: true }));
    });
    // Shift+wheel horizontal scroll.
    act(() => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaX: 0, deltaY: -24, shiftKey: true, bubbles: true, cancelable: true }));
    });
    // Prevented wheel event from a child handler.
    const preventedWheel = new WheelEvent("wheel", { deltaX: 0, deltaY: -24, bubbles: true, cancelable: true });
    preventedWheel.preventDefault();
    act(() => {
      el.dispatchEvent(preventedWheel);
    });
    // Horizontal touchmove swipe (|dx| >= dy) and defaultPrevented vertical touchmove.
    const mkTouch = (type: string, clientX: number, clientY: number, prevent = false) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "touches", { value: [{ clientX, clientY }] });
      if (prevent) ev.preventDefault();
      return ev;
    };
    act(() => {
      el.dispatchEvent(mkTouch("touchstart", 100, 300));
      el.dispatchEvent(mkTouch("touchmove", 150, 308));
      el.dispatchEvent(mkTouch("touchmove", 150, 340, true));
      el.dispatchEvent(new Event("touchend", { bubbles: true }));
    });

    // Because none of those gestures detached `pinned`, new streaming content still auto-follows to bottom.
    act(() => {
      geom.scrollHeight = 2200;
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "Still pinned line\n" } });
    });
    expect(geom.scrollTop).toBe(1600);
    expect(jumpPill()).toBeNull();
  });

  it("detaches before upward smooth scroll when clicking the pinned own-message header so streaming never yanks back", () => {
    act(() => root.render(<Timeline bot={BOT} />));
    const el = timeline();
    const geom = attachScrollModel(el, { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    const userRow = el.querySelector<HTMLElement>('[data-item="u1"]')!;
    const scrollIntoView = vi.fn();
    userRow.scrollIntoView = scrollIntoView;
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 700,
      left: 0,
      right: 800,
      width: 800,
      height: 600,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });
    vi.spyOn(userRow, "getBoundingClientRect").mockReturnValue({
      top: -120,
      bottom: -40,
      left: 0,
      right: 800,
      width: 800,
      height: 80,
      x: 0,
      y: -120,
      toJSON: () => ({}),
    });

    // Measure while pinned at bottom so the pinned own-message header appears.
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });
    const pinnedBtn = host.querySelector<HTMLButtonElement>('[data-testid="pinned-own"]');
    expect(pinnedBtn).not.toBeNull();

    // Clicking the pinned header detaches pinned before smooth-scrolling up to the prompt.
    act(() => {
      pinnedBtn!.click();
    });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    // Streaming growth immediately afterwards must NOT yank scrollTop down to the bottom.
    act(() => {
      geom.scrollHeight = 2300;
      dispatch({ type: "event", now: NOW + 1000, ev: { event: "turn.start", bot: BOT_KEY } });
      dispatch({ type: "event", now: NOW + 1100, ev: { event: "delta", bot: BOT_KEY, text: "Streaming after pin click\n" } });
    });
    expect(geom.scrollTop).toBe(1400);
    expect(jumpPill()).not.toBeNull();
  });
});
