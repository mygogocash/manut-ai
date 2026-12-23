// Behavioral regression tests for UX E10 (#1124): stable option letter identity across 3 matching titles and 2 identical
// models, reorder and restart survival, helper task isolation, pending approval / unavailable output / revoked access
// handling, unsent handoff preview with zero cross-lane bleed, draft preservation, and sign-out / workspace cleanup.
import { beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import {
  assignCompareOptions,
  buildCompareHandoffPreview,
  getCompareOptionMap,
  getSelectedCompareLane,
  MAX_COMPARE_JOBS,
  mergeUnsentHandoffDraft,
  reloadCompareOptionsFromStorage,
  resetCompareOptions,
  selectCompareOption,
  type CompareOptionSource,
} from "./compareOptions";

const JOB = "job-checkout-compare";

function threeMatchingSources(): CompareOptionSource[] {
  // Three lanes with identical titles and two identical models, plus one helper task.
  return [
    {
      id: "lane-0001-alpha",
      agent: "Claude Code",
      model: "Opus 5.5",
      title: "Add PromptPay QR to checkout",
      branch: "kit/qr-a",
      startedAt: 1000,
      state: "answered",
      answer: "Option A uses inline SVG QR rendering with strict satang checks.",
      filesCount: 2,
    },
    {
      id: "lane-0002-beta",
      agent: "Claude Code",
      model: "Opus 5.5",
      title: "Add PromptPay QR to checkout",
      branch: "kit/qr-b",
      startedAt: 2000,
      state: "waiting",
      answer: "",
      filesCount: 1,
      pendingApproval: true,
    },
    {
      id: "lane-0003-gamma",
      agent: "Codex",
      model: "GPT-6.1 Sol",
      title: "Add PromptPay QR to checkout",
      branch: "kit/qr-c",
      startedAt: 3000,
      state: "failed",
      answer: "",
      filesCount: 0,
    },
    {
      id: "lane-helper-01",
      agent: "Claude Code",
      model: "Opus 5.5",
      title: "Helper: check QR library license",
      branch: "kit/qr-helper",
      startedAt: 1500,
      state: "answered",
      answer: "MIT licensed.",
      isHelper: true,
    },
  ];
}

beforeEach(() => {
  resetCompareOptions();
});

describe("UX E10 (#1124) stable comparison options and handoff preview", () => {
  it("assigns stable A/B/C letters across 3 matching titles and 2 identical models, keeps helpers separate, and survives reorder + restart", () => {
    const initial = assignCompareOptions(JOB, threeMatchingSources());
    expect(initial.options.map((o) => [o.laneId, o.letter, o.shortId])).toEqual([
      ["lane-0001-alpha", "A", "-alpha"],
      ["lane-0002-beta", "B", "2-beta"],
      ["lane-0003-gamma", "C", "-gamma"],
    ]);
    // Helper task is kept completely distinct and never claims an option letter.
    expect(initial.helpers).toHaveLength(1);
    expect(initial.helpers[0].laneId).toBe("lane-helper-01");
    expect(getCompareOptionMap().has("lane-helper-01")).toBe(false);

    // Zero automatic winner on initial assignment.
    expect(getSelectedCompareLane(JOB)).toBeNull();

    // Explicit user selection persists across display reorder and simulated restart.
    expect(selectCompareOption(JOB, "lane-0001-alpha", initial.options[0])).toBe(true);
    const reordered = assignCompareOptions(JOB, [...threeMatchingSources()].reverse());
    expect(reordered.options.map((o) => [o.laneId, o.letter])).toEqual([
      ["lane-0003-gamma", "C"],
      ["lane-0002-beta", "B"],
      ["lane-0001-alpha", "A"],
    ]);

    // Simulated restart reloads exact laneId -> letter mapping and selection from sessionStorage.
    reloadCompareOptionsFromStorage();
    const afterRestart = assignCompareOptions(JOB, [...threeMatchingSources()].reverse());
    expect(afterRestart.options.map((o) => [o.laneId, o.letter])).toEqual([
      ["lane-0003-gamma", "C"],
      ["lane-0002-beta", "B"],
      ["lane-0001-alpha", "A"],
    ]);
    expect(getCompareOptionMap().get("lane-0001-alpha")).toEqual({
      jobId: JOB,
      letter: "A",
      selected: true,
    });
  });

  it("refuses selecting helpers or revoked-access lanes and surfaces pending approval / unavailable output blocks", () => {
    const { options, helpers } = assignCompareOptions(JOB, threeMatchingSources());
    expect(selectCompareOption(JOB, "lane-helper-01")).toBe(false);

    const revoked = { ...options[0], accessRevoked: true };
    expect(selectCompareOption(JOB, revoked.laneId, revoked)).toBe(false);
    expect(
      buildCompareHandoffPreview({
        selected: revoked,
        allOptions: options,
        helpers,
        existingDraft: "Existing unsent draft",
      }).blockedReason,
    ).toBe("access_revoked");

    // Option B has pending approval -> blockedReason is pending_approval and draftNote is empty (zero auto-approval).
    const pendingPreview = buildCompareHandoffPreview({
      selected: options[1],
      allOptions: options,
      helpers,
      existingDraft: "",
    });
    expect(pendingPreview.blockedReason).toBe("pending_approval");
    expect(pendingPreview.pendingApproval).toBe(true);
    expect(pendingPreview.draftNote).toBe("");

    // Option C failed -> output_unavailable.
    const failedPreview = buildCompareHandoffPreview({
      selected: options[2],
      allOptions: options,
      helpers,
      existingDraft: "",
    });
    expect(failedPreview.blockedReason).toBe("output_unavailable");
    expect(failedPreview.outputUnavailable).toBe(true);
  });

  it("builds an unsent handoff preview strictly from the selected lane with zero cross-lane bleed and keeps existing draft intact", () => {
    const { options, helpers } = assignCompareOptions(JOB, threeMatchingSources());
    const preview = buildCompareHandoffPreview({
      selected: options[0],
      allOptions: options,
      helpers,
      existingDraft: "Remember to check PromptPay timeout edge case",
    });

    expect(preview.letter).toBe("A");
    expect(preview.laneId).toBe("lane-0001-alpha");
    expect(preview.otherOptionLetters).toEqual(["B", "C"]);
    expect(preview.helperCount).toBe(1);
    expect(preview.targetDraftIntact).toBe(true);
    expect(preview.blockedReason).toBeNull();
    expect(preview.draftNote).toContain("Option A");
    expect(preview.draftNote).toContain("inline SVG QR");
    // Zero content from Option B, Option C, or helper task leaks into Option A's handoff note.
    expect(preview.draftNote).not.toContain("MIT licensed");
    expect(preview.draftNote).not.toContain("lane-0002-beta");
    expect(preview.draftNote).not.toContain("lane-0003-gamma");

    // Merging optional handoff note keeps existing draft intact and is idempotent.
    const merged = mergeUnsentHandoffDraft(preview.existingDraft, preview.draftNote);
    expect(merged).toContain("Remember to check PromptPay timeout edge case");
    expect(merged).toContain("Continue from Option A");
    expect(mergeUnsentHandoffDraft(merged, preview.draftNote)).toBe(merged);
  });

  it("bounds memory to MAX_COMPARE_JOBS and wipes all option mappings on sign-out or workspace switch", () => {
    for (let i = 0; i <= MAX_COMPARE_JOBS + 2; i++) {
      assignCompareOptions(`job-${i}`, [
        { id: `lane-${i}`, agent: "Claude Code", model: "Opus 5.5", title: "Task", branch: `kit/${i}`, state: "answered", answer: "Done" },
      ]);
    }
    expect(getCompareOptionMap().has("lane-0")).toBe(false);
    expect(getCompareOptionMap().has(`lane-${MAX_COMPARE_JOBS + 2}`)).toBe(true);

    raiseDraftGen();
    announceDraftGen();
    expect(getCompareOptionMap().size).toBe(0);

    resetDraftShop();
    assignCompareOptions("job-after", [
      { id: "lane-after", agent: "Claude Code", model: "Opus 5.5", title: "Task", branch: "kit/after", state: "answered", answer: "Done" },
    ]);
    setDraftShop("shop-x");
    expect(getCompareOptionMap().size).toBe(0);
    resetDraftShop();
  });
});
