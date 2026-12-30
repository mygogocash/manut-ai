// @vitest-environment jsdom
// User-gated Try fixing DOM behavior for Drawing (Drawing.tsx):
// - Scopes composer focus strictly to [data-pane="<chatKey>"] [data-testid="composer"] ONLY when handed === true.
// - Caps prompt length inside populateComposerWithFix.
// - Resets drafted state on [code, chatKey] change and re-announces cleanly on repeated clicks.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { listenForWords } from "../parts/boxWords";
import { DrawableCode, DrawingChatContext, populateComposerWithFix } from "./Drawing";
import { DRAWING_MAX_BYTES } from "./drawingDoc";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Drawing Try fixing composer focus scoping and drafted lifecycle", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
  });

  it("focuses only the matching chat pane's composer when handed is true, and never focuses another chat when handed is false", () => {
    const paneA = document.createElement("div");
    paneA.setAttribute("data-pane", "buddy");
    const composerA = document.createElement("textarea");
    composerA.setAttribute("data-testid", "composer");
    paneA.append(composerA);

    const paneB = document.createElement("div");
    paneB.setAttribute("data-pane", "kami");
    const composerB = document.createElement("textarea");
    composerB.setAttribute("data-testid", "composer");
    paneB.append(composerB);

    const otherBtn = document.createElement("button");
    host.append(paneA, paneB, otherBtn);
    otherBtn.focus();
    expect(document.activeElement).toBe(otherBtn);

    // No mounted listener for "kami" -> handed === false -> MUST NOT steal focus to buddy's or kami's composer
    expect(populateComposerWithFix("kami", "Fix drawing")).toBe(false);
    expect(document.activeElement).toBe(otherBtn);

    // Mounted listener for "kami" -> handed === true -> focuses ONLY kami's composer and enforces length cap
    const got: string[][] = [];
    const stop = listenForWords("kami", (w) => got.push([...w]));
    try {
      expect(populateComposerWithFix("kami", "A".repeat(1_500))).toBe(true);
      expect(document.activeElement).toBe(composerB);
      expect(got).toHaveLength(1);
      expect(got[0][0].length).toBeLessThanOrEqual(800);
    } finally {
      stop();
    }
  });

  it("resets drafted confirmation on code or chatKey change and updates status cleanly on repeated clicks", () => {
    const bigA = "<p>" + "a".repeat(DRAWING_MAX_BYTES) + "</p>";
    const bigB = "<p>" + "b".repeat(DRAWING_MAX_BYTES) + "</p>";
    const onTryFix = vi.fn();

    act(() => {
      root.render(
        <DrawingChatContext.Provider value="buddy">
          <DrawableCode code={bigA} by="Kami" onTryFix={onTryFix}><pre /></DrawableCode>
        </DrawingChatContext.Provider>,
      );
    });
    expect(host.querySelector('[data-testid="drawing-try-fix-ready"]')).toBeNull();

    const btn = () => host.querySelector<HTMLButtonElement>('[data-testid="drawing-try-fix"]')!;
    act(() => btn().click());
    expect(onTryFix).toHaveBeenCalledTimes(1);
    const firstStatus = host.querySelector('[data-testid="drawing-try-fix-ready"]');
    expect(firstStatus).not.toBeNull();
    const firstSpan = firstStatus?.querySelector("span");

    // Repeated click remounts inner span inside the persistent role="status" container for re-announcement
    act(() => btn().click());
    expect(onTryFix).toHaveBeenCalledTimes(2);
    const secondSpan = host.querySelector('[data-testid="drawing-try-fix-ready"] span');
    expect(secondSpan).not.toBeNull();
    expect(secondSpan).not.toBe(firstSpan);

    // Changing chatKey resets drafted confirmation
    act(() => {
      root.render(
        <DrawingChatContext.Provider value="kami">
          <DrawableCode code={bigA} by="Kami" onTryFix={onTryFix}><pre /></DrawableCode>
        </DrawingChatContext.Provider>,
      );
    });
    expect(host.querySelector('[data-testid="drawing-try-fix-ready"]')).toBeNull();

    // Click again, then change code -> resets drafted confirmation
    act(() => btn().click());
    expect(host.querySelector('[data-testid="drawing-try-fix-ready"]')).not.toBeNull();
    act(() => {
      root.render(
        <DrawingChatContext.Provider value="kami">
          <DrawableCode code={bigB} by="Kami" onTryFix={onTryFix}><pre /></DrawableCode>
        </DrawingChatContext.Provider>,
      );
    });
    expect(host.querySelector('[data-testid="drawing-try-fix-ready"]')).toBeNull();
  });

  it("keeps drawing-refused text exact by rendering Try fixing as a sibling outside drawing-refused", () => {
    const onTryFix = vi.fn();
    act(() => {
      root.render(
        <DrawingChatContext.Provider value="buddy">
          <DrawableCode code="<!-- nothing drawable -->" by="Kami" onTryFix={onTryFix}><pre /></DrawableCode>
        </DrawingChatContext.Provider>,
      );
    });

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-testid="drawing-show"]')!.click();
    });

    const refused = host.querySelector('[data-testid="drawing-refused"]');
    expect(refused).not.toBeNull();
    expect(refused?.getAttribute("data-why")).toBe("empty");
    expect(refused?.textContent).toBe("Nothing in this block can be drawn.");

    const tryFixBtn = host.querySelector<HTMLButtonElement>('[data-testid="drawing-try-fix"]');
    expect(tryFixBtn).not.toBeNull();
    expect(refused?.contains(tryFixBtn)).toBe(false);

    act(() => tryFixBtn!.click());
    expect(onTryFix).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="drawing-try-fix-ready"]')).not.toBeNull();
  });
});
