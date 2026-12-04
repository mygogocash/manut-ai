// The app's one shelf of toasts (toasts.tsx; the redesign's states: "Success" is a toast, and a removal's has Undo for 8 seconds).
// The note's timing, its Undo and its screen-reader sentence are the kit's (packages/ui-kit/test/Toast.test.tsx); this is what the
// app adds: one list that outlives the page that wrote to it.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppToasts, clearToasts, sayToast, toastGone, toastNotes } from "./toasts";

afterEach(clearToasts);

describe("the shelf's list", () => {
  it("keeps notes in the order they were said, each with an id of its own, until each is gone", () => {
    const a = sayToast("Saved");
    const b = sayToast("Nam is back on the team.");
    expect(b).toBeGreaterThan(a);
    expect(toastNotes().map((n) => n.text)).toEqual(["Saved", "Nam is back on the team."]);
    toastGone(a);
    expect(toastNotes().map((n) => n.text)).toEqual(["Nam is back on the team."]);
    // a note that is already gone leaves the list as it was
    toastGone(a);
    expect(toastNotes()).toHaveLength(1);
  });

  it("takes a function as Undo, and nothing else is added to a plain note", () => {
    const undo = vi.fn();
    sayToast("Ploy was removed from the team.", undo);
    sayToast("Saved");
    const [removed, saved] = toastNotes();
    expect(removed.undo).toBe(undo);
    expect(saved).not.toHaveProperty("undo");
    expect(saved).not.toHaveProperty("action");
  });

  it("takes an object as one next thing to do and the sentence a screen reader hears", () => {
    const run = vi.fn();
    sayToast("Nok is here", { say: "Nok joined your team", action: { label: "Give a first job", run } });
    const [note] = toastNotes();
    expect(note.say).toBe("Nok joined your team");
    note.action?.run();
    expect(run).toHaveBeenCalledTimes(1);
    expect(note.undo).toBeUndefined();
  });

  it("is emptied by clearToasts, which a test uses to start from nothing", () => {
    sayToast("Saved");
    clearToasts();
    expect(toastNotes()).toEqual([]);
  });
});

describe("the shelf", () => {
  it("draws nothing but its own empty frame when no note is said", () => {
    const html = renderToString(<AppToasts />);
    expect(html).toContain('data-testid="toasts"');
    expect(html).not.toContain("k-toast-act");
  });

  it("draws each note's words, Undo for one that can be undone and the action's own label for one with a next thing to do", () => {
    sayToast("Ploy was removed from the team.", () => {});
    sayToast("Nok is here", { say: "Nok joined your team", action: { label: "Give a first job", run: () => {} } });
    const html = renderToString(<AppToasts />);
    expect(html).toContain("Ploy was removed from the team.");
    expect(html).toContain(">Undo<");
    expect(html).toContain("Nok is here");
    expect(html).toContain(">Give a first job<");
    // a screen reader hears the host's sentence for the second, and the kit's "Undo available" for the first
    expect(html).toContain("Nok joined your team");
    expect(html).toContain("Ploy was removed from the team. Undo available.");
  });
});
