// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { CoreFeed, FeedState } from "../windows/coreFeed";
import { LaneView } from "../windows/LaneView";
import type { LaneActions, LaneState } from "../windows/laneActions";
import type { SessionRec } from "./agents";
import { RecoveryBanner } from "./RecoveryBanner";
import { classifyRecoveryState, clearAllRecoveryDrafts } from "./recoveryState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeRec = (over: Partial<SessionRec> = {}): SessionRec => ({
  id: "s-banner",
  agent: "claude",
  cwd: "/Users/dev/app",
  status: "exited",
  view: "chat",
  startedAt: 1000,
  title: "Refactor checkout",
  agentSession: "conv-1",
  ...over,
});

describe("RecoveryBanner (UX E07, #1121)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    clearAllRecoveryDrafts();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearAllRecoveryDrafts();
    setLang("en");
  });

  const byTest = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  it("distinguishes Resume existing conversation vs Start new agent with editable resume draft without auto-launching", () => {
    const rec = makeRec({ paused: true });
    const summary = classifyRecoveryState({ rec, hasTranscript: true });
    const onResume = vi.fn();
    const onNewDraft = vi.fn();

    act(() => {
      root.render(
        createElement(RecoveryBanner, {
          rec,
          summary,
          items: [{ kind: "user", id: "u1", ts: 1, text: "Fix tax calculation" }],
          onResumeProcess: onResume,
          onStartNewDraft: onNewDraft,
        }),
      );
    });

    // Nothing auto-launches on mount.
    expect(onResume).not.toHaveBeenCalled();
    expect(onNewDraft).not.toHaveBeenCalled();

    expect(byTest("recovery-section")?.getAttribute("data-recovery")).toBe("interrupted");
    expect(byTest("recovery-section")?.getAttribute("data-process-alive")).toBe("false");
    expect(byTest("recovery-state-tag")?.textContent).toBe("Interrupted");
    expect(byTest("recovery-process-state")?.textContent).toContain("Process stopped");
    expect(byTest("recovery-resume-process")?.textContent).toBe("Resume existing conversation");
    expect(byTest("recovery-draft-toggle")?.textContent).toBe("Start new agent with resume draft");

    // Expand editable draft, edit text, and launch new draft explicitly.
    act(() => byTest("recovery-draft-toggle")!.click());
    const input = byTest("recovery-draft-input") as HTMLTextAreaElement;
    expect(input).not.toBeNull();
    expect(input.value).toContain("Fix tax calculation");

    // Escape closes the draft editor cleanly.
    act(() => {
      byTest("recovery-draft-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(byTest("recovery-draft-panel")).toBeNull();

    // Reopen, click open new draft, verify callback gets text once.
    act(() => byTest("recovery-draft-toggle")!.click());
    act(() => byTest("recovery-open-new-draft")!.click());
    expect(onNewDraft).toHaveBeenCalledTimes(1);
    expect(onNewDraft.mock.calls[0]?.[0]).toContain("Fix tax calculation");
    expect(onResume).not.toHaveBeenCalled();
  });

  it("shows missing and truncated history tags consistently and never shows Stop when reconnecting", () => {
    const reconRec = makeRec({ status: "running", reconnecting: true, historyMissing: true, daemonKept: true });
    const reconSummary = classifyRecoveryState({ rec: reconRec, hasTurn: true });
    act(() => {
      root.render(createElement(RecoveryBanner, { rec: reconRec, summary: reconSummary, showLiveHistoryActions: true, onStopRunning: vi.fn() }));
    });
    expect(byTest("recovery-state-tag")?.textContent).toBe("Reconnecting");
    expect(byTest("recovery-history-tag")?.textContent).toBe("History missing");
    expect(byTest("recovery-stop-running")).toBeNull();
    expect(byTest("recovery-draft-toggle")).toBeNull();

    const truncRec = makeRec({ status: "running", daemonKept: true });
    const truncSummary = classifyRecoveryState({ rec: truncRec, historyTruncated: true });
    act(() => {
      root.render(createElement(RecoveryBanner, { rec: truncRec, summary: truncSummary }));
    });
    expect(byTest("recovery-state-tag")?.textContent).toBe("Live process");
    expect(byTest("recovery-history-tag")?.textContent).toBe("History truncated");
    expect(byTest("recovery-process-state")?.textContent).toContain("Process is still running");
  });

  it("shows queue position for queued sessions and blocks actions on account mismatch", () => {
    const qRec = makeRec({ status: "running" });
    const qSummary = classifyRecoveryState({ rec: qRec, queuedIds: ["m1", "m2"] });
    act(() => {
      root.render(createElement(RecoveryBanner, { rec: qRec, summary: qSummary }));
    });
    expect(byTest("recovery-state-tag")?.textContent).toBe("Queued #1/2");
    expect(byTest("recovery-detail")?.textContent).toContain("Queue position 1 of 2");

    const mismatchRec = makeRec({ status: "exited", paused: true, account: "work-1" });
    const mismatchSummary = classifyRecoveryState({ rec: mismatchRec, activeAccount: "personal-2" });
    act(() => {
      root.render(
        createElement(RecoveryBanner, {
          rec: mismatchRec,
          summary: mismatchSummary,
          onResumeProcess: vi.fn(),
          onStartNewDraft: vi.fn(),
        }),
      );
    });
    expect(byTest("recovery-state-tag")?.textContent).toBe("Transcript only");
    expect(byTest("recovery-detail")?.textContent).toContain("another account");
    expect(byTest("recovery-resume-process")).toBeNull();
    expect(byTest("recovery-draft-toggle")).toBeNull();
  });

  it("renders localized labels across all four locales (en, ja, ko, zh)", () => {
    const rec = makeRec({ paused: true });
    const summary = classifyRecoveryState({ rec, hasTranscript: true });
    const seen = new Set<string>();
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      act(() => {
        root.render(createElement(RecoveryBanner, { rec, summary, onResumeProcess: vi.fn(), onStartNewDraft: vi.fn() }));
      });
      const text = byTest("recovery-state-tag")?.textContent ?? "";
      expect(text.length, lang).toBeGreaterThan(0);
      seen.add(text);
    }
    expect(seen.size).toBe(4);
  });

  it("renders Reconnecting (not History truncated) in detached LaneView when core feed is reading with waiting=false", () => {
    const idleLaneState: LaneState = {
      text: "",
      sending: false,
      stopping: false,
      returning: false,
      note: null,
      answering: [],
      askNotes: {},
      locked: false,
    };
    const stubActions: LaneActions = {
      getState: () => idleLaneState,
      subscribe: () => () => {},
      type() {},
      append: () => false,
      putBack: async () => false,
      send: async () => ({ kind: "unavailable" }),
      stop: async () => ({ kind: "unavailable" }),
      answer: async () => ({ kind: "unavailable" }),
      giveBack: async () => ({ kind: "unavailable" }),
      dispose() {},
    };
    const readingCore = {
      state: {
        status: "reading",
        rows: [],
        cut: false,
        older: "none",
        asks: new Set<string>(),
        answers: { answering: [], notes: {} },
        olderRead: "idle",
        canOlder: false,
      } as FeedState,
      answer: (async () => "unavailable") as CoreFeed["answer"],
      showOlder: async () => {},
    };

    act(() => {
      root.render(
        createElement(LaneView, {
          view: { kind: "lane", title: "Fix checkout", draft: "", offset: 0, hasMore: false, items: [] },
          state: idleLaneState,
          waiting: false,
          actions: stubActions,
          codeView: "owner",
          core: readingCore,
        }),
      );
    });

    expect(byTest("second-recovery")?.getAttribute("data-recovery")).toBe("reconnecting");
    expect(byTest("second-recovery")?.getAttribute("data-history")).toBe("complete");
    expect(byTest("second-recovery-banner")?.getAttribute("data-tone")).toBe("info");
    expect(byTest("second-recovery-tag")?.getAttribute("data-tone")).toBe("work");
    expect(byTest("second-recovery-tag")?.textContent).toBe("Reconnecting");
    expect(byTest("second-recovery-banner")?.textContent).toContain("Reconnecting to main window");
    expect(byTest("second-recovery-banner")?.textContent).not.toContain("History truncated");

    const truncatedCore = {
      ...readingCore,
      state: { ...readingCore.state, status: "live", cut: true } as FeedState,
    };
    act(() => {
      root.render(
        createElement(LaneView, {
          view: { kind: "lane", title: "Fix checkout", draft: "", offset: 0, hasMore: false, items: [] },
          state: idleLaneState,
          waiting: false,
          actions: stubActions,
          codeView: "owner",
          core: truncatedCore,
        }),
      );
    });
    expect(byTest("second-recovery")?.getAttribute("data-recovery")).toBe("live");
    expect(byTest("second-recovery")?.getAttribute("data-history")).toBe("truncated");
    expect(byTest("second-recovery-tag")?.textContent).toBe("History truncated");
    expect(byTest("second-recovery-banner")?.textContent).toContain("Showing recent history only");
  });
});
