// The note that a closed lane's folder was kept (item 256): its store in laneStore.ts, and the sentence the toast says
// (sessions/CloseToasts.tsx `keptWhy`). The toast itself is drawn into document.body, which a node test has none of.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEPT_NOTE_MS, dismissKeptNote, noteKeptAtClose, onKeptNote, currentKeptNote } from "./laneStore";
import { keptWhy } from "../sessions/CloseToasts";
import { setLang, t } from "../i18n";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  dismissKeptNote();
  vi.useRealTimers();
  setLang("en");
});

describe("the note that a closed lane's folder was kept", () => {
  it("says it at once, tells readers, and goes on Dismiss or after its time", () => {
    const woke = vi.fn();
    const off = onKeptNote(woke);
    expect(currentKeptNote()).toBeNull();
    noteKeptAtClose({ branch: "kit/qr", kept: "changes", changed: 2, unpushed: null });
    expect(currentKeptNote()).toMatchObject({ branch: "kit/qr", kept: "changes", changed: 2 });
    expect(woke).toHaveBeenCalledTimes(1);
    dismissKeptNote();
    expect(currentKeptNote()).toBeNull();
    expect(woke).toHaveBeenCalledTimes(2);
    // dismissing nothing tells nobody
    dismissKeptNote();
    expect(woke).toHaveBeenCalledTimes(2);
    noteKeptAtClose({ branch: "kit/qr", kept: "unpushed", changed: 0, unpushed: 1 });
    vi.advanceTimersByTime(KEPT_NOTE_MS - 1);
    expect(currentKeptNote()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(currentKeptNote()).toBeNull();
    off();
  });

  it("is replaced by the next note, which is seen as new even for the same branch, and keeps its own full time", () => {
    noteKeptAtClose({ branch: "kit/a", kept: "changes", changed: 1, unpushed: null });
    const first = currentKeptNote()!;
    vi.advanceTimersByTime(KEPT_NOTE_MS - 100);
    noteKeptAtClose({ branch: "kit/a", kept: "changes", changed: 1, unpushed: null });
    expect(currentKeptNote()!.id).toBeGreaterThan(first.id);
    vi.advanceTimersByTime(200);
    expect(currentKeptNote()).not.toBeNull();
    vi.advanceTimersByTime(KEPT_NOTE_MS);
    expect(currentKeptNote()).toBeNull();
  });

  it("gives the reason in the Code page's own words", () => {
    expect(keptWhy({ kept: "changes", changed: 1, unpushed: null })).toBe("1 changed file in it is not on the branch.");
    expect(keptWhy({ kept: "changes", changed: 4, unpushed: null })).toBe("4 changed files in it are not on the branch.");
    expect(keptWhy({ kept: "unpushed", changed: 0, unpushed: 2 })).toBe("2 commits on its branch are on no remote, so a clean-up leaves it.");
    expect(keptWhy({ kept: "submodules", changed: null, unpushed: null })).toBe(t("lane.kept.submodules"));
    expect(keptWhy({ kept: "ignored", changed: 0, unpushed: null })).toBe(t("lane.kept.why.ignored"));
    expect(keptWhy({ kept: "busy", changed: 0, unpushed: null })).toBe(t("lane.kept.why.busy"));
    expect(keptWhy({ kept: "scripts", changed: null, unpushed: null })).toBe(t("lane.kept.why.scripts"));
    // a code the page does not know, or none: the general words, never an empty sentence
    expect(keptWhy({ kept: "something-new", changed: null, unpushed: null })).toBe(t("lane.kept.why.changes"));
    expect(keptWhy({ kept: null, changed: null, unpushed: null })).toBe(t("lane.kept.why.changes"));
  });
});
