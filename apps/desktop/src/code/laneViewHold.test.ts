// Unsafe-transition hold guard and bounded pane memory tests for UX G05 (#1113).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { dirBufferHold, forgetBuffers, openBuffer, subscribeDirBuffers } from "./editBuffers";
import type { FilesHost, FileView } from "./fileRead";
import {
  hasLaneFileActionHold,
  hasLaneReviewHold,
  laneViewHoldKind,
  laneViewHoldReason,
  MAX_LANE_HOLD_ENTRIES,
  resetLaneViewHolds,
  setLaneFileActionHold,
  setLaneReviewHold,
} from "./laneViewHold";
import { forgetPane, getLanePaneMemory, MAX_PANE_MEMORY, patchLanePaneMemory } from "./paneState";
import { reviewStepBusy, type ReviewStep } from "./Review";

const DIR = "/home/you/.manut/lanes/portal/view-switch";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const FILE: FileView = {
  path: "src/app.ts",
  kind: "text",
  content: "export const a = 1;\n",
  cut: false,
  hash: HASH_A,
  tracked: true,
};

beforeEach(() => {
  setLang("en");
  resetLaneViewHolds();
  forgetBuffers();
  forgetPane();
});

afterEach(() => {
  setLang("en");
  resetLaneViewHolds();
  forgetBuffers();
  forgetPane();
});

describe("laneViewHoldKind and laneViewHoldReason", () => {
  const base = {
    view: "developer" as const,
    windowPhase: "main" as const,
    windowLaneId: null as string | null,
    laneId: "lane-1",
    reviewBusy: false,
    bufferHold: null,
    fileActionActive: false,
  };

  it("allows switching when no unsafe transition is in progress", () => {
    expect(laneViewHoldKind(base)).toBeNull();
    expect(laneViewHoldReason(base)).toBeUndefined();
    expect(laneViewHoldKind({ ...base, view: "owner" })).toBeNull();
  });

  it("blocks while this lane is opening or returning between windows, and never blocks another lane", () => {
    expect(laneViewHoldKind({ ...base, windowPhase: "opening", windowLaneId: "lane-1" })).toBe("window");
    expect(laneViewHoldKind({ ...base, windowPhase: "returning", windowLaneId: "lane-1" })).toBe("window");
    expect(laneViewHoldReason({ ...base, windowPhase: "opening", windowLaneId: "lane-1" })).toBe(t("lane.viewSwitch.holdWindow"));
    // Another lane moving does not block this lane, and a settled secondary window does not block switching.
    expect(laneViewHoldKind({ ...base, windowPhase: "opening", windowLaneId: "lane-2" })).toBeNull();
    expect(laneViewHoldKind({ ...base, windowPhase: "secondary", windowLaneId: "lane-1" })).toBeNull();
  });

  it("blocks while a review/merge action is busy, in either view, and allows waiting asks", () => {
    expect(laneViewHoldKind({ ...base, reviewBusy: true })).toBe("review");
    expect(laneViewHoldKind({ ...base, view: "owner", reviewBusy: true })).toBe("review");
    expect(laneViewHoldReason({ ...base, reviewBusy: true })).toBe(t("lane.viewSwitch.holdReview"));

    const waitingAsk: ReviewStep = {
      at: "ask",
      busy: false,
      why: null,
      ask: {
        id: "a1",
        kind: "open",
        source: "github",
        repo: "you/app",
        remote: "origin",
        from: "",
        branch: "kit/demo",
        base: "main",
        head: "a".repeat(40),
        commits: 1,
        uncommitted: 0,
        title: "Demo",
        body: "",
        number: 0,
        url: "",
        method: "",
        subject: "",
        message: "",
        dropped: 0,
      },
    };
    expect(reviewStepBusy({ at: "closed" })).toBe(false);
    expect(reviewStepBusy(waitingAsk)).toBe(false);
    expect(reviewStepBusy({ ...waitingAsk, busy: true })).toBe(true);
    expect(reviewStepBusy({ at: "draft", title: "x", body: "", busy: false, why: null })).toBe(false);
    expect(reviewStepBusy({ at: "draft", title: "x", body: "", busy: true, why: null })).toBe(true);
    expect(reviewStepBusy({ at: "method", method: "merge", busy: true, why: null })).toBe(true);
  });

  it("blocks Developer -> Simple on in-flight file save, unresolved conflict, or active file action, but never blocks Simple -> Developer", () => {
    expect(laneViewHoldKind({ ...base, bufferHold: "saving" })).toBe("file_saving");
    expect(laneViewHoldKind({ ...base, bufferHold: "conflict" })).toBe("file_conflict");
    expect(laneViewHoldKind({ ...base, fileActionActive: true })).toBe("file_action");
    expect(laneViewHoldKind({ ...base, view: "owner", bufferHold: "saving", fileActionActive: true })).toBeNull();
  });

  it("applies priority order: window > review > file_saving > file_conflict > file_action", () => {
    expect(laneViewHoldKind({ ...base, windowPhase: "returning", windowLaneId: "lane-1", reviewBusy: true, bufferHold: "saving", fileActionActive: true })).toBe("window");
    expect(laneViewHoldKind({ ...base, reviewBusy: true, bufferHold: "saving", fileActionActive: true })).toBe("review");
    expect(laneViewHoldKind({ ...base, bufferHold: "saving", fileActionActive: true })).toBe("file_saving");
    expect(laneViewHoldKind({ ...base, bufferHold: "conflict", fileActionActive: true })).toBe("file_conflict");
  });

  it("provides distinct localized reasons across all four supported locales", () => {
    const cases = [
      { ...base, windowPhase: "opening" as const, windowLaneId: "lane-1" },
      { ...base, reviewBusy: true },
      { ...base, bufferHold: "saving" as const },
      { ...base, bufferHold: "conflict" as const },
      { ...base, fileActionActive: true },
    ];
    for (const c of cases) {
      const words = LANGS.map((lang) => {
        setLang(lang);
        const text = laneViewHoldReason(c);
        expect(text, lang).toBeTruthy();
        return text!;
      });
      expect(new Set(words).size).toBe(LANGS.length);
    }
  });
});

describe("editBuffers dirBufferHold and subscription", () => {
  it("allows normal unsaved edits across switches, blocks during active save or conflict, and notifies listeners", async () => {
    let resolveSave: ((value: { status: "saved"; hash: string } | { status: "conflict"; hash: string }) => void) | null = null;
    const host: FilesHost = {
      laneFileSave: vi.fn(
        () =>
          new Promise<{ status: "saved"; hash: string } | { status: "conflict"; hash: string }>((resolve) => {
            resolveSave = resolve;
          }),
      ),
    };
    const woke = vi.fn();
    const off = subscribeDirBuffers(DIR, woke);

    const flow = openBuffer(DIR, FILE, host);
    await Promise.resolve();
    flow.begin();
    flow.change("export const a = 2;\n");
    // Normal unsaved draft is safe across Simple <-> Developer round trips.
    expect(dirBufferHold(DIR)).toBeNull();
    expect(dirBufferHold("/other/lane")).toBeNull();

    // Starting a save blocks switching until it resolves.
    const savePromise = flow.save();
    expect(dirBufferHold(DIR)).toBe("saving");
    expect(woke).toHaveBeenCalled();

    // Resolving as a conflict keeps switching blocked with "conflict" until resolved.
    resolveSave!({ status: "conflict", hash: HASH_B });
    await savePromise;
    expect(dirBufferHold(DIR)).toBe("conflict");

    // Resolving the conflict clears the hold.
    flow.keepEditing();
    expect(dirBufferHold(DIR)).toBeNull();

    // Opening the discard confirmation prompt blocks until dismissed.
    flow.close();
    expect(dirBufferHold(DIR)).toBe("conflict");
    flow.keepDraft();
    expect(dirBufferHold(DIR)).toBeNull();

    off();
  });
});

describe("bounded hold registries and pane memory (limit + 1)", () => {
  it("isolates holds per lane and caps entries at MAX_LANE_HOLD_ENTRIES", () => {
    setLaneReviewHold("agent:a", true);
    expect(hasLaneReviewHold("agent:a")).toBe(true);
    expect(hasLaneReviewHold("agent:b")).toBe(false);
    setLaneReviewHold("agent:a", false);
    expect(hasLaneReviewHold("agent:a")).toBe(false);

    for (let i = 0; i <= MAX_LANE_HOLD_ENTRIES; i++) setLaneFileActionHold(`/lane/${i}`, true);
    expect(hasLaneFileActionHold("/lane/0")).toBe(false);
    expect(hasLaneFileActionHold(`/lane/${MAX_LANE_HOLD_ENTRIES}`)).toBe(true);
  });

  it("preserves per-lane Diff scope, selected file, folds, and Tests output fold across unmounts up to MAX_PANE_MEMORY", () => {
    patchLanePaneMemory("agent:lane-1", {
      scope: "uncommitted",
      current: { key: "src/app.ts", was: 1 },
      outputOpen: true,
    });
    expect(getLanePaneMemory("agent:lane-1")).toMatchObject({
      scope: "uncommitted",
      current: { key: "src/app.ts", was: 1 },
      outputOpen: true,
    });
    expect(getLanePaneMemory("agent:lane-2")).toMatchObject({
      scope: "all",
      current: { key: null, was: 0 },
      outputOpen: false,
    });

    for (let i = 0; i <= MAX_PANE_MEMORY; i++) {
      patchLanePaneMemory(`agent:cap-${i}`, { outputOpen: true });
    }
    expect(getLanePaneMemory("agent:cap-0").outputOpen).toBe(false);
    expect(getLanePaneMemory(`agent:cap-${MAX_PANE_MEMORY}`).outputOpen).toBe(true);

    forgetPane();
    expect(getLanePaneMemory(`agent:cap-${MAX_PANE_MEMORY}`).outputOpen).toBe(false);
  });
});
