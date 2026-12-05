// The toast: 4 seconds, 8 with Undo, the time stopped while the pointer is on it or the focus is in it, then the Leave
// fade; each note heard once from one live region, with its action; and with reduced motion, gone at once.
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LEAVE_MS } from "../src/leave";
import { TOAST_MS, TOAST_UNDO_MS, ToastShelf, useToasts, withoutStop, type ToastNote } from "../src/Toast";
import { ENGLISH, KitWordsProvider } from "../src/words";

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

  it("joins a note that ends with a full stop to Undo available with one stop, and leaves the note on screen as written", () => {
    shelf([{ id: 8, text: "Ploy was removed from the team.", undo: () => {} }]);
    const region = screen.getByRole("status");
    expect([...region.children].map((c) => c.textContent)).toEqual(["Ploy was removed from the team. Undo available."]);
    // the note on screen keeps the stop the person was given; only the sentence made for a screen reader drops it
    expect(document.querySelector(".k-toast-msg")?.textContent).toBe("Ploy was removed from the team.");
  });

  it("does the same where the language's stop is its own", () => {
    render(
      <KitWordsProvider words={{ ...ENGLISH, undoAvailable: (note) => `${note}。元に戻せます。` }}>
        <ToastShelf notes={[{ id: 9, text: "チームから外しました。", undo: () => {} }]} onGone={() => {}} />
      </KitWordsProvider>,
    );
    const region = screen.getByRole("status");
    expect([...region.children].map((c) => c.textContent)).toEqual(["チームから外しました。元に戻せます。"]);
  });

  it("offers one next thing to do beside the note, stays 8 seconds for it, does it and leaves at once", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { toast } = shelf([{ id: 20, text: "Nok is here", action: { label: "Give a first job", run } }]);
    wait(TOAST_MS);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Give a first job" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(toast()?.hasAttribute("data-leaving")).toBe(true);
    expect(toast()?.hasAttribute("inert")).toBe(true);
    // and it never says Undo for a thing that cannot be undone
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("stops its time while the focus is on the next thing to do, as it does for Undo", () => {
    vi.useFakeTimers();
    const { toast } = shelf([{ id: 21, text: "Nok is here", action: { label: "Give a first job", run: () => {} } }]);
    fireEvent.focusIn(screen.getByRole("button", { name: "Give a first job" }));
    wait(60_000);
    expect(toast()?.hasAttribute("data-leaving")).toBe(false);
  });

  it("is heard in the host's own sentence when it gives one, and in its own words when it does not", () => {
    shelf([
      { id: 22, text: "Nok is here", say: "Nok joined your team", action: { label: "Give a first job", run: () => {} } },
      { id: 23, text: "Saved" },
    ]);
    const region = screen.getByRole("status");
    expect([...region.children].map((c) => c.textContent)).toEqual(["Nok joined your team", "Saved"]);
  });

  it("takes an Undo as a function and a next thing to do as an object, from the same list", () => {
    const { result } = renderHook(() => useToasts());
    const run = () => {};
    act(() => {
      result.current.say("Removed", () => {});
      result.current.say("Nok is here", { action: { label: "Give a first job", run }, say: "Nok joined your team" });
    });
    expect(result.current.notes.map((n) => [n.text, Boolean(n.undo), n.action?.label ?? null, n.say ?? null])).toEqual([
      ["Removed", true, null, null],
      ["Nok is here", false, "Give a first job", "Nok joined your team"],
    ]);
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

describe("withoutStop", () => {
  it.each([
    ["Saved.", "Saved"],
    ["Saved。", "Saved"],
    ["Saved...", "Saved"],
    ["Saved.。.", "Saved"],
    ["Saved.  ", "Saved"],
    ["Saved. \n", "Saved"],
    ["Saved", "Saved"],
    ["Saved  ", "Saved  "],
    ["Saved. Sent.", "Saved. Sent"],
    ["Saved . ", "Saved "],
    ["a。 。", "a。 "],
    ["a.b", "a.b"],
    ["", ""],
    ["   ", "   "],
    [".", ""],
    ["。 ", ""],
  ])("%j becomes %j", (note, want) => {
    expect(withoutStop(note)).toBe(want);
  });

  it("finishes fast on 100,000 stops that a letter ends", () => {
    const note = `${".".repeat(100_000)}a`;
    const started = performance.now();
    expect(withoutStop(note)).toBe(note);
    expect(withoutStop(`${"。".repeat(100_000)}a `)).toBe(`${"。".repeat(100_000)}a `);
    expect(performance.now() - started).toBeLessThan(250);
  });
});
