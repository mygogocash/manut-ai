// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUCK_MS, useStuck } from "./useStuck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ active }: { active: boolean }) {
  return createElement("span", { id: "p" }, String(useStuck(active)));
}

describe("useStuck", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("turns true only after the whole wait, and resets when the wait ends", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const show = (active: boolean) => act(() => root.render(createElement(Probe, { active })));
    const read = () => host.querySelector("#p")?.textContent;
    show(true);
    act(() => void vi.advanceTimersByTime(STUCK_MS - 1));
    expect(read()).toBe("false");
    act(() => void vi.advanceTimersByTime(1));
    expect(read()).toBe("true");
    show(false);
    expect(read()).toBe("false");
    // a connection that drops again waits its full time once more
    show(true);
    act(() => void vi.advanceTimersByTime(STUCK_MS - 1));
    expect(read()).toBe("false");
    act(() => root.unmount());
  });
});
