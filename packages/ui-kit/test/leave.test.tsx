// @vitest-environment jsdom
// Shared Leave hook and --move-fade-out token reader (packages/ui-kit/src/leave.ts, M1).
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEAVE_MS, leaveMs, useLeaving, type Leaving } from "../src/leave";

function Probe({ open, onState }: { open: boolean; onState: (s: Leaving) => void }) {
  const state = useLeaving(open);
  onState(state);
  return state.drawn ? (
    <div data-testid="probe" data-opened={String(state.opened)} {...(state.leaving ? { "data-leaving": "" } : {})} />
  ) : null;
}

describe("leaveMs and useLeaving", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.style.removeProperty("--move-fade-out");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
  });

  afterEach(() => {
    document.documentElement.style.removeProperty("--move-fade-out");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reads --move-fade-out in ms or s and falls back to LEAVE_MS", () => {
    expect(leaveMs()).toBe(LEAVE_MS);
    document.documentElement.style.setProperty("--move-fade-out", "120ms");
    expect(leaveMs()).toBe(120);
    document.documentElement.style.setProperty("--move-fade-out", "0.14s");
    expect(leaveMs()).toBe(140);
    document.documentElement.style.setProperty("--move-fade-out", "0ms");
    expect(leaveMs()).toBe(0);
    document.documentElement.style.setProperty("--move-fade-out", "bogus");
    expect(leaveMs()).toBe(LEAVE_MS);
  });

  it("returns 0 under prefers-reduced-motion: reduce regardless of token", () => {
    document.documentElement.style.setProperty("--move-fade-out", "150ms");
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    expect(leaveMs()).toBe(0);
  });

  it("keeps an overlay mounted for --move-fade-out on close and handles double close without resetting the timer", () => {
    document.documentElement.style.setProperty("--move-fade-out", "120ms");
    const states: Leaving[] = [];
    const { container, rerender } = render(<Probe open={false} onState={(s) => states.push(s)} />);
    expect(container.querySelector('[data-testid="probe"]')).toBeNull();
    expect(states.at(-1)).toEqual({ drawn: false, leaving: false, opened: 0 });

    rerender(<Probe open onState={(s) => states.push(s)} />);
    expect(states.at(-1)).toEqual({ drawn: true, leaving: false, opened: 1 });

    rerender(<Probe open={false} onState={(s) => states.push(s)} />);
    expect(states.at(-1)).toEqual({ drawn: true, leaving: true, opened: 1 });
    expect(container.querySelector('[data-testid="probe"]')?.hasAttribute("data-leaving")).toBe(true);

    // Advance partway, then re-render closed again (double close): the original timer finishes on schedule.
    act(() => {
      vi.advanceTimersByTime(80);
    });
    rerender(<Probe open={false} onState={(s) => states.push(s)} />);
    expect(container.querySelector('[data-testid="probe"]')?.hasAttribute("data-leaving")).toBe(true);

    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(container.querySelector('[data-testid="probe"]')).toBeNull();
    expect(states.at(-1)).toEqual({ drawn: false, leaving: false, opened: 1 });
  });

  it("cancels leaving synchronously and increments opened when reopened mid-fade", () => {
    const states: Leaving[] = [];
    const { container, rerender } = render(<Probe open onState={(s) => states.push(s)} />);
    rerender(<Probe open={false} onState={(s) => states.push(s)} />);
    expect(states.at(-1)).toEqual({ drawn: true, leaving: true, opened: 1 });

    act(() => {
      vi.advanceTimersByTime(50);
    });
    rerender(<Probe open onState={(s) => states.push(s)} />);
    expect(states.at(-1)).toEqual({ drawn: true, leaving: false, opened: 2 });
    const el = container.querySelector('[data-testid="probe"]')!;
    expect(el.hasAttribute("data-leaving")).toBe(false);
    expect(el.getAttribute("data-opened")).toBe("2");

    // The cancelled close timer must not unmount the reopened overlay.
    act(() => {
      vi.advanceTimersByTime(LEAVE_MS * 2);
    });
    expect(container.querySelector('[data-testid="probe"]')).not.toBeNull();
  });

  it("unmounts immediately on close under prefers-reduced-motion: reduce", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    const states: Leaving[] = [];
    const { container, rerender } = render(<Probe open onState={(s) => states.push(s)} />);
    rerender(<Probe open={false} onState={(s) => states.push(s)} />);
    expect(container.querySelector('[data-testid="probe"]')).toBeNull();
    expect(states.at(-1)).toEqual({ drawn: false, leaving: false, opened: 1 });
  });
});
