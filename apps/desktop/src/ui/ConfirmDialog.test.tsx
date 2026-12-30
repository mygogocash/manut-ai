// @vitest-environment jsdom
// ConfirmDialog leave behavior and immediate focus/keyboard release (M1: Things that leave).
import { act } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";
import { LEAVE_MS } from "./leave";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ConfirmDialog leaving and focus release", () => {
  let host: HTMLDivElement;
  let root: Root;
  let opener: HTMLButtonElement;
  let underneath: HTMLButtonElement;

  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    host = document.createElement("div");
    opener = document.createElement("button");
    opener.type = "button";
    opener.textContent = "Open";
    underneath = document.createElement("button");
    underneath.type = "button";
    underneath.textContent = "Under";
    document.body.append(opener, underneath, host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    opener.remove();
    underneath.remove();
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const renderDialog = (open: boolean, onCancel: () => void, onConfirm: () => void) =>
    act(() => {
      root.render(
        <ConfirmDialog
          open={open}
          title="Delete item?"
          testId="demo-dlg"
          onCancel={onCancel}
          buttons={(primary) => (
            <>
              <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={onCancel} data-testid="demo-cancel">
                Cancel
              </button>
              <button type="button" className="upd-dlg-btn" onClick={onConfirm} data-testid="demo-confirm">
                Confirm
              </button>
            </>
          )}
        >
          <p>Cannot be undone.</p>
        </ConfirmDialog>,
      );
    });

  it("releases focus, Tab, and Escape as the 150ms fade begins, blocks presses on the fading dialog, and unmounts after Leave", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const outerEsc = vi.fn();
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") outerEsc();
    });

    opener.focus();
    renderDialog(true, onCancel, onConfirm);
    expect(q("demo-dlg")).not.toBeNull();
    expect(document.activeElement).toBe(q("demo-cancel"));

    // Start closing: focus and keyboard must return to the page IMMEDIATELY, while the veil fades inert for 150ms.
    renderDialog(false, onCancel, onConfirm);
    expect(q("demo-dlg")).toBeNull();
    const veil = q("demo-dlg-veil-leaving")!;
    const box = q("demo-dlg-leaving")!;
    expect(veil).not.toBeNull();
    expect(box).not.toBeNull();
    expect(veil.hasAttribute("data-leaving")).toBe(true);
    expect(veil.hasAttribute("inert")).toBe(true);
    expect(veil.getAttribute("aria-hidden")).toBe("true");
    expect(veil.style.pointerEvents).toBe("none");
    expect(veil.getAttribute("style")).toContain("animation: var(--anim-leave)");
    expect(box.hasAttribute("data-leaving")).toBe(true);
    expect(box.getAttribute("role")).toBeNull();
    expect(document.activeElement).toBe(opener);

    // Escape now reaches the page underneath and never calls onCancel on the fading dialog.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(outerEsc).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();

    // Moving focus outside the leaving dialog is not pulled back in.
    act(() => underneath.focus());
    act(() => {
      document.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(document.activeElement).toBe(underneath);

    // Synthetic clicks on the fading dialog or its buttons do nothing.
    act(() => {
      q("demo-confirm")?.click();
      q("demo-cancel")?.click();
      veil.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();

    // After LEAVE_MS the fading dialog is removed from the DOM.
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS);
    });
    expect(q("demo-dlg-veil-leaving")).toBeNull();
    expect(q("demo-dlg-leaving")).toBeNull();
  });

  it("reopens cleanly while fading without losing focus or unmounting from the stale timer", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    opener.focus();
    renderDialog(true, onCancel, onConfirm);
    renderDialog(false, onCancel, onConfirm);
    expect(q("demo-dlg-leaving")).not.toBeNull();

    // Reopen midway through the 150ms fade.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    renderDialog(true, onCancel, onConfirm);
    expect(q("demo-dlg-leaving")).toBeNull();
    expect(q("demo-dlg")).not.toBeNull();
    expect(document.activeElement).toBe(q("demo-cancel"));

    // Advancing past the first leave timer keeps the reopened dialog open and responsive.
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS * 2);
    });
    expect(q("demo-dlg")).not.toBeNull();
    act(() => {
      q("demo-confirm")!.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("handles Escape synchronously as soon as a fading dialog reopens without waiting for passive effects", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    opener.focus();
    renderDialog(true, onCancel, onConfirm);
    renderDialog(false, onCancel, onConfirm);
    expect(q("demo-dlg-leaving")).not.toBeNull();

    // Commit reopen synchronously via flushSync (before passive useEffect flushes) and press Escape immediately.
    flushSync(() => {
      root.render(
        <ConfirmDialog
          open={true}
          title="Delete item?"
          testId="demo-dlg"
          onCancel={onCancel}
          buttons={(primary) => (
            <>
              <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={onCancel} data-testid="demo-cancel">
                Cancel
              </button>
              <button type="button" className="upd-dlg-btn" onClick={onConfirm} data-testid="demo-confirm">
                Confirm
              </button>
            </>
          )}
        >
          <p>Cannot be undone.</p>
        </ConfirmDialog>,
      );
    });
    expect(q("demo-dlg")).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("unmounts immediately with no leaving state under prefers-reduced-motion: reduce", () => {
    vi.stubGlobal("matchMedia", (qStr: string) => ({ matches: qStr === "(prefers-reduced-motion: reduce)" }));
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    opener.focus();
    renderDialog(true, onCancel, onConfirm);
    expect(q("demo-dlg")).not.toBeNull();

    renderDialog(false, onCancel, onConfirm);
    expect(q("demo-dlg")).toBeNull();
    expect(q("demo-dlg-leaving")).toBeNull();
    expect(q("demo-dlg-veil-leaving")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("renders nothing and does not steal focus when mounted closed", () => {
    opener.focus();
    renderDialog(false, vi.fn(), vi.fn());
    expect(q("demo-dlg")).toBeNull();
    expect(q("demo-dlg-leaving")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
