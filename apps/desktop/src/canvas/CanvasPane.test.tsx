// @vitest-environment jsdom
// The canvas's pane (item 325): Esc closes it unless something inside took the key, the focus goes back to what opened it, and
// the divider keeps both sides at 320px or more, by pointer and by keys.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { CanvasPane } from "./CanvasPane";
import { canvasOver, clampCanvas, readCanvasWidth, saveCanvasWidth } from "./width";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("how wide the canvas may be", () => {
  it("keeps the canvas and the chat beside it at 320px or more", () => {
    expect(clampCanvas(100, 1200)).toBe(320);
    expect(clampCanvas(1000, 1200)).toBe(880);
    expect(clampCanvas(500.4, 1200)).toBe(500);
  });

  it("shows the canvas over the chat in a room too narrow for both", () => {
    expect(canvasOver(639)).toBe(true);
    expect(canvasOver(640)).toBe(false);
  });

  it("keeps a dragged width on this computer, forgets it on request, and ignores one under the minimum", () => {
    saveCanvasWidth(512.6);
    expect(readCanvasWidth()).toBe(513);
    saveCanvasWidth(null);
    expect(readCanvasWidth()).toBeNull();
    localStorage.setItem("manut.canvasWidth", "100");
    expect(readCanvasWidth()).toBeNull();
    localStorage.removeItem("manut.canvasWidth");
  });
});

describe("the canvas pane", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const press = (key: string, at: Element, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => {
      at.dispatchEvent(event);
    });
    return event;
  };

  beforeEach(() => {
    setLang("en");
    localStorage.removeItem("manut.canvasWidth");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  /** A chat's box and the button that opens the canvas, then the canvas beside them, as App draws it inside the stage. */
  function open(onClose: () => void, inside: React.ReactNode = <input data-testid="inner" />) {
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <textarea data-testid="composer" />
          <button type="button" data-testid="opener">
            Open
          </button>
        </div>,
      ),
    );
    q("opener").focus();
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <textarea data-testid="composer" />
          <button type="button" data-testid="opener">
            Open
          </button>
          <CanvasPane label="Job, beside the chat" onClose={onClose}>
            {inside}
          </CanvasPane>
        </div>,
      ),
    );
  }

  /** The same page with the canvas gone, as App draws it once the store closed it. */
  function close() {
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <textarea data-testid="composer" />
          <button type="button" data-testid="opener">
            Open
          </button>
        </div>,
      ),
    );
  }

  it("is a named region that takes the focus when it opens", () => {
    open(vi.fn());
    expect(q("canvas").getAttribute("aria-label")).toBe("Job, beside the chat");
    expect(document.activeElement).toBe(q("canvas"));
  });

  it("closes on Esc from anywhere inside it, and gives the focus back to what opened it", () => {
    const onClose = vi.fn();
    open(onClose);
    q("inner").focus();
    const e = press("Escape", q("inner"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    close();
    expect(document.activeElement).toBe(q("opener"));
  });

  it("leaves an Esc that something inside took first, and one that ends a composition", () => {
    const onClose = vi.fn();
    open(onClose, <input data-testid="inner" onKeyDown={(e) => e.key === "Escape" && e.preventDefault()} />);
    press("Escape", q("inner"));
    expect(onClose).not.toHaveBeenCalled();
    open(onClose, <input data-testid="inner2" />);
    press("Escape", q("inner2"), { isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("gives the focus to the chat's box when what opened it is gone", () => {
    open(vi.fn());
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <textarea data-testid="composer" />
        </div>,
      ),
    );
    expect(document.activeElement).toBe(q("composer"));
  });

  it("has a divider that is a focusable vertical separator, which ← widens and → narrows within the limits, and Enter resets", () => {
    open(vi.fn());
    const divider = q("canvas-divider");
    expect(divider.getAttribute("role")).toBe("separator");
    expect(divider.getAttribute("aria-orientation")).toBe("vertical");
    expect(divider.tabIndex).toBe(0);
    // jsdom lays nothing out: the room and the canvas measure as 1000px and 400px
    host.querySelector<HTMLElement>('[data-testid="stage"]')!.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect;
    q("canvas").getBoundingClientRect = () => ({ width: 400 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    // its range is in the canvas's own pixels: the widest leaves the chat its 320 (CodeRabbit on #527)
    expect([divider.getAttribute("aria-valuemin"), divider.getAttribute("aria-valuenow"), divider.getAttribute("aria-valuemax")]).toEqual(["320", "400", "680"]);
    press("ArrowLeft", divider);
    expect(readCanvasWidth()).toBe(416);
    q("canvas").getBoundingClientRect = () => ({ width: 670 }) as DOMRect;
    press("ArrowLeft", divider, { shiftKey: true });
    // 670 + 64 would leave the chat 266px: held at 680, which leaves it 320
    expect(readCanvasWidth()).toBe(680);
    expect(q("canvas").style.flexBasis).toBe("680px");
    press("Enter", divider);
    expect(readCanvasWidth()).toBeNull();
    expect(q("canvas").style.flexBasis).toBe("");
  });

  /** The canvas showing `shows`, with what is inside it, beside the chat. */
  const draw = (shows: string, inside: React.ReactNode, onOver?: (over: boolean) => void) =>
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <textarea data-testid="composer" />
          <CanvasPane label="Job, beside the chat" onClose={vi.fn()} shows={shows} onOver={onOver}>
            {inside}
          </CanvasPane>
        </div>,
      ),
    );

  it("measures the stage, not a box-less `display: contents` slot around it, so a narrow stage still covers and a wide one is sized", () => {
    act(() =>
      root.render(
        <div className="stage" data-testid="stage">
          <div data-testid="slot" style={{ display: "contents" }}>
            <CanvasPane label="Job, beside the chat" onClose={vi.fn()} shows="job:a">
              <p />
            </CanvasPane>
          </div>
        </div>,
      ),
    );
    // A real browser gives the slot no box; jsdom has no layout, so say so.
    q("slot").getBoundingClientRect = () => ({ width: 0 }) as DOMRect;
    const stage = host.querySelector<HTMLElement>('[data-testid="stage"]')!;
    stage.getBoundingClientRect = () => ({ width: 600 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(q("canvas").dataset.over).toBe("true");
    stage.getBoundingClientRect = () => ({ width: 1600 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(q("canvas").dataset.over).not.toBe("true");
  });

  it("takes the focus back when another job replaces the one whose button had it (Replay's Open), so Esc still reaches it", () => {
    draw("job:a", <button data-testid="replay-open">Open</button>);
    q("replay-open").focus();
    draw("job:b", <p>the other job</p>);
    expect(document.activeElement).toBe(q("canvas"));
  });

  it("leaves the focus where it is inside the canvas when the job shown changes, and on a re-read of the same job", () => {
    draw("job:a", <input data-testid="inner" />);
    q("inner").focus();
    draw("job:a", <input data-testid="inner" />);
    expect(document.activeElement).toBe(q("inner"));
    draw("draft:a", <input data-testid="inner" />);
    expect(document.activeElement).toBe(q("inner"));
  });

  it("takes the focus when the room narrows and it begins to cover the page while the focus is on the chat's box, so Esc still reaches it", () => {
    draw("job:a", <p />);
    q("composer").focus();
    host.querySelector<HTMLElement>('[data-testid="stage"]')!.getBoundingClientRect = () => ({ width: 600 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(q("canvas").dataset.over).toBe("true");
    expect(document.activeElement).toBe(q("canvas"));
  });

  it("says when it covers the page in a room too narrow for both, so the page takes no focus, and that it no longer does when it closes", () => {
    const onOver = vi.fn();
    draw("job:a", <p />, onOver);
    host.querySelector<HTMLElement>('[data-testid="stage"]')!.getBoundingClientRect = () => ({ width: 600 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(q("canvas").dataset.over).toBe("true");
    expect(onOver).toHaveBeenLastCalledWith(true);
    host.querySelector<HTMLElement>('[data-testid="stage"]')!.getBoundingClientRect = () => ({ width: 1200 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(onOver).toHaveBeenLastCalledWith(false);
    draw("job:a", <p />, onOver);
    host.querySelector<HTMLElement>('[data-testid="stage"]')!.getBoundingClientRect = () => ({ width: 600 }) as DOMRect;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(onOver).toHaveBeenLastCalledWith(true);
    close();
    expect(onOver).toHaveBeenLastCalledWith(false);
  });

  it("lets onEscape consume Esc before closing, and calls onOtherKey on non-Escape keys outside composition", () => {
    const onClose = vi.fn();
    const onEscape = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    const onOtherKey = vi.fn();
    act(() =>
      root.render(
        <div data-testid="stage">
          <CanvasPane label="Job, beside the chat" onClose={onClose} onEscape={onEscape} onOtherKey={onOtherKey}>
            <input data-testid="inner" />
          </CanvasPane>
        </div>,
      ),
    );
    const first = press("Escape", q("canvas"));
    expect(first.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    press("a", q("inner"));
    expect(onOtherKey).toHaveBeenCalledTimes(1);
    press("a", q("inner"), { isComposing: true });
    expect(onOtherKey).toHaveBeenCalledTimes(1);
    press("Escape", q("canvas"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
