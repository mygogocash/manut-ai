// The terminal panel's top edge answers the arrow keys from the height stored at the moment of each press, not from the
// height of the last draw: presses that arrive before React draws again (a held key, a loaded machine) must each count.
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./terms", async (original) => ({
  ...(await original<typeof import("./terms")>()),
  attachTerm: vi.fn(),
  disposeTerm: vi.fn(),
  focusTerm: vi.fn(),
  relookTerms: vi.fn(),
  showTerm: vi.fn(),
  wireFileDrop: vi.fn(() => () => undefined),
}));

import { TerminalPanel } from "./Panel";
import { forgetWorkspaceSizes, PANEL_H_DEFAULT } from "../code/workspaceSizes";

const STEP = 16;
const edgeHeight = (host: HTMLElement) => Number(host.querySelector('[data-testid="termpanel-resizer"]')!.getAttribute("aria-valuenow"));

describe("the terminal panel's resize edge", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    forgetWorkspaceSizes();
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
  });
  afterEach(() => {
    localStorage.clear();
    forgetWorkspaceSizes();
  });

  it("counts every arrow press, even when several land before the next draw", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      act(() => root.render(<TerminalPanel />));
      const edge = host.querySelector<HTMLElement>('[data-testid="termpanel-resizer"]')!;
      expect(edgeHeight(host)).toBe(PANEL_H_DEFAULT);
      // one act() batches the three presses, so no draw happens between them
      act(() => {
        for (let i = 0; i < 3; i++) edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
      });
      expect(edgeHeight(host)).toBe(PANEL_H_DEFAULT + 3 * STEP);
      act(() => {
        for (let i = 0; i < 2; i++) edge.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      });
      expect(edgeHeight(host)).toBe(PANEL_H_DEFAULT + STEP);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
