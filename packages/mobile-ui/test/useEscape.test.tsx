// Tests for the shared Escape hook (src/useEscape.ts): synchronous listener attachment at DOM commit before passive
// effects flush, clean detachment when closed or unmounted, and stable listener identity across callback updates.
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useEscape } from "../src/useEscape";

describe("useEscape", () => {
  it("handles Escape as soon as an async open commits to the DOM, before passive effects flush", async () => {
    const close = vi.fn();
    let reveal: () => void = () => {};

    function Host() {
      const [open, setOpen] = useState(false);
      reveal = () => {
        void Promise.resolve().then(() => setOpen(true));
      };
      useEscape(open, () => {
        close();
        setOpen(false);
      });
      return open ? <div data-testid="panel">open</div> : null;
    }

    const view = render(<Host />);
    let sawPanel = false;
    let done: () => void = () => {};
    const dispatched = new Promise<void>((resolve) => {
      done = resolve;
    });
    const observer = new MutationObserver(() => {
      if (screen.queryByTestId("panel")) {
        sawPanel = true;
        observer.disconnect();
        fireEvent.keyDown(document, { key: "Escape" });
        done();
      }
    });
    try {
      observer.observe(view.container, { childList: true, subtree: true });
      reveal();
      await dispatched;
    } finally {
      observer.disconnect();
    }

    expect(sawPanel).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("panel")).toBeNull();
  });

  it("ignores non-Escape keys, ignores Escape while closed, and cleans up on close and unmount", () => {
    const close = vi.fn();

    function Host({ open }: { open: boolean }) {
      useEscape(open, close);
      return null;
    }

    const view = render(<Host open={false} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();

    view.rerender(<Host open={true} />);
    fireEvent.keyDown(document, { key: "Enter" });
    fireEvent.keyDown(document, { key: "Tab" });
    expect(close).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);

    view.rerender(<Host open={false} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);

    view.rerender(<Host open={true} />);
    view.unmount();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("calls the latest close callback without re-attaching the document listener on re-render", () => {
    const first = vi.fn();
    const second = vi.fn();
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");

    function Host({ onClose }: { onClose: () => void }) {
      useEscape(true, onClose);
      return null;
    }

    try {
      const view = render(<Host onClose={first} />);
      const initialAdds = addSpy.mock.calls.filter(([type]) => type === "keydown").length;
      const initialRemoves = removeSpy.mock.calls.filter(([type]) => type === "keydown").length;

      view.rerender(<Host onClose={second} />);
      expect(addSpy.mock.calls.filter(([type]) => type === "keydown").length).toBe(initialAdds);
      expect(removeSpy.mock.calls.filter(([type]) => type === "keydown").length).toBe(initialRemoves);

      fireEvent.keyDown(document, { key: "Escape" });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
