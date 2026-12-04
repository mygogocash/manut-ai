// The toast: 4 seconds, 8 with Undo, the time stopped while the pointer is on it or the focus is in it, then the Leave
// fade; each note heard once from one live region, with its action; and with reduced motion, gone at once.
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LEAVE_MS } from "../src/leave";
import { TOAST_MS, TOAST_UNDO_MS, ToastShelf, useToasts, type ToastNote } from "../src/Toast";

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

function shelf(notes: ToastNote[]) {
  const onGone = vi.fn();
  const view = render(<ToastShelf notes={notes} onGone={onGone} />);
  const toast = () => view.container.querySelector(".k-toast");
  return { onGone, toast, view };
}

describe("Toast", () => {
  it("stays 4 seconds, then fades and is gone", () => {
    vi.useFakeTimers();
    const { onGone, toast } = shelf([{ id: 1, text: "Saved" }]);
    wait(TOAST_MS - 1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    wait(1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
    expect(onGone).not.toHaveBeenCalled();
    wait(LEAVE_MS);
    expect(onGone).toHaveBeenCalledWith(1);
    expect(toast()).toBeNull();
  });

  it("stays 8 seconds when it can be undone", () => {
    vi.useFakeTimers();
    const { toast } = shelf([{ id: 2, text: "Removed", undo: () => {} }]);
    wait(TOAST_MS);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    wait(TOAST_UNDO_MS - TOAST_MS);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
  });

  it("stops its time while the pointer is on it, and goes on from where it stopped", () => {
    vi.useFakeTimers();
    const { toast } = shelf([{ id: 3, text: "Saved" }]);
    wait(3000);
    fireEvent.pointerEnter(toast()!);
    wait(60_000);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    fireEvent.pointerLeave(toast()!);
    wait(TOAST_MS - 3000 - 1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    wait(1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
  });

  it("stops its time while the focus is in it, so the Undo being reached for stays", () => {
    vi.useFakeTimers();
    const { toast } = shelf([{ id: 4, text: "Removed", undo: () => {} }]);
    const undo = screen.getByRole("button", { name: "Undo" });
    // React hears a focus inside through focusin and focusout
    fireEvent.focusIn(undo);
    wait(60_000);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    fireEvent.focusOut(undo);
    wait(TOAST_UNDO_MS);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
  });

  it("undoes, and leaves at once", () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    const { toast } = shelf([{ id: 5, text: "Removed", undo }]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
    expect(toast()?.hasAttribute("inert")).toBe(true);
  });

  it("is heard once, politely, with its action, from a live region that reads only what is added", () => {
    const { view } = shelf([
      { id: 6, text: "Saved" },
      { id: 7, text: "Removed", undo: () => {} },
    ]);
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-atomic")).toBe("false");
    expect([...region.children].map((c) => c.textContent)).toEqual(["Saved", "Removed. Undo available."]);
    // a note leaving takes its words out without anything new to read, and the other's stay as they were
    view.rerender(<ToastShelf notes={[{ id: 7, text: "Removed", undo: () => {} }]} onGone={() => {}} />);
    expect([...region.children].map((c) => c.textContent)).toEqual(["Removed. Undo available."]);
  });

  it("goes at once, with no fade, when reduced motion is on", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    const { onGone, toast } = shelf([{ id: 8, text: "Saved" }]);
    wait(TOAST_MS);
    expect(toast()).toBeNull();
    expect(onGone).toHaveBeenCalledWith(8);
  });

  it("keeps a list a host can add a note to and take one from", () => {
    const { result } = renderHook(() => useToasts());
    let id = 0;
    act(() => {
      id = result.current.say("Saved");
      result.current.say("Removed", () => {});
    });
    expect(result.current.notes.map((n) => [n.text, Boolean(n.undo)])).toEqual([
      ["Saved", false],
      ["Removed", true],
    ]);
    act(() => result.current.gone(id));
    expect(result.current.notes.map((n) => n.text)).toEqual(["Removed"]);
  });
});
