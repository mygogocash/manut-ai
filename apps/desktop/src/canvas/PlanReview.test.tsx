// @vitest-environment jsdom
// Unit and mounted component tests for UX C02 (#1156): plan review before starting, revision invalidation, idempotent Start
// carrying SourceReturnTarget, permission non-grant invariant, monotonic JobTransitionGuard, middle-step failure evidence
// preservation, uncertain external-effect reconciliation, member removal, exact result version, and bounded sign-out cleanup.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MASK } from "@manut/mask-secrets";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang } from "../i18n";
import type { Job } from "../runtime/mission";
import { getStore } from "../state/store";
import { JobCanvas } from "./JobCanvas";
import { PlanReview } from "./PlanReview";
import {
  applyMonotonicJobUpdate,
  clearPlanState,
  confirmPlanRevision,
  createPlanDraft,
  evaluateJobRecovery,
  FORBIDDEN_PLAN_GRANTS,
  getJobSourceTarget,
  getPlanDraft,
  isPlanStartValid,
  MAX_PLANS_PER_SHOP,
  normalizePlanPermission,
  planGrantsPrivilegedPermission,
  registerPlanStarter,
  resultVersionOf,
  revisePlanDraft,
  savePlanDraft,
  startPlanIdempotent,
  type PlanDraft,
  type PlanStartAvailability,
} from "./planState";
import { getStoppedFence, recordStoppedFence, resetStopQueue } from "./stopQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE_TIME = new Date(2026, 10, 22, 10, 0).getTime() / 1000;
const READY_AVAIL: PlanStartAvailability = {
  owner: true,
  offline: false,
  teamPaused: false,
  memberPaused: false,
  memberRemoved: false,
};

function syntheticPlan(over: Partial<Parameters<typeof createPlanDraft>[0]> = {}): PlanDraft {
  return createPlanDraft({
    planId: "plan-3step",
    shopId: "shop-a",
    title: "Follow up overdue October invoices",
    goal: "Check overdue invoices, send reminder to Kla, and log summary.",
    member: "nam",
    memberName: "Nam",
    sources: ["Accounting ledger (Oct)", "Client inbox"],
    expectedOutput: "Drafted invoice reminder and delivery check kept privately in the workspace.",
    permissions: [
      { id: "p-read", kind: "read_context", label: "Read overdue invoice list" },
      { id: "p-send", kind: "external_message", label: "Send reminder email to Kla" },
      { id: "p-photo", kind: "photo_access", label: "Attach receipt photo", grantedByPlan: true },
      { id: "p-pub", kind: "public_post", label: "Publish status update", grantedByPlan: true },
      { id: "p-spend", kind: "spending", label: "Issue refund payment", grantedByPlan: true },
      { id: "p-stand", kind: "standing_permission", label: "Auto-send future reminders", grantedByPlan: true },
    ],
    steps: [
      { id: "s1", title: "Read overdue invoices from accounting ledger", externalEffect: false },
      { id: "s2", title: "Send reminder to Kla after separate approval", externalEffect: true },
      { id: "s3", title: "Confirm delivery and write workspace summary", externalEffect: false },
    ],
    source: { shopId: "shop-a", chatKey: "nam", threadId: "t-42" },
    nowSec: BASE_TIME,
    ...over,
  });
}

function threeStepJob(over: Partial<Job> = {}): Job {
  return {
    id: "job-3step-1",
    title: "Follow up overdue October invoices",
    bot: "nam",
    stage: "failed",
    at: BASE_TIME,
    rev: 2,
    goal: "Check overdue invoices, send reminder to Kla, and log summary.",
    again: null,
    steps: [
      { stage: "working", at: BASE_TIME - 120 },
      { stage: "failed", at: BASE_TIME },
    ],
    summary: "Step 1 found 1 overdue invoice for Kla. Step 2 failed before sending.",
    recipients: [{ name: "Kla", status: "failed" }],
    costSatang: 18,
    tookSeconds: 12,
    trace: [
      {
        tool: "invoices.list",
        found: "Found 1 overdue invoice for Kla (#108, due Friday)",
        ms: 600,
        costSatang: 6,
        tokens: 210,
        result: "pass",
        saw: "Invoice #108, ฿12,900",
      },
      {
        tool: "email.send",
        found: "Email service unavailable, nothing was sent",
        ms: 1_200,
        costSatang: 12,
        tokens: 340,
        result: "fail",
      },
    ],
    plannedSteps: ["Confirm delivery and write workspace summary"],
    next: ["retry", "skip"],
    ...over,
  };
}

describe("plan review invariants and idempotent Start (planState.ts)", () => {
  beforeEach(() => {
    setLang("en");
    clearPlanState();
    resetStopQueue();
  });

  afterEach(() => {
    clearPlanState();
    resetStopQueue();
    vi.restoreAllMocks();
  });

  it("never grants photo access, publication, spending, or standing permission through plan approval", () => {
    const plan = syntheticPlan();
    expect(planGrantsPrivilegedPermission(plan)).toBe(false);
    for (const perm of plan.permissions) {
      expect(perm.grantedByPlan).toBe(false);
      if (FORBIDDEN_PLAN_GRANTS.has(perm.kind)) {
        expect(perm.requiresSeparateApproval).toBe(true);
      }
    }
    const forced = normalizePlanPermission({ kind: "photo_access", label: "Camera roll", grantedByPlan: true }, 0);
    expect(forced.grantedByPlan).toBe(false);
    expect(forced.requiresSeparateApproval).toBe(true);

    // An unnormalized hostile plan attempting to smuggle grantedByPlan: true is rejected before Start.
    const hostile = {
      ...plan,
      permissions: [{ id: "bad", kind: "spending" as const, label: "Pay", grantedByPlan: true as unknown as false, requiresSeparateApproval: false }],
    };
    expect(planGrantsPrivilegedPermission(hostile)).toBe(true);
    expect(isPlanStartValid(hostile, hostile.planRev)).toBe(false);
  });

  it("bumps planRev on revision, masks secrets, invalidates the old Start action, and re-enables only after confirming the new rev", async () => {
    const initial = savePlanDraft(syntheticPlan());
    expect(initial.planRev).toBe(1);
    expect(isPlanStartValid(initial, 1)).toBe(true);

    const secret = `ghp_${"A1b2C3d4".repeat(5)}`;
    const revised = savePlanDraft(
      revisePlanDraft(initial, {
        goal: `Verify invoice #108 using ${secret} and remind Kla`,
        sources: [`Portal ${secret}`],
      }),
    );
    expect(revised.planRev).toBe(2);
    expect(revised.reviewedRev).toBe(1);
    expect(revised.goal).toContain(MASK);
    expect(revised.goal).not.toContain(secret);
    expect(revised.sources[0]).not.toContain(secret);
    expect(isPlanStartValid(revised, 1)).toBe(false);
    expect(isPlanStartValid(revised, 2)).toBe(false);

    // Old Start action bound to Rev 1 is rejected cleanly with plan_revised.
    const runStart = vi.fn().mockResolvedValue({ jobId: "job-1" });
    const staleOutcome = await startPlanIdempotent(initial, 1, READY_AVAIL, runStart);
    expect(staleOutcome).toMatchObject({ ok: false, reason: "plan_revised", currentRev: 2 });
    expect(runStart).not.toHaveBeenCalled();

    // Confirming Rev 2 re-enables Start for Rev 2 only.
    const confirmed = savePlanDraft(confirmPlanRevision(revised, 2));
    expect(isPlanStartValid(confirmed, 2)).toBe(true);
    const okOutcome = await startPlanIdempotent(confirmed, 2, READY_AVAIL, runStart);
    expect(okOutcome).toMatchObject({ ok: true, jobId: "job-1", already: false, planRev: 2, source: initial.source });
    expect(runStart).toHaveBeenCalledTimes(1);
    expect(getJobSourceTarget("shop-a", "job-1")?.source).toEqual({ shopId: "shop-a", chatKey: "nam", threadId: "t-42" });
  });

  it("deduplicates rapid duplicate Start calls and lost-reply retries onto strictly one logical jobId retaining SourceReturnTarget", async () => {
    const draft = savePlanDraft(syntheticPlan());
    let resolveFirst!: (v: { jobId: string }) => void;
    const starter = vi.fn().mockImplementationOnce(() => new Promise<{ jobId: string }>((yes) => (resolveFirst = yes)));

    const firstCall = startPlanIdempotent(draft, 1, READY_AVAIL, starter);
    const secondCall = startPlanIdempotent(draft, 1, READY_AVAIL, starter);
    expect(starter).toHaveBeenCalledTimes(1);
    resolveFirst({ jobId: "job-logical-1" });
    const [a, b] = await Promise.all([firstCall, secondCall]);
    expect(a).toMatchObject({ ok: true, jobId: "job-logical-1", source: draft.source });
    expect(b).toMatchObject({ ok: true, jobId: "job-logical-1", source: draft.source });

    // A third Start press after completion returns already: true with the exact same logical jobId.
    const thirdCall = await startPlanIdempotent(draft, 1, READY_AVAIL, starter);
    expect(thirdCall).toMatchObject({ ok: true, jobId: "job-logical-1", already: true });
    expect(starter).toHaveBeenCalledTimes(1);

    // Lost-reply recovery on a separate plan: first call loses response, retry reuses exact startKey and resolves to 1 logical job.
    const lostPlan = savePlanDraft(syntheticPlan({ planId: "plan-lost" }));
    const keysSeen: string[] = [];
    const flaky = vi.fn().mockImplementation(async ({ startKey }: { startKey: string }) => {
      keysSeen.push(startKey);
      if (keysSeen.length === 1) throw { code: "disconnected", message: "network lost" };
      return { jobId: "job-lost-1", already: true };
    });
    const lostOutcome = await startPlanIdempotent(lostPlan, 1, READY_AVAIL, flaky);
    expect(lostOutcome).toMatchObject({ ok: false, reason: "start_unconfirmed" });
    expect(getPlanDraft("shop-a", "plan-lost")?.status).toBe("unconfirmed_start");

    const recovered = await startPlanIdempotent(getPlanDraft("shop-a", "plan-lost")!, 1, READY_AVAIL, flaky);
    expect(recovered).toMatchObject({ ok: true, jobId: "job-lost-1", already: true, source: lostPlan.source });
    expect(keysSeen).toHaveLength(2);
    expect(keysSeen[1]).toBe(keysSeen[0]);
  });

  it("refuses Start honestly when offline, helper, team paused, member paused, or member removed", async () => {
    const draft = syntheticPlan();
    const runStart = vi.fn().mockResolvedValue({ jobId: "never" });
    for (const [patch, expected] of [
      [{ offline: true }, "offline"],
      [{ owner: false }, "owner_only"],
      [{ teamPaused: true }, "team_paused"],
      [{ memberPaused: true }, "member_paused"],
      [{ memberRemoved: true }, "member_removed"],
    ] as const) {
      const res = await startPlanIdempotent(draft, 1, { ...READY_AVAIL, ...patch }, runStart);
      expect(res, expected).toMatchObject({ ok: false, reason: expected });
    }
    expect(runStart).not.toHaveBeenCalled();
  });

  it("bounds plans per workspace at MAX_PLANS_PER_SHOP, isolates workspaces, and clears everything on sign-out (bumpDraftGen)", () => {
    for (let i = 0; i < MAX_PLANS_PER_SHOP + 1; i++) {
      savePlanDraft(syntheticPlan({ planId: `p-${i}`, shopId: "shop-a" }));
    }
    savePlanDraft(syntheticPlan({ planId: "other", shopId: "shop-b" }));
    expect(getPlanDraft("shop-a", "p-0")).toBeNull();
    expect(getPlanDraft("shop-a", `p-${MAX_PLANS_PER_SHOP}`)).not.toBeNull();
    expect(getPlanDraft("shop-b", "other")).not.toBeNull();

    raiseDraftGen();
    announceDraftGen();
    expect(getPlanDraft("shop-a", `p-${MAX_PLANS_PER_SHOP}`)).toBeNull();
    expect(getPlanDraft("shop-b", "other")).toBeNull();
  });
});

describe("monotonic JobTransitionGuard and middle-step recovery (planState.ts)", () => {
  beforeEach(() => {
    setLang("en");
    clearPlanState();
    resetStopQueue();
  });

  it("blocks late working events from resurrecting a stopped job and drops lower rev, older timestamps, and scope mismatches", () => {
    const working = threeStepJob({ stage: "working", rev: 2, at: BASE_TIME });
    const stopped = threeStepJob({ stage: "cancelled", rev: 3, at: BASE_TIME + 10 });

    // Confirmed cancelled job never resurrects when a stale working payload lands.
    const lateWorking = applyMonotonicJobUpdate(stopped, working, { shopId: "shop-a" });
    expect(lateWorking.accepted).toBe(false);
    expect(lateWorking.reason).toBe("stopped_fence");
    expect(lateWorking.job.stage).toBe("cancelled");

    // Across a fresh mount (`prev === null`), a recorded stop fence blocks stale rev <= fence.rev or older at < fence.at.
    recordStoppedFence("shop-a", stopped.id, stopped.at, stopped.rev ?? null);
    const reopenedStale = applyMonotonicJobUpdate(null, working, {
      shopId: "shop-a",
      stoppedFence: getStoppedFence("shop-a", stopped.id),
    });
    expect(reopenedStale.accepted).toBe(false);
    expect(reopenedStale.reason).toBe("stopped_fence");
    expect(reopenedStale.job.stage).toBe("cancelled");

    // Stale lower revision on a running job is dropped.
    const rev4 = threeStepJob({ stage: "working", rev: 4, at: BASE_TIME + 20 });
    const rev3 = threeStepJob({ stage: "working", rev: 3, at: BASE_TIME + 25 });
    expect(applyMonotonicJobUpdate(rev4, rev3, { shopId: "shop-a" })).toMatchObject({ accepted: false, reason: "stale_rev" });

    // Scope mismatch rejects cross-workspace or cross-role transitions via #1155's guardJobTransition.
    const mismatch = applyMonotonicJobUpdate(working, stopped, {
      expectedScope: { shopId: "shop-a", role: "owner" },
      currentScope: { shopId: "shop-b", role: "owner" },
    });
    expect(mismatch.accepted).toBe(false);
    expect(mismatch.reason).toBe("scope_mismatch");
    expect(mismatch.guard?.reason).toBe("scope_mismatch");
  });

  it("preserves prior evidence on middle-step failure, locks retry on unconfirmed external effects, and pins exact result versions", () => {
    const failedMiddle = threeStepJob();
    const safeRec = evaluateJobRecovery(failedMiddle, READY_AVAIL);
    expect(safeRec.mode).toBe("safe_retry");
    expect(safeRec.reconcileRequired).toBe(false);
    expect(safeRec.preservedSteps).toHaveLength(1);
    expect(safeRec.preservedSteps[0]).toMatchObject({
      index: 0,
      tool: "invoices.list",
      saw: "Invoice #108, ฿12,900",
    });
    expect(safeRec.interruptedStep).toMatchObject({ index: 1, tool: "email.send", isExternalEffect: true });
    expect(safeRec.controls.retry.available).toBe(true);
    expect(safeRec.resultVersion).toMatchObject({ revLabel: "2", rev: 2, exactKey: `job-3step-1:v2@${Math.floor(BASE_TIME)}` });

    // Unconfirmed external effect locks retry, skip, and restart completely -> zero duplicate external actions.
    const unconfirmed = threeStepJob({ stage: "unconfirmed", next: [] });
    const recUnconfirmed = evaluateJobRecovery(unconfirmed, READY_AVAIL);
    expect(recUnconfirmed.mode).toBe("reconcile_first");
    expect(recUnconfirmed.reconcileRequired).toBe(true);
    expect(recUnconfirmed.controls.retry.available).toBe(false);
    expect(recUnconfirmed.controls.restart.available).toBe(false);
    expect(recUnconfirmed.preservedSteps).toHaveLength(1);

    // Member removed disables retry/restart honestly.
    const recRemoved = evaluateJobRecovery(failedMiddle, { ...READY_AVAIL, memberRemoved: true });
    expect(recRemoved.mode).toBe("member_unavailable");
    expect(recRemoved.unavailableReasonKey).toBe("job.recovery.unavailableMemberRemoved");
    expect(recRemoved.controls.retry.available).toBe(false);

    // Draft result pins exact version and opens as draft.
    const drafted = threeStepJob({ stage: "drafted", rev: 5, draft: "Reminder text v5" });
    expect(resultVersionOf(drafted)).toMatchObject({ revLabel: "5", rev: 5, openKind: "draft" });
  });
});

describe("PlanReview and JobCanvas mounted recovery flows (jsdom)", () => {
  let host: HTMLElement;
  let root: Root;
  const q = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  const setFieldValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });

  beforeEach(() => {
    setLang("en");
    clearPlanState();
    resetStopQueue();
    getStore().dispatch({ type: "conn", status: "open" });
    getStore().dispatch({
      type: "bots",
      bots: [{ name: "nam", display_name: "Nam", is_default: false, model: "", provider: "", description: "", status: "online", running: false }],
    });
    host = document.createElement("aside");
    host.dataset.testid = "canvas";
    host.tabIndex = -1;
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearPlanState();
    resetStopQueue();
    getStore().actions.closeCanvas();
    getStore().dispatch({ type: "bots", bots: [] });
    getStore().dispatch({ type: "conn", status: "open" });
    vi.restoreAllMocks();
  });

  it("renders PlanReview inside JobCanvas, invalidates Start on revision until confirmed, and starts idempotently retaining SourceReturnTarget", async () => {
    const plan = savePlanDraft(syntheticPlan({ shopId: "" }));
    const startedIds: string[] = [];
    registerPlanStarter("", async ({ startKey }) => {
      startedIds.push(startKey);
      return { jobId: "job-3step-1", already: false };
    });

    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: `plan:${plan.planId}` }} />));
    await settle();

    expect(q("plan-review")).not.toBeNull();
    expect(q("plan-rev")!.textContent).toBe("Rev 1");
    expect(q("plan-permission-boundary")!.textContent).toContain("never grants photo access, publication, spending, or standing permission");
    expect(q("plan-start")!.hasAttribute("disabled")).toBe(false);

    // Revise the plan: editing bumps Rev to 2 and disables Start until Rev 2 is explicitly confirmed.
    act(() => q("plan-revise-toggle")!.click());
    setFieldValue(q("plan-goal-input") as HTMLTextAreaElement, "Remind Kla about invoice #108 with Friday due date.");
    act(() => q("plan-revise-save")!.click());
    await settle();

    expect(q("plan-rev")!.textContent).toBe("Rev 2");
    expect(q("plan-revised-notice")!.textContent).toContain("previous Start action is no longer valid");
    expect(q("plan-start")!.hasAttribute("disabled")).toBe(true);

    // Confirm Rev 2 -> Start re-enables, clicking Start twice starts strictly one logical job.
    act(() => q("plan-confirm-rev")!.click());
    await settle();
    expect(q("plan-start")!.hasAttribute("disabled")).toBe(false);

    act(() => q("plan-start")!.click());
    act(() => q("plan-start")!.click());
    await settle();

    expect(startedIds).toHaveLength(1);
    expect(q("plan-started-notice")!.textContent).toContain("Rev 2");
    expect(getJobSourceTarget("", "job-3step-1")?.source).toEqual({ shopId: "", chatKey: "nam", threadId: "t-42" });
  });

  it("shows preserved Step 1 evidence, locks retry on unconfirmed external effect with Check status, and disables retry when member is removed", async () => {
    // 1. Middle-step failure with preserved Step 1 evidence and exact Version badge.
    const failedJob = threeStepJob();
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(failedJob);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: failedJob.id }} />));
    await settle();

    expect(q("canvas-last-update")).not.toBeNull();
    expect(q("job-result-version")!.textContent).toBe("Version 2");
    expect(q("job-preserved-evidence")!.textContent).toContain("1 earlier step finished");
    expect(q("job-preserved-step")!.textContent).toContain("Invoice #108");
    expect(q("job-next-retry")!.hasAttribute("disabled")).toBe(false);

    // 2. Member removed: Retry and Skip become disabled with honest explanation.
    act(() => {
      getStore().dispatch({
        type: "bots",
        bots: [{ name: "pim", display_name: "Pim", is_default: false, model: "", provider: "", description: "", status: "online", running: false }],
      });
    });
    await settle();
    expect(q("job-control-unavailable")!.textContent).toContain("removed from your team");
    expect(q("job-next-retry")!.hasAttribute("disabled")).toBe(true);

    // 3. Unconfirmed external action: reconcile banner shown, retry buttons absent, Check status safely refreshes.
    const unconfirmed = threeStepJob({ id: "job-unconfirmed-1", stage: "unconfirmed", next: [], rev: 3 });
    const readSpy = vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(unconfirmed);
    act(() => {
      getStore().dispatch({
        type: "bots",
        bots: [{ name: "nam", display_name: "Nam", is_default: false, model: "", provider: "", description: "", status: "online", running: false }],
      });
      root.render(<JobCanvas canvas={{ kind: "job", job: unconfirmed.id }} />);
    });
    await settle();
    expect(q("job-reconcile-banner")!.textContent).toContain("Check before retrying");
    expect(q("job-next-retry")).toBeNull();
    const readsBefore = readSpy.mock.calls.length;
    act(() => q("job-reconcile-check")!.click());
    await settle();
    expect(readSpy.mock.calls.length).toBeGreaterThan(readsBefore);
  });

  it("renders standalone PlanReview with honest source-deleted note when original chat is gone", async () => {
    const plan = syntheticPlan({ sourceDeleted: true });
    act(() =>
      root.render(
        <PlanReview
          plan={plan}
          availability={READY_AVAIL}
          onRevise={() => {}}
          onStart={async () => ({ ok: true, jobId: "j1", already: false, startKey: plan.startKey, planRev: 1, source: plan.source })}
        />,
      ),
    );
    await settle();
    expect(q("plan-source-deleted")!.textContent).toContain("Original chat was deleted.");
    expect(q("plan-source-return")).toBeNull();
  });

  it("renders a clean unavailable state instead of infinite Loading when a plan: id is missing or evicted (#1156)", async () => {
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: "plan:missing-plan" }} />));
    await settle();
    expect(q("job-loading")).toBeNull();
    expect(q("job-unavailable")).not.toBeNull();
    expect(q("canvas-close")).not.toBeNull();
  });

  it("applies synthesized cancelled state immediately when a stale working poll lands after Stop, and fences unversioned reopens at equal timestamp (#1156)", async () => {
    const working = threeStepJob({ id: "job-stop-fence-1", stage: "working", rev: undefined, at: BASE_TIME });
    // Unversioned fresh mount at equal timestamp must be fenced to cancelled.
    recordStoppedFence("shop-a", working.id, working.at, null);
    const reopenedUnversioned = applyMonotonicJobUpdate(null, working, {
      shopId: "shop-a",
      stoppedFence: getStoppedFence("shop-a", working.id),
    });
    expect(reopenedUnversioned.accepted).toBe(false);
    expect(reopenedUnversioned.reason).toBe("stopped_fence");
    expect(reopenedUnversioned.job.stage).toBe("cancelled");

    // Mounted JobCanvas: missionStop confirms stop, then the post-stop read returns stale working -> transitions to Stopped immediately.
    resetStopQueue();
    const stopSpy = vi.spyOn(getStore().actions, "missionStop").mockResolvedValue({ job: working.id, already: false });
    vi.spyOn(getStore().actions, "missionJob").mockResolvedValue(working);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: working.id }} />));
    await settle();
    expect(q("canvas-tag")!.textContent).toBe("Working");

    act(() => q("job-stop")!.click());
    await settle();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(q("canvas-tag")!.textContent).toBe("Stopped");
  });

  it("routes Back to chat through chatTarget for fold:<bot>:<thread> keys instead of passing 'fold' as the bot (#1156)", async () => {
    const plan = savePlanDraft(
      syntheticPlan({
        planId: "plan-fold-source",
        shopId: "",
        source: { shopId: "", chatKey: "fold:nam:t-99", threadId: "t-99" },
      }),
    );
    const openThreadSpy = vi.spyOn(getStore().actions, "openThread").mockResolvedValue(true);
    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: `plan:${plan.planId}` }} />));
    await settle();
    act(() => q("plan-source-return")!.click());
    expect(openThreadSpy).toHaveBeenCalledWith("nam", "t-99");
  });

  it("masks secrets in caught Start error messages before returning or rendering them (#1156)", async () => {
    const secret = `ghp_${"Z9y8X7w6".repeat(5)}`;
    const plan = savePlanDraft(syntheticPlan({ planId: "plan-secret-err", shopId: "" }));
    registerPlanStarter("", async () => {
      throw new Error(`Rejected with token ${secret}`);
    });

    const outcome = await startPlanIdempotent(plan, 1, READY_AVAIL, async () => {
      throw new Error(`Rejected with token ${secret}`);
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.message).toContain(MASK);
      expect(outcome.message).not.toContain(secret);
    }

    act(() => root.render(<JobCanvas canvas={{ kind: "job", job: `plan:${plan.planId}` }} />));
    await settle();
    act(() => q("plan-start")!.click());
    await settle();
    expect(q("plan-start-error")!.textContent).toContain(MASK);
    expect(q("plan-start-error")!.textContent).not.toContain(secret);
  });
});
