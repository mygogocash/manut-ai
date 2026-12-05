// @vitest-environment jsdom
// Saving at once (save.ts): the states a row goes through, as the flow's "The Settings window" names them.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_CHANGE, keptOrThrow, nextSave, reasonOf, SAVED_MS, useSave, type Saver, type SaveView } from "./save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("nextSave", () => {
  const idle: SaveView = { phase: "idle" };
  it("rings while saving, says Saved when done and goes quiet on its own", () => {
    expect(nextSave(idle, { type: "start" })).toEqual({ phase: "saving" });
    expect(nextSave({ phase: "saving" }, { type: "done" })).toEqual({ phase: "saved" });
    expect(nextSave({ phase: "saved" }, { type: "clear" })).toEqual({ phase: "idle" });
  });

  it("keeps a failure and a ring when the Saved timer fires, so only Saved ends by itself", () => {
    const failed: SaveView = { phase: "failed", why: "No network" };
    expect(nextSave(failed, { type: "clear" })).toBe(failed);
    const saving: SaveView = { phase: "saving" };
    expect(nextSave(saving, { type: "clear" })).toBe(saving);
  });

  it("clears an old failure the moment the next try starts", () => {
    expect(nextSave({ phase: "failed", why: "No network" }, { type: "start" })).toEqual({ phase: "saving" });
  });
});

describe("reasonOf", () => {
  it("is an error's message or a plain string, and nothing when there is nothing to say", () => {
    expect(reasonOf(new Error("  The server said no. "))).toBe("The server said no.");
    expect(reasonOf("Offline")).toBe("Offline");
    expect(reasonOf(new Error(""))).toBeNull();
    expect(reasonOf(undefined)).toBeNull();
    expect(reasonOf({ code: 500 })).toBeNull();
  });
});

describe("keptOrThrow", () => {
  it("writes, reads the value back and returns when it was kept", () => {
    let stored = "off";
    keptOrThrow(() => (stored = "on"), () => stored, "on", "It would not keep it.");
    expect(stored).toBe("on");
  });

  it("throws the reason when the write was dropped and the old value reads back, so the row says it could not save", () => {
    let stored = "off";
    // a writer that swallows a storage which will not take the write, as sound/prefs.ts and sidebar/updateChannel.ts do
    const dropped = () => {
      try {
        throw new Error("storage is full");
      } catch {
        /* swallowed, as the real ones do */
      }
    };
    expect(() => keptOrThrow(dropped, () => stored, "on", "It would not keep it.")).toThrow("It would not keep it.");
    expect(stored).toBe("off");
  });

  it("calls the writer once and reads once, so a change is not made twice", () => {
    const write = vi.fn();
    const read = vi.fn(() => "on");
    keptOrThrow(write, read, "on", "It would not keep it.");
    expect(write).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("useSave", () => {
  let host: HTMLDivElement;
  let root: Root;
  let saver: Saver;
  const Probe = () => {
    saver = useSave();
    return createElement("span", { id: "p" }, saver.view.phase);
  };
  const phase = () => host.querySelector("#p")?.textContent;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    root = createRoot(host);
    act(() => root.render(createElement(Probe)));
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("says Saved at once for a change kept on this computer, for 2 seconds", () => {
    const apply = vi.fn();
    act(() => saver.run(apply));
    expect(apply).toHaveBeenCalledOnce();
    expect(phase()).toBe("saved");
    act(() => void vi.advanceTimersByTime(SAVED_MS - 1));
    expect(phase()).toBe("saved");
    act(() => void vi.advanceTimersByTime(1));
    expect(phase()).toBe("idle");
  });

  it("rings while a change goes to the server, then says Saved", async () => {
    let finish: () => void = () => undefined;
    act(() => saver.run(() => new Promise<void>((resolve) => (finish = resolve))));
    expect(phase()).toBe("saving");
    await act(async () => finish());
    expect(phase()).toBe("saved");
  });

  it("puts the old value back and keeps the reason when the server refuses", async () => {
    const undo = vi.fn();
    await act(async () => saver.run(() => Promise.reject(new Error("Not allowed for helpers.")), undo));
    expect(undo).toHaveBeenCalledOnce();
    expect(saver.view).toEqual({ phase: "failed", why: "Not allowed for helpers." });
    // the failure stays until the person tries again, whatever time passes
    act(() => void vi.advanceTimersByTime(60_000));
    expect(phase()).toBe("failed");
    // and the next try clears it
    act(() => saver.run(() => new Promise<void>(() => undefined)));
    expect(phase()).toBe("saving");
  });

  it("treats a change that throws as one that failed", () => {
    const undo = vi.fn();
    act(() =>
      saver.run(() => {
        throw new Error("Disk full");
      }, undo),
    );
    expect(undo).toHaveBeenCalledOnce();
    expect(saver.view).toEqual({ phase: "failed", why: "Disk full" });
  });

  it("says it could not save, and not Saved, for a choice the storage did not keep", () => {
    const undo = vi.fn();
    act(() => saver.run(() => keptOrThrow(() => undefined, () => "off", "on", "This computer would not keep it."), undo));
    expect(undo).toHaveBeenCalledOnce();
    expect(saver.view).toEqual({ phase: "failed", why: "This computer would not keep it." });
    // and nothing says Saved a moment later
    act(() => void vi.advanceTimersByTime(SAVED_MS));
    expect(phase()).toBe("failed");
  });

  it("lets a later change replace an earlier one that has not finished, and ignores the earlier one's answer", async () => {
    const undoFirst = vi.fn();
    let failFirst: (e: Error) => void = () => undefined;
    act(() => saver.run(() => new Promise<void>((_, reject) => (failFirst = reject)), undoFirst));
    act(() => saver.run(() => undefined));
    expect(phase()).toBe("saved");
    await act(async () => failFirst(new Error("late")));
    // the first one's refusal comes after the second was saved: it undoes nothing and shows nothing
    expect(undoFirst).not.toHaveBeenCalled();
    expect(phase()).toBe("saved");
  });

  // `Saver.run` says what the row shows and does not order the writes (its comment, and the decisions file, say why): these two pin that, so
  // a change that queues the writes of a row must change them, and the comment, with it (CodeRabbit on #478)
  it("starts each change as it is called, so two writes in flight at once are not ordered, and the older answer says nothing", async () => {
    const started: string[] = [];
    let finishFirst: () => void = () => undefined;
    act(() =>
      saver.run(() => {
        started.push("first");
        return new Promise<void>((resolve) => (finishFirst = resolve));
      }),
    );
    act(() =>
      saver.run(() => {
        started.push("second");
        return new Promise<void>(() => undefined);
      }),
    );
    // the second starts while the first is still going out: nothing holds it back
    expect(started).toEqual(["first", "second"]);
    await act(async () => finishFirst());
    // the older one answered last, and the row, whose newest change is still going out, goes on ringing
    expect(phase()).toBe("saving");
  });

  it("finishes writes that are synchronous in the order they were made", () => {
    const order: number[] = [];
    act(() => {
      saver.run(() => void order.push(1));
      saver.run(() => void order.push(2));
      saver.run(() => void order.push(3));
    });
    expect(order).toEqual([1, 2, 3]);
    expect(phase()).toBe("saved");
  });

  it("says nothing for a handler that only asked a question, and what the row said before stands with its own timer", () => {
    act(() => saver.run(() => undefined));
    act(() => saver.run(() => NO_CHANGE));
    expect(phase()).toBe("saved");
    // the question did not restart the 2 seconds, and did not end them
    act(() => void vi.advanceTimersByTime(SAVED_MS));
    expect(phase()).toBe("idle");
    act(() => saver.run(() => NO_CHANGE));
    expect(phase()).toBe("idle");
  });

  it("leaves a failure standing, and a change still going out going, when the next handler only asked a question", async () => {
    await act(async () => saver.run(() => Promise.reject(new Error("No network."))));
    act(() => saver.run(() => NO_CHANGE));
    expect(saver.view).toEqual({ phase: "failed", why: "No network." });

    let finish: () => void = () => undefined;
    act(() => saver.run(() => new Promise<void>((resolve) => (finish = resolve))));
    act(() => saver.run(() => NO_CHANGE));
    expect(phase()).toBe("saving");
    // the earlier change is still the current one, so its answer is still heard
    await act(async () => finish());
    expect(phase()).toBe("saved");
  });

  it("stops its timer when the row goes away, so nothing is set on a page that closed", () => {
    act(() => saver.run(() => undefined));
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    root = createRoot(host);
    act(() => root.render(createElement(Probe)));
  });
});
