// The app's one shelf of toasts (toasts.tsx; the redesign's states: "Success" is a toast, and a removal's has Undo for 8 seconds).
// The note's timing, its Undo and its screen-reader sentence are the kit's (packages/ui-kit/test/Toast.test.tsx); this is what the
// app adds: one list that outlives the page that wrote to it.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MASK } from "../lib/secrets";
import { AppToasts, clearToasts, sayToast, toastGone, toastNotes, withdrawToast } from "./toasts";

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

describe("a note with a key (CodeRabbit, 5 Dec 2026)", () => {
  it("takes the place of the note that held the key before, so only the newest stands and the order of the rest is kept", () => {
    const first = sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    const other = sayToast("Saved");
    const second = sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    expect(second).not.toBe(first);
    expect(toastNotes().map((n) => n.id)).toEqual([other, second]);
  });

  it("is drawn with one Undo where two removals of one member were said", () => {
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    expect(renderToString(<AppToasts />).split(">Undo<")).toHaveLength(2);
  });

  it("leaves the notes of other keys, and notes with no key, where they are", () => {
    sayToast("Nam was removed from the team.", () => {}, "undo:nam");
    sayToast("Saved");
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    expect(toastNotes().map((n) => n.text)).toEqual(["Nam was removed from the team.", "Saved", "Ploy was removed from the team."]);
  });

  it("is taken off the shelf by withdrawToast, and nothing else is", () => {
    sayToast("Saved");
    sayToast("Nam was removed from the team.", () => {}, "undo:nam");
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    withdrawToast("undo:ploy");
    expect(toastNotes().map((n) => n.text)).toEqual(["Saved", "Nam was removed from the team."]);
  });

  it("is withdrawn once: a key nothing holds, or whose note ran out, changes nothing", () => {
    const keep = sayToast("Saved");
    withdrawToast("undo:ploy");
    const ran = sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    toastGone(ran);
    withdrawToast("undo:ploy");
    withdrawToast("undo:ploy");
    expect(toastNotes().map((n) => n.id)).toEqual([keep]);
  });

  it("frees the key when its note leaves, so the next note with it is not mistaken for an older one", () => {
    const ran = sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    toastGone(ran);
    const other = sayToast("Saved");
    const next = sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    expect(toastNotes().map((n) => n.id)).toEqual([other, next]);
  });

  it("is forgotten by clearToasts, so a test starts with no key held", () => {
    sayToast("Ploy was removed from the team.", () => {}, "undo:ploy");
    clearToasts();
    const again = sayToast("Saved");
    withdrawToast("undo:ploy");
    expect(toastNotes().map((n) => n.id)).toEqual([again]);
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

  it("masks secrets in toast text, screen-reader announcements, and action labels", () => {
    const token = ["ghp", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8"].join("_");
    const stripe = ["sk", "test", "1234567890abcdef"].join("_");
    sayToast(`Rejected ${token}`, {
      say: `Header Bearer ${"X9y8Z7w6".repeat(4)}`,
      action: { label: `Retry ${stripe}`, run: () => {} },
    });
    const html = renderToString(<AppToasts />);
    expect(html).not.toContain(token);
    expect(html).not.toContain(stripe);
    expect(html).not.toContain("X9y8Z7w6");
    expect(html).toContain(`Rejected ${MASK}`);
    expect(html).toContain(`Retry ${MASK}`);
  });
});
