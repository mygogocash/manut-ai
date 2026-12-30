// @vitest-environment jsdom
// 1-click Quote-to-Reply and Add-a-note flows in SelectionNote: selecting text in an assistant reply offers
// a single-click Reply action that immediately attaches the removable quote chip above the composer, without
// requiring a second popover confirmation click, while keeping Add a note intact.
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDraftShop } from "../../app/draftScope";
import { setLang } from "../../i18n";
import { getCarried, noteChip, NOTES_MAX, setCarried, setCarryStorage, type CarryStorage } from "./carry";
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

  it("attaches a quote chip in a single click on Reply without opening the note popover, and focuses the composer", () => {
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

    // Single click immediately attaches the removable quote chip with zero popover step.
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
