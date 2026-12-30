// @vitest-environment jsdom
// Layered Escape helper for SessionView side panels (owner preview, terminal preview, lane pane):
// never consumes IME composition Escape, lets inner menus/dialogs/inputs dismiss first, then focuses
// the panel root on first Escape, and closes the panel on second Escape.
import { describe, expect, it, vi } from "vitest";
import { stepPanelEscape } from "./sessionEscape";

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
  it("steps one layer at a time: inner layer ignored -> inner button focuses root -> root closes panel", () => {
    const panel = document.createElement("aside");
    panel.dataset.testid = "owner-preview-pane";
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    const menuItem = document.createElement("button");
    menu.appendChild(menuItem);
    const innerBtn = document.createElement("button");
    panel.append(menu, innerBtn);
    document.body.appendChild(panel);

    const onClose = vi.fn();
    try {
      // Layer 0: IME composition -> untouched
      innerBtn.focus();
      const ime = keyEvent(innerBtn, { isComposing: true });
      expect(stepPanelEscape(ime.e, panel, onClose)).toBe("ignored");
      expect(onClose).not.toHaveBeenCalled();

      // Layer 1: inner menu/dialog/input -> untouched so inner layer handles Escape first
      menuItem.focus();
      const inMenu = keyEvent(menuItem);
      expect(stepPanelEscape(inMenu.e, panel, onClose)).toBe("ignored");
      expect(onClose).not.toHaveBeenCalled();
      menu.remove();

      // Layer 2: inner button -> focuses panel root, panel stays open
      innerBtn.focus();
      const step1 = keyEvent(innerBtn);
      expect(stepPanelEscape(step1.e, panel, onClose)).toBe("focused-root");
      expect(step1.preventDefault).toHaveBeenCalledTimes(1);
      expect(step1.stopPropagation).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(panel);
      expect(panel.tabIndex).toBe(-1);
      expect(onClose).not.toHaveBeenCalled();

      // Layer 3: focused on panel root -> closes panel
      const step2 = keyEvent(panel);
      expect(stepPanelEscape(step2.e, panel, onClose)).toBe("closed");
      expect(step2.preventDefault).toHaveBeenCalledTimes(1);
      expect(step2.stopPropagation).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      panel.remove();
    }
  });
});
