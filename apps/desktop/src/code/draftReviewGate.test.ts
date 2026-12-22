// Behavioral regression tests for UX E11 (#1162): issue-to-draft review gate, local-pass vs CI-unknown vs review-state
// separation, external edit/revert invalidation across two sessions, duplicate submission refusal, draft text preservation
// on failure, lost-response lookup-before-retry, and bounded sign-out cleanup.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen, resetDraftShop, setDraftShop } from "../app/draftScope";
import {
  attachLaneIssue,
  beginDraftSubmission,
  buildInitialIssueDraft,
  EMPTY_GATE_STATE,
  evaluateDraftGate,
  getLaneGateState,
  isLostResponseMessage,
  lookupProviderDraft,
  MAX_GATE_LANES,
  observeLaneWorkspace,
  onLaneGateInvalidate,
  parseIssueRef,
  recordLocalCheckEvidence,
  resetDraftGates,
  resolveLostResponseLookup,
  savePreservedDraft,
  settleDraftSubmission,
  type DraftGateInput,
} from "./draftReviewGate";
import { readPulls, resetPulls, shouldRead } from "../tasks/pulls";
import type { TaskHost } from "../tasks/host";
import { ReviewFlow, type FlowHost } from "./Review";
import { answerReviewAsk, openReviewAsk, resetReviewAsks, reviewAskRecord } from "./reviewAsk";
import type { ReviewAsk, ReviewDone } from "./source";

const HEAD_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const HEAD_B = "9876543210fedcba9876543210fedcba98765432";
const WT = "/home/you/.manut/lanes/oven-web/issue-42";
const LANE_KEY = "session:oven-web-42";
const BRANCH = "kit/oven-web-issue-42";

function baseInput(over: Partial<DraftGateInput> = {}): DraftGateInput {
  return {
    worktree: WT,
    repo: "you/oven-web",
    base: "main",
    branch: BRANCH,
    source: "github",
    issue: { number: 42, title: "Fix preheat timer drift on oven-web", repo: "you/oven-web" },
    canSubmit: true,
    folder: { head: HEAD_A, clean: true },
    unsaved: 0,
    savedAt: null,
    tests: {
      running: [],
      stale: false,
      last: {
        tone: "ok",
        say: { key: "lane.tag.checkedN", vars: { n: 4 } },
        command: "pnpm test src/timer.test.ts",
        names: [],
        more: 0,
        at: 1_700_000_000_000,
      },
    },
    repairLedger: { verdict: "retry_passed", pendingRerun: null, records: [] },
    attribution: {
      replyId: "reply-1",
      revision: HEAD_A,
      shortRevision: HEAD_A.slice(0, 7),
      files: [{ path: "src/timer.ts", kind: "update", added: 6, removed: 2, lines: [] }],
      gaps: [],
    },
    pull: null,
    merged: false,
    remote: null,
    reviewStepAt: "closed",
    reviewBusy: false,
    draftTitle: "Fix preheat timer drift (#42)",
    draftBody: "Closes #42\n\nAdjusts preheat clock interval.",
    gate: EMPTY_GATE_STATE,
    ...over,
  };
}

function makeAsk(over: Partial<ReviewAsk> = {}): ReviewAsk {
  return {
    id: "0123456789abcdef0123456789abcdef",
    kind: "open",
    source: "github",
    repo: "you/oven-web",
    remote: "origin",
    from: "",
    branch: BRANCH,
    base: "main",
    head: HEAD_A,
    commits: 1,
    uncommitted: 0,
    title: "Fix preheat timer drift (#42)",
    body: "Closes #42\n\nAdjusts preheat clock interval.",
    number: 0,
    url: "",
    method: "",
    subject: "",
    message: "",
    dropped: 0,
    ...over,
  };
}

function makeHost(
  settleImpl: (id: string, yes: boolean) => Promise<ReviewDone>,
  askImpl?: (worktree: string, title: string, body: string) => Promise<ReviewAsk>,
) {
  const reviewDraft = vi.fn(async () => ({ branch: BRANCH, base: "main", commits: ["Fix timer drift"], count: 1 }));
  const reviewAsk = vi.fn(async (worktree: string, title: string, body: string) =>
    askImpl ? askImpl(worktree, title, body) : makeAsk({ title, body }),
  );
  const reviewMerge = vi.fn(async () => makeAsk({ kind: "merge" }));
  const reviewSettle = vi.fn(settleImpl);
  const reviewWithdraw = vi.fn(async () => undefined);
  const laneDiff = vi.fn(async () => null);
  return { reviewDraft, reviewAsk, reviewMerge, reviewSettle, reviewWithdraw, laneDiff } satisfies FlowHost;
}

beforeEach(() => {
  resetDraftGates();
  resetReviewAsks();
  resetPulls();
});

describe("UX E11 (#1162) draft review gate evaluation", () => {
  it("parses explicit issue references without inventing one for plain titles", () => {
    expect(parseIssueRef("oven-web issue 42: fix preheat timer", "you/oven-web")).toEqual({
      number: 42,
      title: "oven-web issue 42: fix preheat timer",
      repo: "you/oven-web",
    });
    expect(parseIssueRef("Fix #42 timer drift")).toEqual({
      number: 42,
      title: "Fix #42 timer drift",
    });
    expect(parseIssueRef("Refactor retry loop")).toBeNull();
  });

  it("keeps local retry pass, CI unknown, and review state strictly separated while allowing draft prep", () => {
    const ev = evaluateDraftGate(baseInput());
    expect(ev.ready).toBe(true);
    expect(ev.blockers).toEqual([]);
    expect(ev.localCheck).toBe("retry_passed");
    expect(ev.ciStatus).toEqual({ kind: "unknown" });
    expect(ev.reviewState).toEqual({ kind: "not_prepared" });
    expect(ev.preview.issue?.number).toBe(42);
    expect(ev.preview.repo).toBe("you/oven-web");
    expect(ev.preview.base).toBe("main");
    expect(ev.preview.branch).toBe(BRANCH);
    expect(ev.preview.shortHead).toBe(HEAD_A.slice(0, 7));
    expect(ev.preview.files).toEqual(["src/timer.ts"]);
  });

  it("blocks draft preparation on missing head, dirty folder, unsaved buffers, replayed or failed checks, and stale attribution", () => {
    const ev = evaluateDraftGate(
      baseInput({
        folder: { head: HEAD_A, clean: false },
        unsaved: 2,
        tests: {
          running: [],
          stale: true,
          last: { tone: "ok", say: { key: "lane.tag.checkedN", vars: { n: 4 } }, command: "pnpm test", names: [], more: 0, at: 1000, replayed: true },
        },
        attribution: {
          replyId: "r1",
          revision: HEAD_B,
          shortRevision: HEAD_B.slice(0, 7),
          files: [],
          gaps: [{ kind: "later_human_edit", paths: ["src/timer.ts"] }],
        },
      }),
    );
    expect(ev.ready).toBe(false);
    expect(ev.blockers).toEqual(
      expect.arrayContaining(["dirty_folder", "unsaved_buffers", "local_replayed", "attribution_stale"]),
    );
  });

  it("blocks when the local check ran on a different commit than the current head", () => {
    recordLocalCheckEvidence(LANE_KEY, { head: HEAD_B, command: "pnpm test", at: 100 });
    const ev = evaluateDraftGate(baseInput({ folder: { head: HEAD_A, clean: true }, gate: getLaneGateState(LANE_KEY) }));
    expect(ev.ready).toBe(false);
    expect(ev.blockers).toContain("head_mismatch");
  });

  it("seeds initial draft with issue reference, checked head, and local command without auto-submitting", () => {
    const draft = buildInitialIssueDraft(
      { number: 42, title: "Fix preheat timer", repo: "you/oven-web" },
      "Fix preheat timer",
      "- Update interval",
      HEAD_A,
      "pnpm test src/timer.test.ts",
    );
    expect(draft.title).toContain("#42");
    expect(draft.body).toContain("Closes #42");
    expect(draft.body).toContain(HEAD_A.slice(0, 7));
    expect(draft.body).toContain("pnpm test src/timer.test.ts");
  });
});

describe("UX E11 (#1162) two-session external edit/revert invalidation", () => {
  it("immediately invalidates a waiting review ask on external head change or revert, preserves draft text, and requires fresh evidence", async () => {
    recordLocalCheckEvidence(LANE_KEY, { head: HEAD_A, command: "pnpm test", at: 1000 });
    savePreservedDraft(LANE_KEY, { title: "Fix timer (#42)", body: "Edited reviewer notes" });

    const host = makeHost(async () => ({ outcome: "opened", pushed: true, url: "https://github.com/you/oven-web/pull/101", number: 101, step: "", error: "" }));
    const flow = new ReviewFlow(host, WT, "/home/you/code/oven-web");
    flow.gateKey = LANE_KEY;
    const unsub = onLaneGateInvalidate(LANE_KEY, (reason, nextHead) => flow.invalidate(reason, nextHead));

    await flow.start();
    expect(flow.get()).toMatchObject({ at: "draft", title: "Fix timer (#42)", body: "Edited reviewer notes" });
    await flow.ask();
    expect(flow.get().at).toBe("ask");

    // Session 2 edits/reverts the worktree to HEAD_B while the ask is open.
    const inv = observeLaneWorkspace(LANE_KEY, { head: HEAD_B, clean: true, reverted: true, reviewActive: true, at: 1500 });
    expect(inv?.reason).toBe("external_revert");

    // An older test run (timestamp <= invalidation) cannot clear invalidation or rebind to HEAD_B.
    recordLocalCheckEvidence(LANE_KEY, { head: HEAD_B, command: "pnpm test", at: 1000 });
    expect(getLaneGateState(LANE_KEY).invalidated?.reason).toBe("external_revert");

    // A stale folder snapshot still holding HEAD_A cannot rewind lastObservedHead or bind a newer run to HEAD_A.
    recordLocalCheckEvidence(LANE_KEY, { head: HEAD_A, command: "pnpm test", at: 2000 });
    expect(getLaneGateState(LANE_KEY).lastObservedHead).toBe(HEAD_B);
    expect(getLaneGateState(LANE_KEY).invalidated?.reason).toBe("external_revert");

    // The waiting ask was immediately withdrawn in approval-core and on the shell; ReviewFlow closed the stale ask.
    await Promise.resolve();
    expect(host.reviewWithdraw).toHaveBeenCalledWith(makeAsk().id);
    expect((await reviewAskRecord(makeAsk().id))?.status).toBe("withdrawn");
    expect(flow.get().at).toBe("closed");

    // Draft text is preserved and gate stays blocked until a fresh local check passes on HEAD_B.
    expect(getLaneGateState(LANE_KEY).preservedDraft).toMatchObject({
      title: "Fix timer (#42)",
      body: "Edited reviewer notes",
    });
    const blocked = evaluateDraftGate(baseInput({ folder: { head: HEAD_B, clean: true }, gate: getLaneGateState(LANE_KEY) }));
    expect(blocked.ready).toBe(false);
    expect(blocked.blockers).toContain("invalidated");
    expect(blocked.reviewState).toEqual({ kind: "invalidated" });

    // Rerunning local checks on HEAD_B clears invalidation even if useLaneRemote re-observes HEAD_B at t > runAt.
    const reObserved = observeLaneWorkspace(LANE_KEY, { head: HEAD_B, clean: true, at: 2500 });
    expect(reObserved).toBeNull();
    expect(getLaneGateState(LANE_KEY).invalidated?.at).toBe(1500);
    recordLocalCheckEvidence(LANE_KEY, { head: HEAD_B, command: "pnpm test", at: 2000 });
    const fresh = evaluateDraftGate(
      baseInput({
        folder: { head: HEAD_B, clean: true },
        attribution: { replyId: "r2", revision: HEAD_B, shortRevision: HEAD_B.slice(0, 7), files: [], gaps: [] },
        gate: getLaneGateState(LANE_KEY),
      }),
    );
    expect(fresh.ready).toBe(true);
    unsub();
  });
});

describe("UX E11 (#1162) duplicate submission refusal, failure text preservation, and lost-response lookup", () => {
  it("rejects duplicate submissions for the same worktree/branch/head and blocks concurrent answerReviewAsk", async () => {
    const first = beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_A, title: "Fix #42", body: "Notes" });
    expect(first.ok).toBe(true);
    const second = beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_A, title: "Fix #42", body: "Notes" });
    expect(second).toEqual({ ok: false, refused: "duplicate_submission" });

    if (first.ok) settleDraftSubmission(LANE_KEY, { kind: "opened", key: first.key });
    const afterDone = beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_A, title: "Fix #42", body: "Notes" });
    expect(afterDone).toEqual({ ok: false, refused: "duplicate_submission" });

    // Concurrent calls to answerReviewAsk on the same ask ID reach reviewSettle at most once.
    const ask = makeAsk({ id: "abcdef0123456789abcdef0123456789" });
    await openReviewAsk(ask);
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const settleFn = vi.fn(async (): Promise<ReviewDone> => {
      await gate;
      return { outcome: "opened", pushed: true, url: "https://github.com/you/oven-web/pull/101", number: 101, step: "", error: "" };
    });
    const p1 = answerReviewAsk({ reviewSettle: settleFn }, ask.id, true);
    const p2 = answerReviewAsk({ reviewSettle: settleFn }, ask.id, true);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2).toEqual({ ok: false, refused: "already_decided" });
    expect(settleFn).toHaveBeenCalledTimes(1);
  });

  it("preserves review text on ordinary failure so reopening restores the exact edited title and body", async () => {
    const host = makeHost(async () => ({ outcome: "failed", pushed: false, url: "", number: 0, step: "create", error: "validation failed" }));
    const flow = new ReviewFlow(host, WT, "/home/you/code/oven-web");
    flow.gateKey = LANE_KEY;

    await flow.start({ title: "Custom #42 title", body: "Detailed explanation of timer fix" });
    await flow.ask();
    await flow.answer(true);

    expect(flow.get()).toMatchObject({ at: "closed", done: { outcome: "failed" } });
    expect(getLaneGateState(LANE_KEY).preservedDraft).toMatchObject({
      title: "Custom #42 title",
      body: "Detailed explanation of timer fix",
    });

    await flow.start();
    expect(flow.get()).toMatchObject({
      at: "draft",
      title: "Custom #42 title",
      body: "Detailed explanation of timer fix",
    });
  });

  it("forces provider lookup before retry on lost response and prevents duplicates when lookup finds an existing PR", async () => {
    expect(isLostResponseMessage(new Error("connection_closed while waiting"))).toBe(true);
    expect(isLostResponseMessage("request timed out")).toBe(true);
    expect(isLostResponseMessage("expired")).toBe(false);

    let askSeq = 0;
    const host = makeHost(
      async () => {
        throw new Error("lost_response: socket hang up");
      },
      async (_w, title, body) => makeAsk({ id: (++askSeq).toString(16).padStart(32, "0"), title, body }),
    );
    const flow = new ReviewFlow(host, WT, "/home/you/code/oven-web");
    flow.gateKey = LANE_KEY;

    await flow.start({ title: "Fix #42", body: "Keep this exact body" });
    await flow.ask();
    await flow.answer(true);

    const afterLost = getLaneGateState(LANE_KEY);
    expect(afterLost.lookupRequired).not.toBeNull();
    expect(afterLost.preservedDraft).toMatchObject({ title: "Fix #42", body: "Keep this exact body" });

    // Direct retry is refused while lookup_required is active.
    await flow.start();
    await flow.ask();
    expect(flow.get()).toMatchObject({ at: "draft", why: "lookup_required" });
    expect(host.reviewAsk).toHaveBeenCalledTimes(1);

    // Case A: provider lookup finds an existing draft #108 -> blocks duplicate creation.
    expect(resolveLostResponseLookup(LANE_KEY, WT, { number: 108, state: "draft" })).toBe("found");
    expect(getLaneGateState(LANE_KEY).lookupNote).toEqual({ kind: "found", number: 108, branch: BRANCH });
    expect(beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_A, title: "Fix #42", body: "Keep this exact body" })).toEqual({
      ok: false,
      refused: "duplicate_submission",
    });

    // Case B: on a fresh head where lookup finds nothing -> unlocks retry with preserved text.
    resetDraftGates(LANE_KEY);
    savePreservedDraft(LANE_KEY, { title: "Fix #42", body: "Keep this exact body" });
    settleDraftSubmission(LANE_KEY, { kind: "lost_response", branch: BRANCH, head: HEAD_B, repo: "you/oven-web", reason: "timeout" });
    expect(resolveLostResponseLookup(LANE_KEY, WT, null)).toBe("none");
    expect(getLaneGateState(LANE_KEY).lookupRequired).toBeNull();
    expect(getLaneGateState(LANE_KEY).lookupNote).toEqual({ kind: "none", branch: BRANCH });
    expect(beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_B, title: "Fix #42", body: "Keep this exact body" }).ok).toBe(true);
  });

  it("bypasses stale readPulls cache on lost-response lookup to detect newly created PRs and fails closed on errors or truncated pages", async () => {
    const now = 1_700_000_000_000;
    const repo = "you/oven-web";
    const initialBoard = vi.fn(async () => ({ items: [], more: false }));
    const initialHost = { board: initialBoard, list: vi.fn() } as unknown as TaskHost;

    // Initial lane open reads an empty board, so shouldRead is now false inside PULLS_MAX_AGE.
    await readPulls(initialHost, "github", repo, now);
    expect(shouldRead("github", repo, now + 1000)).toBe(false);

    // Lost response occurs after the provider actually created draft PR #109.
    savePreservedDraft(LANE_KEY, { title: "Fix #42", body: "Body" });
    settleDraftSubmission(LANE_KEY, { kind: "lost_response", branch: BRANCH, head: HEAD_A, repo, reason: "timeout", at: now + 500 });

    const createdItem = {
      number: 109,
      title: "Fix #42",
      state: "draft" as const,
      url: "https://github.com/you/oven-web/pull/109",
      labels: [],
      author: "you",
      created: Math.floor(now / 1000),
      updated: Math.floor(now / 1000),
      checks: null,
      head: BRANCH,
      same: true,
    };

    // Case 1: failed/offline lookup fails closed and keeps lookupRequired active.
    const offlineHost = {
      board: vi.fn(async () => {
        throw new Error("network offline");
      }),
      list: vi.fn(),
    } as unknown as TaskHost;
    expect(
      await lookupProviderDraft(offlineHost, { laneKey: LANE_KEY, worktree: WT, source: "github", repo, branch: BRANCH, now: now + 1000 }),
    ).toEqual({ status: "failed", reason: "network offline" });
    expect(getLaneGateState(LANE_KEY).lookupRequired).not.toBeNull();

    // Case 2: empty repo fails closed and keeps lookupRequired active.
    expect(
      await lookupProviderDraft(offlineHost, { laneKey: LANE_KEY, worktree: WT, source: "github", repo: "", branch: BRANCH, now: now + 1100 }),
    ).toEqual({ status: "failed", reason: "missing_repo" });
    expect(getLaneGateState(LANE_KEY).lookupRequired).not.toBeNull();

    // Case 3: truncated list without a match (!found && page.more) fails closed and keeps lookupRequired active.
    const truncatedHost = {
      board: vi.fn(async () => ({ items: [], more: true })),
      list: vi.fn(),
    } as unknown as TaskHost;
    expect(
      await lookupProviderDraft(truncatedHost, { laneKey: LANE_KEY, worktree: WT, source: "github", repo, branch: BRANCH, now: now + 1200 }),
    ).toEqual({ status: "failed", reason: "incomplete_list" });
    expect(getLaneGateState(LANE_KEY).lookupRequired).not.toBeNull();

    // Case 4: authoritative live lookup bypasses shouldRead===false, detects PR #109, and blocks duplicate submit.
    const liveHost = {
      board: vi.fn(async () => ({ items: [createdItem], more: false })),
      list: vi.fn(),
    } as unknown as TaskHost;
    expect(
      await lookupProviderDraft(liveHost, { laneKey: LANE_KEY, worktree: WT, source: "github", repo, branch: BRANCH, now: now + 1500 }),
    ).toEqual({ status: "found", number: 109 });
    expect(liveHost.board).toHaveBeenCalledTimes(1);
    expect(getLaneGateState(LANE_KEY).lookupRequired).toBeNull();
    expect(getLaneGateState(LANE_KEY).lookupNote).toEqual({ kind: "found", number: 109, branch: BRANCH });
    expect(beginDraftSubmission(LANE_KEY, { worktree: WT, branch: BRANCH, head: HEAD_A, title: "Fix #42", body: "Body" })).toEqual({
      ok: false,
      refused: "duplicate_submission",
    });
  });

  it("evicts oldest lanes past MAX_GATE_LANES and clears all state on sign-out or workspace switch", () => {
    for (let i = 0; i <= MAX_GATE_LANES + 2; i++) {
      attachLaneIssue(`lane-${i}`, { number: i + 1, title: `Issue ${i + 1}` });
    }
    expect(getLaneGateState("lane-0").issue).toBeNull();
    expect(getLaneGateState(`lane-${MAX_GATE_LANES + 2}`).issue?.number).toBe(MAX_GATE_LANES + 3);

    raiseDraftGen();
    announceDraftGen();
    expect(getLaneGateState(`lane-${MAX_GATE_LANES + 2}`).issue).toBeNull();

    resetDraftShop();
    attachLaneIssue("lane-after", { number: 42, title: "oven-web 42" });
    setDraftShop("shop-a");
    expect(getLaneGateState("lane-after").issue).toBeNull();
    resetDraftShop();
  });
});
