// Tests for the single keyed Tasks projection separating jobs, open questions, and unread results (UX C01, #1155).
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { LANGS, setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import type { Ask } from "../state/store";
import { WorkProjectionView } from "./RecentWork";
import {
  applyTasksSnapshot,
  canCompareScopes,
  clearTasksProjectionState,
  compareTasksCounts,
  deferJob,
  guardJobTransition,
  isJobDeferred,
  jobSourcesFromChats,
  MAX_DEFERRED_PER_SHOP,
  MAX_TASK_WORKSPACES,
  projectTasks,
  undeferJob,
  type TasksProjectionInput,
} from "./tasksProjection";
import { clearUnreadResults, markResultRead } from "./unreadResults";

const NOW_SEC = Math.floor(Date.parse("2026-12-22T09:30:00Z") / 1000);
const NOW_MS = NOW_SEC * 1000;
const noop = () => {};

function makeAsk(bot: string, id: string, title = "Confirm reply"): Ask {
  return {
    bot,
    ts: NOW_SEC - 20,
    item: {
      kind: "approval",
      id,
      ts: NOW_SEC - 20,
      request_id: `req-${id}`,
      title,
      command: "line.reply",
      choices: ["once", "deny"],
    },
  };
}

function makeInput(over: Partial<TasksProjectionInput> = {}): TasksProjectionInput {
  return {
    shopId: "shop-a",
    shopName: "ร้านบ้านมะลิ",
    role: "owner",
    refreshSeq: 1,
    refreshedAt: NOW_MS,
    jobs: [],
    asks: [],
    ...over,
  };
}

afterEach(() => {
  clearTasksProjectionState();
  clearUnreadResults();
  setLang("en");
});

describe("projectTasks (UX C01, #1155)", () => {
  it("separates 1 waiting job with 2 open questions, 1 running job, and unread results; answering 1 question leaves the job waiting", () => {
    const jobs: JobRow[] = [
      { id: "job-wait", title: "Reply to LINE VIP orders", bot: "nam", stage: "proposed", at: NOW_SEC - 60 },
      { id: "job-run", title: "Draft 12.12 post", bot: "pim", stage: "working", at: NOW_SEC - 30 },
    ];
    const asks: Ask[] = [
      makeAsk("nam", "q1", "Approve reply to Khun Ploy"),
      makeAsk("nam", "q2", "Approve discount code for Khun Mint"),
    ];
    const proj = projectTasks(
      makeInput({
        jobs,
        asks,
        askJobIds: { "nam:q1": "job-wait", "nam:q2": "job-wait" },
        resultIds: ["made-1", "made-2"],
      }),
    );

    expect(proj.counts.waitingJobs).toBe(1);
    expect(proj.counts.inProgressJobs).toBe(1);
    expect(proj.counts.activeJobs).toBe(2);
    expect(proj.counts.openDecisions).toBe(2);
    expect(proj.counts.unreadResults).toBe(2);
    expect(proj.byBucket.waiting[0]?.id).toBe("job-wait");
    expect(proj.byBucket.waiting[0]?.openQuestionCount).toBe(2);
    expect(proj.byBucket.in_progress[0]?.id).toBe("job-run");

    // Answering one question leaves job-wait in Waiting with 1 remaining open question.
    const afterOne = projectTasks(
      makeInput({
        refreshSeq: 2,
        jobs,
        asks: [asks[1]],
        askJobIds: { "nam:q2": "job-wait" },
        resultIds: ["made-1", "made-2"],
      }),
    );
    expect(afterOne.counts.waitingJobs).toBe(1);
    expect(afterOne.counts.openDecisions).toBe(1);
    expect(afterOne.byBucket.waiting[0]?.openQuestionCount).toBe(1);
  });

  it("moves deferred jobs to the deferred filter, removes completed jobs from active count, and opening a result changes unread state only", () => {
    const jobs: JobRow[] = [
      { id: "job-1", title: "Check stock", bot: "nam", stage: "proposed", at: NOW_SEC - 50 },
      { id: "job-2", title: "Send summary", bot: "pim", stage: "working", at: NOW_SEC - 40 },
      { id: "job-3", title: "Weekly ledger", bot: "ton", stage: "drafted", at: NOW_SEC - 10 },
    ];
    const base = projectTasks(makeInput({ jobs, resultIds: ["made-a", "made-b"] }));
    expect(base.counts.waitingJobs).toBe(1);
    expect(base.counts.inProgressJobs).toBe(1);
    expect(base.counts.deferredJobs).toBe(0);
    expect(base.counts.finishedJobs).toBe(1);
    expect(base.counts.activeJobs).toBe(2);
    // job-3 (drafted) produces job:job-3 plus made-a, made-b => 3 unread results.
    expect(base.counts.unreadResults).toBe(3);

    // Deferring job-1 moves it to deferred and removes it from waiting & active counts.
    deferJob("shop-a", "job-1");
    const deferred = projectTasks(makeInput({ refreshSeq: 2, jobs, resultIds: ["made-a", "made-b"] }));
    expect(deferred.counts.waitingJobs).toBe(0);
    expect(deferred.counts.deferredJobs).toBe(1);
    expect(deferred.counts.activeJobs).toBe(1);
    expect(deferred.byBucket.deferred.map((j) => j.id)).toEqual(["job-1"]);

    // Completing job-2 removes it from active count into finished.
    const completedJobs: JobRow[] = [
      jobs[0],
      { ...jobs[1], stage: "sent", at: NOW_SEC },
      jobs[2],
    ];
    const afterComplete = projectTasks(makeInput({ refreshSeq: 3, jobs: completedJobs, resultIds: ["made-a", "made-b"] }));
    expect(afterComplete.counts.inProgressJobs).toBe(0);
    expect(afterComplete.counts.activeJobs).toBe(0);
    expect(afterComplete.counts.finishedJobs).toBe(2);

    // Opening a result changes unreadResults ONLY and leaves all job and decision counts untouched.
    const beforeOpen = afterComplete.counts;
    markResultRead("shop-a", "made-a");
    const afterOpen = projectTasks(makeInput({ refreshSeq: 3, jobs: completedJobs, resultIds: ["made-a", "made-b"] }));
    expect(afterOpen.counts.unreadResults).toBe(beforeOpen.unreadResults - 1);
    expect(afterOpen.counts.waitingJobs).toBe(beforeOpen.waitingJobs);
    expect(afterOpen.counts.inProgressJobs).toBe(beforeOpen.inProgressJobs);
    expect(afterOpen.counts.deferredJobs).toBe(beforeOpen.deferredJobs);
    expect(afterOpen.counts.finishedJobs).toBe(beforeOpen.finishedJobs);
    expect(afterOpen.counts.openDecisions).toBe(beforeOpen.openDecisions);

    // Undeferring restores job-1 to waiting.
    undeferJob("shop-a", "job-1");
    expect(isJobDeferred("shop-a", "job-1")).toBe(false);
  });

  it("distinguishes empty, restricted, partial, and failed states and compares counts only within same shop, role, and refreshSeq", () => {
    const empty = projectTasks(makeInput());
    const restricted = projectTasks(makeInput({ role: "helper", restricted: true }));
    const partial = projectTasks(makeInput({ partial: true }));
    const failed = projectTasks(makeInput({ failed: true }));

    expect(empty.scope.status).toBe("empty");
    expect(restricted.scope.status).toBe("restricted");
    expect(partial.scope.status).toBe("partial");
    expect(failed.scope.status).toBe("failed");

    const s1 = projectTasks(makeInput({ shopId: "shop-a", role: "owner", refreshSeq: 5 }));
    const s1Same = projectTasks(makeInput({ shopId: "shop-a", role: "owner", refreshSeq: 5, resultIds: ["r1"] }));
    const s2Shop = projectTasks(makeInput({ shopId: "shop-b", role: "owner", refreshSeq: 5 }));
    const s2Role = projectTasks(makeInput({ shopId: "shop-a", role: "helper", refreshSeq: 5 }));
    const s2Seq = projectTasks(makeInput({ shopId: "shop-a", role: "owner", refreshSeq: 6 }));

    expect(canCompareScopes(s1.scope, s1Same.scope)).toBe(true);
    expect(compareTasksCounts(s1, s1Same)?.unreadResultsDelta).toBe(1);
    expect(canCompareScopes(s1.scope, s2Shop.scope)).toBe(false);
    expect(compareTasksCounts(s1, s2Shop)).toBeNull();
    expect(canCompareScopes(s1.scope, s2Role.scope)).toBe(false);
    expect(canCompareScopes(s1.scope, s2Seq.scope)).toBe(false);
  });

  it("handles duplicate updates, out-of-order snapshots, deleted source chat, and 20+ items cleanly", () => {
    const dupJobs: JobRow[] = [
      { id: "j-dup", title: "Old title", bot: "nam", stage: "proposed", at: NOW_SEC - 100, rev: 1 },
      { id: "j-dup", title: "Newest title", bot: "nam", stage: "working", at: NOW_SEC - 50, rev: 2 },
      { id: "j-dup", title: "Stale replay", bot: "nam", stage: "proposed", at: NOW_SEC - 20, rev: 1 },
    ];
    const dupAsks: Ask[] = [makeAsk("nam", "a1"), makeAsk("nam", "a1")];
    const deduped = projectTasks(
      makeInput({
        refreshSeq: 10,
        jobs: dupJobs,
        asks: dupAsks,
        jobSources: { "j-dup": { chatKey: "fold:nam:t-gone", threadId: "t-gone" } },
        existingChatKeys: new Set(["nam"]),
      }),
    );
    expect(deduped.jobs).toHaveLength(1);
    expect(deduped.jobs[0]?.title).toBe("Newest title");
    expect(deduped.counts.openDecisions).toBe(1);
    expect(deduped.jobs[0]?.source).toBeNull();
    expect(deduped.jobs[0]?.sourceDeleted).toBe(true);

    // Out-of-order snapshot with lower refreshSeq is rejected.
    const older = projectTasks(makeInput({ refreshSeq: 9, jobs: [] }));
    expect(applyTasksSnapshot(deduped, older)).toBe(deduped);
    // Newer snapshot or different shop is accepted.
    const newer = projectTasks(makeInput({ refreshSeq: 11, jobs: [] }));
    expect(applyTasksSnapshot(deduped, newer)).toBe(newer);
    const otherShop = projectTasks(makeInput({ shopId: "shop-b", refreshSeq: 1, jobs: [] }));
    expect(applyTasksSnapshot(deduped, otherShop)).toBe(otherShop);

    // 25 items across all four buckets keep exact keyed counts.
    const manyJobs: JobRow[] = Array.from({ length: 25 }, (_, i) => ({
      id: `job-${i}`,
      title: `Job ${i}`,
      bot: i % 2 === 0 ? "nam" : "pim",
      stage: i < 7 ? "proposed" : i < 14 ? "working" : i < 19 ? "paused" : "sent",
      at: NOW_SEC - i * 10,
    }));
    const many = projectTasks(makeInput({ refreshSeq: 12, jobs: manyJobs }));
    expect(many.jobs).toHaveLength(25);
    expect(many.counts.waitingJobs).toBe(7);
    expect(many.counts.inProgressJobs).toBe(7);
    expect(many.counts.deferredJobs).toBe(5);
    expect(many.counts.finishedJobs).toBe(6);
    expect(many.counts.activeJobs).toBe(14);
  });

  it("extracts originating chat sources from chats' given-work items, preferring own threads over main chats (383i)", () => {
    const sources = jobSourcesFromChats({
      buddy: {
        items: [
          { kind: "user" },
          { kind: "given", job: { id: "j-main" } },
          { kind: "given", job: { id: "j-both" } },
        ],
      },
      "fold:buddy:cht-42": {
        items: [
          { kind: "given", job: { id: "j-thread" } },
          { kind: "given", job: { id: "j-both" } },
        ],
      },
      "fold:bad": {
        items: [{ kind: "given", job: { id: "j-bad" } }],
      },
    });
    expect(sources).toEqual({
      "j-main": { chatKey: "buddy" },
      "j-thread": { chatKey: "fold:buddy:cht-42", threadId: "cht-42" },
      "j-both": { chatKey: "fold:buddy:cht-42", threadId: "cht-42" },
      "j-bad": { chatKey: "fold:bad" },
    });

    const proj = projectTasks(
      makeInput({
        refreshSeq: 20,
        jobs: [{ id: "j-thread", title: "Reply to Somchai", bot: "nam", stage: "drafted", at: NOW_SEC - 10 }],
        jobSources: sources,
        existingChatKeys: new Set(["buddy", "nam", "fold:buddy:cht-42"]),
      }),
    );
    expect(proj.jobs[0]?.source).toEqual({ shopId: "shop-a", chatKey: "fold:buddy:cht-42", threadId: "cht-42" });
    expect(proj.jobs[0]?.sourceDeleted).toBe(false);
  });

  it("exports #1156 JobTransitionGuard blocking illegal transitions and enforces deferral bounds + sign-out clear", () => {
    const proj = projectTasks(
      makeInput({
        jobs: [{ id: "j-wait", title: "Wait job", bot: "nam", stage: "proposed", at: NOW_SEC }],
        asks: [makeAsk("nam", "q1")],
        askJobIds: { "nam:q1": "j-wait" },
      }),
    );
    const waitingJob = proj.jobs[0];
    expect(guardJobTransition(waitingJob, "in_progress").allowed).toBe(false);
    expect(guardJobTransition(waitingJob, "in_progress").reason).toBe("open_questions_pending");
    expect(guardJobTransition(waitingJob, "deferred").allowed).toBe(true);
    expect(
      guardJobTransition(waitingJob, "deferred", { shopId: "shop-a", role: "owner" }, { shopId: "shop-b", role: "owner" }).reason,
    ).toBe("scope_mismatch");

    // Deferral eviction bounds (CodeRabbit rule 6).
    for (let i = 0; i < MAX_TASK_WORKSPACES + 1; i += 1) {
      deferJob(`ws-${i}`, "j1");
    }
    expect(isJobDeferred("ws-0", "j1")).toBe(false);
    expect(isJobDeferred(`ws-${MAX_TASK_WORKSPACES}`, "j1")).toBe(true);

    clearTasksProjectionState();
    for (let i = 0; i < MAX_DEFERRED_PER_SHOP + 1; i += 1) {
      deferJob("shop-bound", `job-${i}`);
    }
    expect(isJobDeferred("shop-bound", "job-0")).toBe(false);
    expect(isJobDeferred("shop-bound", `job-${MAX_DEFERRED_PER_SHOP}`)).toBe(true);

    // Deliberate sign-out clears deferrals.
    raiseDraftGen();
    announceDraftGen();
    expect(isJobDeferred("shop-bound", `job-${MAX_DEFERRED_PER_SHOP}`)).toBe(false);
  });

  it("renders WorkProjectionView across all four locales with deleted-source fallback and separate counts", () => {
    const proj = projectTasks(
      makeInput({
        jobs: [{ id: "j1", title: "ส่งใบเสนอราคา", bot: "nam", stage: "proposed", at: NOW_SEC - 15 }],
        asks: [makeAsk("nam", "q1"), makeAsk("nam", "q2")],
        askJobIds: { "nam:q1": "j1", "nam:q2": "j1" },
        existingChatKeys: new Set(),
        resultIds: ["r1"],
      }),
    );
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(
        createElement(WorkProjectionView, {
          projection: proj,
          bucket: "waiting",
          nowMs: NOW_MS,
          nameOf: () => "Nam",
          onBucket: noop,
          onOpenNeeds: noop,
          onOpenResults: noop,
          onOpenJob: noop,
          onReturnSource: noop,
          onDefer: noop,
          onResume: noop,
        }),
      );
      expect(html).toContain('data-testid="tasks-work-projection"');
      expect(html).toContain('data-testid="tasks-count-waiting"');
      expect(html).toContain('data-testid="tasks-open-needs"');
      expect(html).toContain('data-testid="tasks-open-results"');
      expect(html).toContain('data-testid="tasks-job-deleted-j1"');
      expect(html).toContain("ส่งใบเสนอราคา");
    }
  });
});
