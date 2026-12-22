import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import { MASK } from "../lib/secrets";
import type { ChatItem } from "../state/types";
import { feedRecoveryInfo } from "../windows/coreFeed";
import type { SessionRec } from "./agents";
import {
  activeAccountForAgent,
  buildSafeResumeDraft,
  classifyRecoveryState,
  clearAllRecoveryDrafts,
  getRecoveryDraft,
  MAX_QUEUE_CAP,
  MAX_RECOVERY_DRAFTS,
  MAX_RESUME_DRAFT_CHARS,
  recoveryDraftCount,
  setRecoveryDraft,
} from "./recoveryState";

const baseRec = (over: Partial<SessionRec> = {}): SessionRec => ({
  id: "s1",
  agent: "claude",
  cwd: "/Users/dev/project",
  status: "running",
  view: "chat",
  startedAt: 1_000,
  title: "Fix checkout totals",
  agentSession: "conv-123",
  ...over,
});

afterEach(() => {
  clearAllRecoveryDrafts();
  resetDraftShop();
});

describe("classifyRecoveryState (UX E07, #1121)", () => {
  it("identifies live process kept across restart separately from history completeness", () => {
    const kept = classifyRecoveryState({
      rec: baseRec({ daemonKept: true, historyMissing: false }),
      hasTurn: true,
      hasTranscript: true,
    });
    expect(kept.kind).toBe("live");
    expect(kept.processAlive).toBe(true);
    expect(kept.allowStop).toBe(true);
    expect(kept.history).toBe("complete");
    expect(kept.canOfferDraft).toBe(false);
    expect(kept.showBanner).toBe(true);

    const missingHistory = classifyRecoveryState({
      rec: baseRec({ daemonKept: true, historyMissing: true }),
      hasTurn: false,
      hasTranscript: false,
    });
    expect(missingHistory.kind).toBe("live");
    expect(missingHistory.processAlive).toBe(true);
    expect(missingHistory.allowStop).toBe(false);
    expect(missingHistory.history).toBe("missing");
    expect(missingHistory.action).toBe("stop_or_resume");
    expect(missingHistory.canOfferDraft).toBe(false);

    const truncated = classifyRecoveryState({
      rec: baseRec({ daemonKept: false }),
      hasTurn: false,
      historyTruncated: true,
      hasTranscript: true,
    });
    expect(truncated.kind).toBe("live");
    expect(truncated.history).toBe("truncated");
    expect(truncated.showBanner).toBe(true);
  });

  it("identifies reconnecting helper with zero stale Stop and zero duplicate launch", () => {
    const state = classifyRecoveryState({
      rec: baseRec({ reconnecting: true, historyMissing: true, daemonKept: true }),
      hasTurn: true,
      hasTranscript: true,
    });
    expect(state.kind).toBe("reconnecting");
    expect(state.allowStop).toBe(false);
    expect(state.canResumeProcess).toBe(false);
    expect(state.canOfferDraft).toBe(false);
    expect(state.action).toBe("none");
    expect(state.showBanner).toBe(true);
  });

  it("identifies queued follow-up messages with bounded queue position within caps", () => {
    const queued = classifyRecoveryState({
      rec: baseRec({ status: "running" }),
      hasTurn: true,
      queuedIds: ["q1", "q2", "q3"],
      hasTranscript: true,
    });
    expect(queued.kind).toBe("queued");
    expect(queued.queuePosition).toBe(1);
    expect(queued.queuedCount).toBe(3);
    expect(queued.processAlive).toBe(true);
    expect(queued.allowStop).toBe(true);
    expect(queued.canOfferDraft).toBe(false);

    const overflow = classifyRecoveryState({
      rec: baseRec({ status: "running" }),
      queuedIds: Array.from({ length: MAX_QUEUE_CAP + 25 }, (_, i) => `q-${i}`),
    });
    expect(overflow.queuedCount).toBe(MAX_QUEUE_CAP);
    expect(overflow.queuePosition).toBe(1);
  });

  it("identifies interrupted sessions across app quit, crash, update hold, dead helper, and failed resume with zero stale Stop", () => {
    const pausedQuit = classifyRecoveryState({
      rec: baseRec({ status: "exited", paused: true }),
      hasTurn: true, // stale turn flag must never enable Stop when paused
      hasTranscript: true,
    });
    expect(pausedQuit.kind).toBe("interrupted");
    expect(pausedQuit.processAlive).toBe(false);
    expect(pausedQuit.allowStop).toBe(false);
    expect(pausedQuit.canResumeProcess).toBe(true);
    expect(pausedQuit.canOfferDraft).toBe(true);
    expect(pausedQuit.action).toBe("resume_process");

    const deadHelper = classifyRecoveryState({
      rec: baseRec({ status: "exited", exitCode: 137, error: "terminal helper died unexpectedly" }),
      hasTurn: true,
      hasTranscript: true,
    });
    expect(deadHelper.kind).toBe("interrupted");
    expect(deadHelper.processAlive).toBe(false);
    expect(deadHelper.allowStop).toBe(false);
    expect(deadHelper.reason).toContain("terminal helper died");

    const failedResume = classifyRecoveryState({
      rec: baseRec({ status: "failed", resumeFailed: true, error: "conversation id gone" }),
      hasTranscript: true,
    });
    expect(failedResume.kind).toBe("interrupted");
    expect(failedResume.canResumeProcess).toBe(false);
    expect(failedResume.canOfferDraft).toBe(true);
    expect(failedResume.action).toBe("new_agent_draft");
  });

  it("identifies transcript_only for cleanly ended sessions, unsupported agents, and switched accounts", () => {
    const ended = classifyRecoveryState({
      rec: baseRec({ status: "exited", exitCode: 0, agentSession: undefined }),
      hasTurn: true, // stale turn flag must never enable Stop when exited
      hasTranscript: true,
    });
    expect(ended.kind).toBe("transcript_only");
    expect(ended.processAlive).toBe(false);
    expect(ended.allowStop).toBe(false);
    expect(ended.hasTranscript).toBe(true);
    expect(ended.canResumeProcess).toBe(false);
    expect(ended.canOfferDraft).toBe(true);

    const switchedAccount = classifyRecoveryState({
      rec: baseRec({ status: "exited", paused: true, account: "acct-work" }),
      activeAccount: "acct-personal",
      hasTranscript: true,
    });
    expect(switchedAccount.kind).toBe("transcript_only");
    expect(switchedAccount.accountMismatch).toBe(true);
    expect(switchedAccount.canResumeProcess).toBe(false);
    expect(switchedAccount.canOfferDraft).toBe(false);
    expect(switchedAccount.action).toBe("none");

    const unsupported = classifyRecoveryState({
      rec: baseRec({ agent: "pi", status: "exited", paused: true }),
      hasTranscript: true,
    });
    expect(unsupported.kind).toBe("transcript_only");
    expect(unsupported.canResumeProcess).toBe(false);
    expect(unsupported.canOfferDraft).toBe(false);
  });

  it("masks secrets in host failure reasons", () => {
    const leaked = classifyRecoveryState({
      rec: baseRec({ status: "failed", error: "Auth failed with sk-ant-api03-1234567890abcdef1234567890" }),
    });
    expect(leaked.reason).not.toContain("sk-ant-api03-1234567890abcdef");
    expect(leaked.reason).toContain(MASK);
  });
});

describe("buildSafeResumeDraft and bounded store cleanup", () => {
  it("builds a bounded, secret-masked draft excluding queued instructions so reopening never repeats them", () => {
    const rec = baseRec({ status: "exited", paused: true });
    const summary = classifyRecoveryState({ rec, hasTranscript: true });
    const items: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Check checkout bug using key sk-ant-api03-1234567890abcdef1234567890" },
      { kind: "assistant", id: "a1", ts: 2, text: "Inspected src/checkout.ts and found tax rounding mismatch." },
      { kind: "user", id: "u-queued", ts: 3, text: "DO NOT REPEAT THIS QUEUED FOLLOW-UP" },
    ];
    const draft = buildSafeResumeDraft({ rec, summary, items, queuedIds: ["u-queued"] });
    expect(draft).not.toBeNull();
    expect(draft!).toContain("Fix checkout totals");
    expect(draft!).toContain(MASK);
    expect(draft!).not.toContain("sk-ant-api03-1234567890abcdef");
    expect(draft!).not.toContain("DO NOT REPEAT THIS QUEUED FOLLOW-UP");
    expect(draft!.length).toBeLessThanOrEqual(MAX_RESUME_DRAFT_CHARS);
  });

  it("returns null whenever starting a new draft is unsafe", () => {
    const liveRec = baseRec({ status: "running" });
    const liveSummary = classifyRecoveryState({ rec: liveRec });
    expect(buildSafeResumeDraft({ rec: liveRec, summary: liveSummary })).toBeNull();

    const mismatchRec = baseRec({ status: "exited", paused: true, account: "work" });
    const mismatchSummary = classifyRecoveryState({ rec: mismatchRec, activeAccount: "personal" });
    expect(buildSafeResumeDraft({ rec: mismatchRec, summary: mismatchSummary })).toBeNull();
  });

  it("bounds edited recovery drafts and clears them on sign-out and workspace switch", () => {
    for (let i = 0; i < MAX_RECOVERY_DRAFTS + 10; i++) {
      setRecoveryDraft(`s-${i}`, `draft-${i}`);
    }
    expect(recoveryDraftCount()).toBe(MAX_RECOVERY_DRAFTS);
    expect(getRecoveryDraft("s-0")).toBeUndefined();
    expect(getRecoveryDraft(`s-${MAX_RECOVERY_DRAFTS + 9}`)).toBe(`draft-${MAX_RECOVERY_DRAFTS + 9}`);

    raiseDraftGen();
    announceDraftGen();
    expect(recoveryDraftCount()).toBe(0);

    setRecoveryDraft("s-keep", "hello");
    expect(getRecoveryDraft("s-keep")).toBe("hello");
    setDraftShop("ws-1");
    setDraftShop("ws-2");
    expect(recoveryDraftCount()).toBe(0);
  });

  it("resolves active account id per CLI", () => {
    const groups = [
      {
        cli: "claude" as const,
        installed: true,
        active: "acct-2",
        accounts: [
          { id: "default", label: "Default", email: "", state: "ready" as const },
          { id: "acct-2", label: "Work", email: "work@example.com", state: "active" as const },
        ],
      },
    ];
    expect(activeAccountForAgent(groups, "claude")).toBe("acct-2");
    expect(activeAccountForAgent(groups, "shell")).toBeNull();
  });
});

describe("feedRecoveryInfo for detached lane windows", () => {
  it("reports reconnecting, interrupted, queued, and truncated history states cleanly", () => {
    expect(feedRecoveryInfo({ status: "reading", cut: false, older: "none" }, true, 0)).toEqual({
      kind: "reconnecting",
      history: "complete",
      queuedCount: 0,
      showNotice: true,
    });
    expect(feedRecoveryInfo({ status: "failed", cut: true, older: "in_main" }, false, 0)).toEqual({
      kind: "interrupted",
      history: "truncated",
      queuedCount: 0,
      showNotice: true,
    });
    expect(feedRecoveryInfo({ status: "live", cut: false, older: "none" }, false, 2)).toEqual({
      kind: "queued",
      history: "complete",
      queuedCount: 2,
      showNotice: true,
    });
    expect(feedRecoveryInfo({ status: "live", cut: true, older: "in_main" }, false, 0)).toEqual({
      kind: "live",
      history: "truncated",
      queuedCount: 0,
      showNotice: true,
    });
  });
});
