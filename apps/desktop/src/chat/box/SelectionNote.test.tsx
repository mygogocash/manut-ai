// @vitest-environment jsdom
// 1-click Quote-to-Reply and Add-a-note flows in SelectionNote:
// - Assistant reply selections (.msg.a .b) offer 1-click Reply beside Add a note
// - Diff/test/preview selections ([data-note-source]) and custom NoteTarget panels offer Add a note only
// - Pressing Escape dismisses the floating selection toolbar cleanly
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDraftShop } from "../../app/draftScope";
import { setLang } from "../../i18n";
import { getCarried, noteChip, NOTES_MAX, setCarried, setCarryStorage, type CarryStorage, type NoteChip } from "./carry";
import { SelectionNote } from "./SelectionNote";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class Mem implements CarryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

function mockSelection(container: HTMLElement, text: string): () => void {
  const textNode = container.firstChild!;
  const range = {
    commonAncestorContainer: textNode,
    getClientRects: () => [{ left: 40, right: 160, top: 80, bottom: 100 }],
    getBoundingClientRect: () => ({ left: 40, right: 160, top: 80, bottom: 100 }),
    startContainer: textNode,
    endContainer: textNode,
  } as unknown as Range;
  const removeAllRanges = vi.fn();
  const sel = {
    isCollapsed: false,
    rangeCount: 1,
    getRangeAt: () => range,
    toString: () => text,
    removeAllRanges,
  } as unknown as Selection;
  const spy = vi.spyOn(document, "getSelection").mockReturnValue(sel);
  return () => spy.mockRestore();
}

describe("SelectionNote 1-click Quote-to-Reply", () => {
  let host: HTMLDivElement;
  let root: Root;
  let restoreSel: (() => void) | null = null;

  beforeEach(() => {
    setLang("en");
    resetDraftShop();
    setCarryStorage(new Mem());
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    restoreSel?.();
    restoreSel = null;
    act(() => root.unmount());
    host.remove();
    resetDraftShop();
  });

  it("attaches a quote chip in a single click on Reply for assistant replies without opening the popover", () => {
    const boxRef = createRef<HTMLDivElement>();
    const onDone = vi.fn();

    act(() => {
      root.render(
        <div className="pane">
          <div className="msg a">
            <div className="b" data-testid="reply-text">
              The invoice total is 450 baht including delivery.
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="buddy" scope={{ shop: "ws-1" }} box={boxRef} onDone={onDone} />
          </div>
        </div>,
      );
    });

    const replyBody = host.querySelector<HTMLElement>('[data-testid="reply-text"]')!;
    restoreSel = mockSelection(replyBody, "450 baht including delivery");

    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    const replyBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="note-reply"]');
    const addBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="note-add"]');
    expect(replyBtn).not.toBeNull();
    expect(replyBtn?.textContent).toBe("Reply");
    expect(addBtn).not.toBeNull();

    act(() => {
      replyBtn!.click();
    });

    expect(document.body.querySelector('[data-testid="note-pop"]')).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    const carried = getCarried("buddy");
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({
      kind: "note",
      quote: "450 baht including delivery",
      note: "",
      scope: { shop: "ws-1" },
    });
  });

  it("keeps Add a note flow working end to end when the person wants to attach a note with the quote", () => {
    const boxRef = createRef<HTMLDivElement>();
    const onDone = vi.fn();

    act(() => {
      root.render(
        <div className="pane">
          <div className="msg a">
            <div className="b" data-testid="reply-text">
              Delivery takes two days.
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="buddy" scope={{ shop: "ws-1" }} box={boxRef} onDone={onDone} />
          </div>
        </div>,
      );
    });

    const replyBody = host.querySelector<HTMLElement>('[data-testid="reply-text"]')!;
    restoreSel = mockSelection(replyBody, "Delivery takes two days.");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="note-add"]')!.click();
    });
    const field = document.body.querySelector<HTMLInputElement>('[data-testid="note-field"]')!;
    expect(field).not.toBeNull();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(field, "make it same day");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      document.body.querySelector<HTMLFormElement>('[data-testid="note-pop"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(getCarried("buddy")[0]).toMatchObject({
      kind: "note",
      quote: "Delivery takes two days.",
      note: "make it same day",
    });
  });

  it("shows Add a note only (no Reply button) for lane pane [data-note-source] selections and NoteTarget panels", () => {
    const boxRef = createRef<HTMLDivElement>();
    const targetRef = createRef<HTMLDivElement>();
    const received: NoteChip[] = [];

    // 1. Lane pane diff/preview/test selection ([data-note-source] outside .msg.a .b)
    act(() => {
      root.render(
        <div className="ss-lane-body">
          <div data-note-source>
            <div data-testid="pane-source">const total = price * qty;</div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="agent:s1" scope={{}} box={boxRef} />
          </div>
        </div>,
      );
    });
    restoreSel = mockSelection(host.querySelector<HTMLElement>('[data-testid="pane-source"]')!, "const total = price * qty;");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(document.body.querySelector('[data-testid="note-reply"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="note-add"]')).not.toBeNull();
    restoreSel();
    restoreSel = null;

    // 2. PullReviewPane target mode
    act(() => {
      root.render(
        <div ref={targetRef}>
          <div className="msg a">
            <div className="b" data-testid="target-source">
              Review diff excerpt
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote
              chatKey="pull:1"
              scope={{}}
              box={boxRef}
              target={{
                within: targetRef,
                into: (chip) => {
                  received.push(chip);
                  return null;
                },
              }}
            />
          </div>
        </div>,
      );
    });
    restoreSel = mockSelection(host.querySelector<HTMLElement>('[data-testid="target-source"]')!, "Review diff excerpt");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(document.body.querySelector('[data-testid="note-reply"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="note-add"]')).not.toBeNull();
  });

  it("dismisses the floating selection toolbar cleanly on Escape even after a mouse selection", () => {
    const boxRef = createRef<HTMLDivElement>();
    const onDone = vi.fn();

    act(() => {
      root.render(
        <div className="pane">
          <div className="msg a">
            <div className="b" data-testid="reply-text">
              Selected with mouse
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="buddy" scope={{ shop: "ws-1" }} box={boxRef} onDone={onDone} />
          </div>
        </div>,
      );
    });
    restoreSel = mockSelection(host.querySelector<HTMLElement>('[data-testid="reply-text"]')!, "Selected with mouse");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(document.body.querySelector('[data-testid="note-reply"]')).not.toBeNull();

    // Escape inside a CodeMirror editor or contenteditable element does not clear reply selection or steal focus
    const cm = document.createElement("div");
    cm.className = "cm-editor";
    const cmContent = document.createElement("div");
    cmContent.setAttribute("contenteditable", "true");
    cm.appendChild(cmContent);
    document.body.appendChild(cm);
    try {
      const cmEsc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        cmContent.dispatchEvent(cmEsc);
      });
      expect(cmEsc.defaultPrevented).toBe(false);
      expect(document.body.querySelector('[data-testid="note-reply"]')).not.toBeNull();
      expect(onDone).not.toHaveBeenCalled();
    } finally {
      cm.remove();
    }

    // Modified Escape (e.g. Ctrl+Escape / Cmd+Escape) on window or toolbar button leaves the toolbar untouched
    const modEsc = new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(modEsc);
    });
    expect(modEsc.defaultPrevented).toBe(false);
    expect(document.body.querySelector('[data-testid="note-reply"]')).not.toBeNull();
    const replyBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="note-reply"]')!;
    const btnModEsc = new KeyboardEvent("keydown", { key: "Escape", metaKey: true, bubbles: true, cancelable: true });
    act(() => {
      replyBtn.dispatchEvent(btnModEsc);
    });
    expect(btnModEsc.defaultPrevented).toBe(false);
    expect(document.body.querySelector('[data-testid="note-reply"]')).not.toBeNull();

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(document.body.querySelector('[data-testid="note-reply"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="note-add"]')).toBeNull();
    expect(getCarried("buddy")).toEqual([]);
  });

  it("surfaces the full-limit alert in the popover when 8 quotes are already carried rather than failing silently", () => {
    const existing = Array.from({ length: NOTES_MAX }, (_, i) => noteChip(`quote ${i}`, "", { shop: "ws-1" }, `n-${i}`)!);
    setCarried("buddy", existing);

    const boxRef = createRef<HTMLDivElement>();
    const onDone = vi.fn();

    act(() => {
      root.render(
        <div className="pane">
          <div className="msg a">
            <div className="b" data-testid="reply-text">
              Ninth quote candidate
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="buddy" scope={{ shop: "ws-1" }} box={boxRef} onDone={onDone} />
          </div>
        </div>,
      );
    });

    const replyBody = host.querySelector<HTMLElement>('[data-testid="reply-text"]')!;
    restoreSel = mockSelection(replyBody, "Ninth quote candidate");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    act(() => {
      document.body.querySelector<HTMLButtonElement>('[data-testid="note-reply"]')!.click();
    });

    expect(getCarried("buddy")).toHaveLength(NOTES_MAX);
    expect(document.body.querySelector('[data-testid="note-pop"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="note-full"]')).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("never offers Reply or Add a note for text selected in the person's own message", () => {
    const boxRef = createRef<HTMLDivElement>();

    act(() => {
      root.render(
        <div className="pane">
          <div className="msg u">
            <div className="b" data-testid="user-text">
              My own message
            </div>
          </div>
          <div ref={boxRef}>
            <SelectionNote chatKey="buddy" scope={{ shop: "ws-1" }} box={boxRef} />
          </div>
        </div>,
      );
    });

    const userBody = host.querySelector<HTMLElement>('[data-testid="user-text"]')!;
    restoreSel = mockSelection(userBody, "My own message");
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    expect(document.body.querySelector('[data-testid="note-reply"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="note-add"]')).toBeNull();
  });
});
