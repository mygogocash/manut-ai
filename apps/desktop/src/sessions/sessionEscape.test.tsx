// @vitest-environment jsdom
// Bubble-phase layered Escape helper for SessionView side panels:
// ignores IME, already-handled events, open overlays, reply-changes view, active design picking,
// and forms holding typed text; steps inner control -> panel root -> close panel.
import { describe, expect, it, vi } from "vitest";
import { hasTypedFormText, stepPanelEscape } from "./sessionEscape";

function keyEvent(target: Element, over: Partial<KeyboardEvent> = {}) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const e = {
    key: "Escape",
    defaultPrevented: false,
    isComposing: false,
    keyCode: 27,
    target,
    preventDefault,
    stopPropagation,
    ...over,
  };
  return { e, preventDefault, stopPropagation };
}

describe("stepPanelEscape", () => {
  it("respects IME, defaultPrevented, inner overlays, reply changes, active design pick, and forms with typed text", () => {
    const panel = document.createElement("aside");
    panel.dataset.testid = "lane-pane";
    const innerBtn = document.createElement("button");
    panel.append(innerBtn);
    document.body.appendChild(panel);
    const onClose = vi.fn();

    try {
      // Layer 0: IME, defaultPrevented, or modified Escape -> ignored
      innerBtn.focus();
      expect(stepPanelEscape(keyEvent(innerBtn, { isComposing: true }).e, panel, onClose)).toBe("ignored");
      expect(stepPanelEscape(keyEvent(innerBtn, { defaultPrevented: true }).e, panel, onClose)).toBe("ignored");
      expect(stepPanelEscape(keyEvent(innerBtn, { ctrlKey: true }).e, panel, onClose)).toBe("ignored");
      expect(stepPanelEscape(keyEvent(innerBtn, { metaKey: true }).e, panel, onClose)).toBe("ignored");
      expect(stepPanelEscape(keyEvent(innerBtn, { altKey: true }).e, panel, onClose)).toBe("ignored");

      // ReplyChangesView active -> ignored so ReplyChangesView returns to full diff
      const replyView = document.createElement("section");
      replyView.dataset.testid = "reply-changes-view";
      panel.append(replyView);
      expect(stepPanelEscape(keyEvent(innerBtn).e, panel, onClose)).toBe("ignored");
      replyView.remove();

      // Active design picking -> ignored so one Escape only stops picking and never moves focus/closes
      const designBtn = document.createElement("button");
      designBtn.dataset.testid = "lane-design-toggle";
      designBtn.setAttribute("aria-pressed", "true");
      panel.append(designBtn);
      expect(stepPanelEscape(keyEvent(designBtn).e, panel, onClose)).toBe("ignored");
      designBtn.setAttribute("aria-pressed", "false");

      // Form with typed text -> ignored so typed text is never lost by Escape
      const textarea = document.createElement("textarea");
      textarea.value = "unsaved note";
      panel.append(textarea);
      expect(hasTypedFormText(panel)).toBe(true);
      expect(stepPanelEscape(keyEvent(panel).e, panel, onClose)).toBe("ignored");
      textarea.value = "";
      textarea.remove();

      // Idle inner button -> Escape #1 focuses panel root without closing
      innerBtn.focus();
      const step1 = keyEvent(innerBtn);
      expect(stepPanelEscape(step1.e, panel, onClose)).toBe("focused-root");
      expect(step1.preventDefault).toHaveBeenCalledTimes(1);
      expect(step1.stopPropagation).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(panel);
      expect(onClose).not.toHaveBeenCalled();

      // Panel root -> Escape #2 closes panel
      const step2 = keyEvent(panel);
      expect(stepPanelEscape(step2.e, panel, onClose)).toBe("closed");
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      panel.remove();
    }
  });
});
