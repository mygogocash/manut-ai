// How a task reads as a job, and a run as a member's work (work.ts, view.ts), as apps/api's own jobs list reads them
// (workers.ts `jobOf`, `endingOf`): the member whose run has the job now, where it stands, and what its timing says.
import { beforeEach, describe, expect, it } from "vitest";
import { buildLiveStepEnd, buildLiveStepStart } from "../../../../../packages/agent-events/src/liveSteps";
import { setLang, t } from "../../i18n";
import type { ShopAction, ShopAttempt, ShopSnapshot, ShopTask, TeamRoutine } from "./shop";
import { routineSchedule, memberOf, taskRunning } from "./view";
import { activityOf, jobOf, jobRows, jobsTold, redoRefusal, stageOf, teamStateOf } from "./work";

const T = Date.UTC(2026, 10, 24, 3, 0, 0);

function attempt(over: Partial<ShopAttempt> = {}): ShopAttempt {
  return {
    id: "a1",
    executor: "nam",
    status: "done",
    outcome: "done",
    reason: "",
    claimedAt: T - 10_000,
    finishedAt: T - 6_000,
    deadline: T + 1_200_000,
    leaseUntil: T + 300_000,
    handedTo: null,
    costSatang: 38,
    tokens: 640,
    model: "claude-haiku-5-5",
    skippedAt: null,
    ...over,
  };
}

function task(over: Partial<ShopTask> = {}): ShopTask {
  return { id: "t1", title: "A reply to a customer", objective: "Draft a reply.", state: "draft", createdAt: T - 20_000, updatedAt: T - 10_000, actions: [], attempts: [attempt()], draft: null, raw: null, ...over };
}

const snap = (tasks: ShopTask[], over: Partial<ShopSnapshot> = {}): ShopSnapshot => ({ tasks, approvals: [], schedules: [], attention: [], attentionOff: false, unreadable: [], readAt: T, ...over });

beforeEach(() => setLang("en"));

describe("a task's member", () => {
  it("is the one whose run has it now, the newest claimed, and Buddy for a task no member ran", () => {
    expect(memberOf(task())).toBe("nam");
    // passed on and taken up: the member it went to
    expect(memberOf(task({ attempts: [attempt({ handedTo: "pim" }), attempt({ id: "a2", executor: "pim" })] }))).toBe("pim");
    expect(memberOf(task({ attempts: [] }))).toBe("buddy");
    // an executor that is not one of the team is not a member
    expect(memberOf(task({ attempts: [attempt({ executor: "stand-in" })] }))).toBe("buddy");
  });

  it("is working while its run can still act, and not once the run's deadline or report-by time has passed", () => {
    const live = attempt({ status: "active", outcome: "", finishedAt: null });
    expect(taskRunning(task({ attempts: [live] }), T)).toBe(true);
    expect(taskRunning(task({ attempts: [{ ...live, deadline: T - 1 }] }), T)).toBe(false);
    expect(taskRunning(task({ attempts: [{ ...live, leaseUntil: T - 1 }] }), T)).toBe(false);
    expect(taskRunning(task({ attempts: [], state: "running" }), T)).toBe(true);
  });
});

describe("the jobs of the newest read, by which a read that moved one is told from a read that did not", () => {
  const by = (id: string, executor: string, finishedAt: number, over: Partial<ShopAttempt> = {}) => task({ id, title: id, updatedAt: finishedAt, attempts: [attempt({ id: `run-${id}`, executor, claimedAt: finishedAt - 4_000, finishedAt, ...over })] });

  it("are each told with whose it is, where it stands and when it moved, the last to move first", () => {
    const got = jobsTold(snap([by("old", "nam", T - 9_000), by("new", "nam", T - 2_000, { outcome: "failed" }), by("post", "pim", T - 5_000)]));
    expect(got).toEqual([
      ["nam", "new", "new", "failed", (T - 2_000) / 1000],
      ["pim", "post", "post", "checked", (T - 5_000) / 1000],
      ["nam", "old", "old", "checked", (T - 9_000) / 1000],
    ]);
    expect(jobsTold(snap([]))).toEqual([]);
  });

  // CodeRabbit on #1308: the job that runs names what a member does, and it need not be their newest.
  it("tell a job that stopped from one that runs, though a newer one of the same member stands still", () => {
    const runs = by("old", "nam", T - 9_000, { status: "active", outcome: "", finishedAt: null, leaseUntil: T + 5_000 });
    const newer = by("new", "nam", T - 2_000);
    const was = jobsTold(snap([runs, newer]));
    const now = jobsTold(snap([runs, newer], { readAt: T + 60_000 }));
    expect(was.map((j) => [j[1], j[3]])).toEqual([["new", "checked"], ["old", "working"]]);
    expect(now.map((j) => [j[1], j[3]])).toEqual([["new", "checked"], ["old", "failed"]]);
    expect(JSON.stringify(now)).not.toBe(JSON.stringify(was));
  });

  it("leave out what Show older read, which is never read again, and the list marks it as older", () => {
    const older = { tasks: [by("then", "nam", T - 90_000)], next: null };
    expect(jobsTold(snap([by("new", "nam", T - 2_000)], { older })).map((j) => j[1])).toEqual(["new"]);
    expect(jobRows(snap([by("new", "nam", T - 2_000)], { older })).map((j) => [j.id, j.older])).toEqual([["new", undefined], ["then", true]]);
  });

  it("give no time to a job the read has none for, so the read's own time does not make it a new one at every read", () => {
    const untimed = task({ id: "bare", createdAt: null, updatedAt: null, attempts: [attempt({ claimedAt: null, finishedAt: null })] });
    expect(jobsTold(snap([untimed]))).toEqual([["nam", "bare", "A reply to a customer", "checked", null]]);
    expect(jobsTold(snap([untimed], { readAt: T + 60_000 }))).toEqual(jobsTold(snap([untimed])));
  });
});

describe("where a job stands", () => {
  it("reads a member's run as the API's jobs list does", () => {
    expect(stageOf(task({ draft: { member: "nam", job: "reply", text: "Hi", at: T - 6_000 } }), false, T)).toBe("drafted");
    // done with nothing to write: it checked and found nothing
    expect(stageOf(task(), false, T)).toBe("checked");
    expect(stageOf(task({ attempts: [attempt({ outcome: "failed", reason: "budget" })] }), false, T)).toBe("failed");
    expect(stageOf(task({ attempts: [attempt({ outcome: "cancelled" })] }), false, T)).toBe("cancelled");
    // an active run past its deadline can no longer act: the sweep will fail it
    expect(stageOf(task({ attempts: [attempt({ status: "active", outcome: "", finishedAt: null, deadline: T - 1 })] }), false, T)).toBe("failed");
    // a finished run with no outcome kept is never read as a success
    expect(stageOf(task({ attempts: [attempt({ outcome: "" })] }), false, T)).toBe("failed");
    // passed on, not taken up yet
    expect(stageOf(task({ attempts: [attempt({ handedTo: "pim" })] }), false, T)).toBe("working");
  });

  it("puts waiting for the owner first, and a run that stopped to ask where its action settled once it was answered", () => {
    const asked = attempt({ outcome: "awaiting_owner" });
    const action = { id: "x1", taskId: "t1", operationType: "line.message.push", targetResourceId: "bot", recipients: [], payload: {}, state: "proposed", proposedAt: T - 9_000, expiresAt: T + 60_000, approvedAt: null, approvedBy: "", dispatchedAt: null, raw: null };
    expect(stageOf(task({ attempts: [asked], actions: [action] }), true, T)).toBe("proposed");
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "confirmed" }] }), false, T)).toBe("sent");
    // the request left with no answer (expired, withdrawn): nothing went out
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "expired" }] }), false, T)).toBe("cancelled");
    expect(stageOf(task({ attempts: [asked], actions: [] }), false, T)).toBe("cancelled");
    // an action whose outcome is unknown reads unconfirmed, never failed, while confirmed and approved stay ahead of it (item 360b)
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "unknown" }] }), false, T)).toBe("unconfirmed");
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "unknown" }, { ...action, id: "x2", state: "failed" }] }), false, T)).toBe("unconfirmed");
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "confirmed" }, { ...action, id: "x2", state: "unknown" }] }), false, T)).toBe("sent");
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "approved" }, { ...action, id: "x2", state: "unknown" }] }), false, T)).toBe("approved");
    expect(stageOf(task({ attempts: [asked], actions: [{ ...action, state: "failed" }] }), false, T)).toBe("failed");
    expect(stageOf(task({ attempts: [], state: "cancelled", actions: [{ ...action, state: "unknown" }] }), false, T)).toBe("unconfirmed");
    // a failed member run or failed task with an unknown action also reads unconfirmed
    expect(stageOf(task({ attempts: [attempt({ outcome: "failed", reason: "budget" })], actions: [{ ...action, state: "unknown" }] }), false, T)).toBe("unconfirmed");
    expect(stageOf(task({ attempts: [], state: "failed", actions: [{ ...action, state: "unknown" }] }), false, T)).toBe("unconfirmed");
    expect(stageOf(task({ attempts: [], state: "failed", actions: [{ ...action, state: "failed" }] }), false, T)).toBe("failed");
  });

  it("gives a run no time it does not know, and a job that is still running no total time", () => {
    const job = jobOf(snap([task({ attempts: [attempt({ claimedAt: null })] })]), "t1");
    expect(job?.trace[0].ms).toBe(-1);
    expect(job?.tookSeconds).toBeNull();
    const running = jobOf(snap([task({ attempts: [attempt({ status: "active", outcome: "", finishedAt: null })] })]), "t1");
    expect(running).toMatchObject({ stage: "working", tookSeconds: null });
    expect(running?.trace[0]).toMatchObject({ result: "running", ms: 10_000 });
  });

  it("says a run a stop ended is stopped, neither passed nor failed, so the canvas never ticks it (item 325)", () => {
    const job = jobOf(snap([task({ attempts: [attempt({ id: "a0", claimedAt: T - 20_000 }), attempt({ outcome: "cancelled" })] })]), "t1");
    expect(job?.stage).toBe("cancelled");
    expect(job?.trace.map((s) => s.result)).toEqual(["pass", "stopped"]);
  });

  it("writes failed, lapsed, and cancelled step outcomes in plain localized words rather than raw codes (item 359b)", () => {
    const budgeted = jobOf(snap([task({ attempts: [attempt({ outcome: "failed", reason: "budget" })] })]), "t1");
    expect(budgeted?.trace[0]?.found).toBe(t("job.reason.budget"));

    const timedOut = jobOf(snap([task({ attempts: [attempt({ status: "active", outcome: "", finishedAt: null, deadline: T - 1 })] })]), "t1");
    expect(timedOut?.trace[0]?.found).toBe(t("job.reason.deadline"));

    const silent = jobOf(snap([task({ attempts: [attempt({ status: "active", outcome: "", finishedAt: null, leaseUntil: T - 1 })] })]), "t1");
    expect(silent?.trace[0]?.found).toBe(t("job.reason.silent"));

    const removed = jobOf(snap([task({ attempts: [attempt({ outcome: "cancelled", reason: "member_off" })] })]), "t1");
    expect(removed?.trace[0]?.found).toBe(t("job.reason.memberOff"));

    const handed = jobOf(snap([task({ attempts: [attempt({ handedTo: "pim" })] })]), "t1");
    expect(handed?.trace[0]?.found).toBe("→ pim");
  });
});

describe("what a listed job says for the line in the chat that gave it out (item 383c3a)", () => {
  const action = (over: Partial<ShopAction> = {}): ShopAction => ({ id: "x1", taskId: "t1", operationType: "line.message.push", targetResourceId: "bot", recipients: [], payload: {}, state: "proposed", proposedAt: T - 9_000, expiresAt: T + 60_000, approvedAt: null, approvedBy: "", dispatchedAt: null, raw: null, ...over });
  const row = (over: Partial<ShopTask>) => jobRows(snap([task(over)]))[0];

  it("says how long the work took, as the job itself does, and nothing while it runs or when a time is missing", () => {
    expect(row({}).tookSeconds).toBe(4);
    const passedOn = [attempt({ handedTo: "pim" }), attempt({ id: "a2", executor: "pim", claimedAt: T - 5_000, finishedAt: T - 2_000 })];
    expect(row({ attempts: passedOn }).tookSeconds).toBe(7);
    expect(row({ attempts: passedOn }).tookSeconds).toBe(jobOf(snap([task({ attempts: passedOn })]), "t1")?.tookSeconds);
    for (const unknown of [[attempt({ status: "active", outcome: "", finishedAt: null })], [attempt({ claimedAt: null })], []]) {
      expect("tookSeconds" in row({ attempts: unknown }), JSON.stringify(unknown)).toBe(false);
    }
  });

  it("says of a stopped job that none of it went out only when every action it asked for is known never to have left", () => {
    const stopped = [attempt({ outcome: "cancelled" })];
    expect(row({ attempts: stopped, raw: { actions: [] } })).toMatchObject({ stage: "cancelled", unsent: true });
    for (const state of ["rejected", "expired", "proposed"]) {
      expect(row({ attempts: stopped, actions: [action({ state })], raw: { actions: [{ state }] } }), state).toMatchObject({ stage: "cancelled", unsent: true });
    }
    // one that went out, may have, is on its way or was refused by its provider, and one in a state this build does not know: nothing is claimed
    for (const state of ["confirmed", "approved", "dispatching", "unknown", "failed", "superseded", ""]) {
      expect("unsent" in row({ attempts: stopped, actions: [action({ id: "x0", state: "rejected" }), action({ state })], raw: { actions: [{ state: "rejected" }, { state }] } }), state || "no state").toBe(false);
    }
    // fail closed whenever raw.actions is missing, not an array, or differs in length from decoded actions
    expect("unsent" in row({ attempts: stopped, raw: null })).toBe(false);
    expect("unsent" in row({ attempts: stopped, raw: {} })).toBe(false);
    expect("unsent" in row({ attempts: stopped, raw: { actions: "bad" } })).toBe(false);
    expect("unsent" in row({ attempts: stopped, actions: [action({ state: "rejected" })], raw: { actions: [] } })).toBe(false);
    expect("unsent" in row({ attempts: stopped, raw: { actions: [{ state: "confirmed" }] } })).toBe(false);
  });

  it("says it of no job that was not stopped, whose own words tell what came of it", () => {
    expect("unsent" in row({})).toBe(false);
    expect("unsent" in row({ attempts: [attempt({ outcome: "failed", reason: "budget" })] })).toBe(false);
    expect("unsent" in row({ attempts: [attempt({ status: "active", outcome: "", finishedAt: null })] })).toBe(false);
  });

  it("marks listed tasks whose finished runs were pruned after 30 days as historyPruned instead of working (383h)", () => {
    // Pruned task with a surviving claim log entry: not working, flagged historyPruned.
    const prunedClaim = row({
      state: "draft",
      attempts: [],
      actions: [],
      draft: null,
      raw: { events: [{ kind: "created" }, { kind: "agent", via: "attempt:claim:a1" }] },
    });
    expect(prunedClaim).toMatchObject({ stage: "checked", historyPruned: true });

    // Pruned task whose log compacted past the created entry: also flagged historyPruned.
    const prunedCompacted = row({
      state: "draft",
      attempts: [],
      actions: [],
      draft: null,
      raw: { events: [] },
    });
    expect(prunedCompacted).toMatchObject({ stage: "checked", historyPruned: true });

    // Pruned task that still holds a draft reads as drafted rather than historyPruned.
    const prunedWithDraft = row({
      state: "draft",
      attempts: [],
      actions: [],
      draft: { member: "nam", job: "reply", text: "Hello", at: T - 1_000 },
      raw: { events: [{ kind: "created" }, { kind: "agent", via: "attempt:claim:a1" }] },
    });
    expect(prunedWithDraft.stage).toBe("drafted");
    expect("historyPruned" in prunedWithDraft).toBe(false);

    // Brand-new task whose first run has not started yet (created, zero claims): stays working without historyPruned.
    const brandNew = row({
      state: "draft",
      attempts: [],
      actions: [],
      draft: null,
      raw: { events: [{ kind: "created" }] },
    });
    expect(brandNew.stage).toBe("working");
    expect("historyPruned" in brandNew).toBe(false);
  });
});

describe("what a member's job offers next (item 237o2)", () => {
  const job = (attempts: ShopAttempt[], over: Partial<ShopTask> = {}) =>
    jobOf(snap([task({ id: "worker-task-1", attempts, ...over })]), "worker-task-1");

  it("offers Try again and Skip for a failed run, Start it again for a stopped one, and nothing while it runs or once it is done", () => {
    expect(job([attempt({ outcome: "failed", reason: "budget" })])?.next).toEqual(["retry", "skip"]);
    // a run that can no longer act reads failed, and offers the same
    expect(job([attempt({ status: "active", outcome: "", finishedAt: null, leaseUntil: T - 1 })])?.next).toEqual(["retry", "skip"]);
    expect(job([attempt({ outcome: "cancelled" })])?.next).toEqual(["restart"]);
    expect(job([attempt({ status: "active", outcome: "", finishedAt: null })])?.next).toEqual([]);
    expect(job([attempt()])?.next).toEqual([]);
  });

  it("offers Start it again for a run whose every request was declined or ran out, and nothing for one whose send went or may have", () => {
    const asked = attempt({ outcome: "awaiting_owner" });
    const action = { id: "x1", taskId: "worker-task-1", operationType: "google.sheets.append", targetResourceId: "sheet", recipients: [], payload: {}, state: "rejected", proposedAt: T - 9_000, expiresAt: T + 60_000, approvedAt: null, approvedBy: "", dispatchedAt: null, raw: null };
    expect(job([asked], { actions: [action, { ...action, id: "x2", state: "expired" }] })?.next).toEqual(["restart"]);
    for (const state of ["confirmed", "unknown", "failed", "dispatching", "proposed"]) {
      expect(job([asked], { actions: [{ ...action, state }] })?.next, state).toEqual([]);
    }
    // A failed run with an unknown action reads unconfirmed and never offers retry or skip, so a send that may have gone out is never repeated (item 360b).
    const unconfirmed = job([attempt({ outcome: "failed", reason: "budget" })], { actions: [{ ...action, state: "unknown" }] });
    expect(unconfirmed?.stage).toBe("unconfirmed");
    expect(unconfirmed?.next).toEqual([]);
    const stopped = job([attempt({ outcome: "cancelled" })], { actions: [{ ...action, state: "unknown" }] });
    expect(stopped?.stage).toBe("unconfirmed");
    expect(stopped?.next).toEqual([]);
    // A failed run with only a failed action stays failed and keeps retry and skip.
    const failedOnly = job([attempt({ outcome: "failed", reason: "budget" })], { actions: [{ ...action, state: "failed" }] });
    expect(failedOnly?.stage).toBe("failed");
    expect(failedOnly?.next).toEqual(["retry", "skip"]);
  });

  it("reads a skipped run as Partly done, its step struck as skipped, with nothing left to offer, and moves the job's time", () => {
    const skipped = job([attempt({ outcome: "failed", reason: "budget", skippedAt: T - 1_000 })]);
    expect(skipped).toMatchObject({ stage: "partly", next: [], at: (T - 1_000) / 1000 });
    expect(skipped?.trace.map((s) => s.result)).toEqual(["skipped"]);
  });

  it("has no road for a task that is not a member's job, so the canvas says it cannot be tried again from here", () => {
    expect(jobOf(snap([task({ attempts: [attempt({ outcome: "failed" })] })]), "t1")).not.toHaveProperty("next");
    expect(job([attempt({ executor: "stand-in", outcome: "failed" })])).not.toHaveProperty("next");
  });

  it("refuses redo when any external action is unknown (unconfirmed) or still dispatching (#1156)", () => {
    const action = { id: "x1", taskId: "worker-task-1", operationType: "line.message.push", targetResourceId: "bot", recipients: [], payload: {}, state: "unknown", proposedAt: T - 9_000, expiresAt: T + 60_000, approvedAt: T - 8_000, approvedBy: "owner:1", dispatchedAt: T - 8_000, raw: null };
    const unknownSnap = snap([task({ id: "worker-task-1", attempts: [attempt({ outcome: "failed", reason: "budget" })], actions: [action] })]);
    expect(redoRefusal(unknownSnap, "worker-task-1", T)).toBe("unconfirmed");

    const dispatchingSnap = snap([task({ id: "worker-task-1", attempts: [attempt({ outcome: "cancelled" })], actions: [{ ...action, state: "dispatching" }] })]);
    expect(redoRefusal(dispatchingSnap, "worker-task-1", T)).toBe("running");
  });
});

describe("the team's state", () => {
  it("is none for a read with no team, and counts the routines a pause would hold", () => {
    expect(teamStateOf(snap([]))).toBeNull();
    const routine = (id: string, paused: boolean): TeamRoutine => ({ id, name: id, action: "brief", member: "ton", when: "", timeZone: "Asia/Bangkok", asksFirst: false, paused, next: null, trigger: null, allowance: null, allowable: false, allowanceOffer: false });
    const state = teamStateOf(snap([], { team: { paused: true, since: T - 60_000, members: ["ton"], names: {}, faceRevs: {} }, routines: [routine("r1", false), routine("r2", true)] }));
    expect(state).toEqual({ paused: true, since: (T - 60_000) / 1000, members: ["ton"], routines: 1, running: [], holds: "routines",
      // the members the owner can still add from their templates (item 237e)
      templates: ["nam", "pim"], pausedMembers: {} });
    // A member the owner paused alone, in seconds as `since` is.
    expect(teamStateOf(snap([], { team: { paused: false, since: null, members: ["ton"], names: {}, faceRevs: {}, pausedMembers: { ton: T } } }))?.pausedMembers).toEqual({ ton: T / 1000 });
  });
});

describe("a routine's timing on a member's Schedule tab", () => {
  const routine = (trigger: unknown, when = "As the API says it"): TeamRoutine => ({ id: "r", name: "r", action: "brief", member: "ton", when, timeZone: "Asia/Bangkok", asksFirst: false, paused: false, next: null, trigger, allowance: null, allowable: false, allowanceOffer: false });

  it("is cron where the tab says that shape in the app's language, else the API's own words", () => {
    expect(routineSchedule(routine({ kind: "daily", at: "08:00" }))).toBe("0 8 * * *");
    expect(routineSchedule(routine({ kind: "weekly", weekdays: [1, 2, 3, 4, 5], at: "09:30" }))).toBe("30 9 * * 1-5");
    expect(routineSchedule(routine({ kind: "weekly", weekdays: [0], at: "10:00" }))).toBe("0 10 * * 0");
    expect(routineSchedule(routine({ kind: "weekly", weekdays: [0, 1, 2, 3, 4, 5, 6], at: "07:05" }))).toBe("5 7 * * *");
    expect(routineSchedule(routine({ kind: "monthly", day: 15, at: "18:00" }))).toBe("0 18 15 * *");
    for (const trigger of [{ kind: "monthly", day: "last", at: "18:00" }, { kind: "weekly", weekdays: [1, 3], at: "10:00" }, { kind: "window", from: "21:00", to: "08:00" }, { kind: "stockBelow", threshold: 5 }, null])
      expect(routineSchedule(routine(trigger))).toBe("As the API says it");
  });
});

describe("activity icon for each registered shop job draft (item 399)", () => {
  it("maps every registered kind from @manut/shop-jobs and falls back to msg for unknown or prototype names", () => {
    const draftTask = (id: string, job: string, offsetMs: number) =>
      task({ id, draft: { member: "ton", job, text: "Draft text", at: T - offsetMs } });
    const events = activityOf(
      snap([
        draftTask("t-reply", "reply", 1_000),
        draftTask("t-post", "post", 2_000),
        draftTask("t-page", "page", 3_000),
        draftTask("t-price", "price_sheet", 4_000),
        draftTask("t-summary", "daily_summary", 5_000),
        draftTask("t-books", "books_sheet", 6_000),
        draftTask("t-unknown", "unknown_kind", 7_000),
        draftTask("t-proto", "toString", 8_000),
      ]),
    );
    expect(events.map((e) => [e.job, e.kind])).toEqual([
      ["t-reply", "msg"],
      ["t-post", "post"],
      ["t-page", "post"],
      ["t-price", "money"],
      ["t-summary", "money"],
      ["t-books", "money"],
      ["t-unknown", "msg"],
      ["t-proto", "msg"],
    ]);
  });
});

describe("live step contract decoding on Connected jobs (item 384b)", () => {
  it("folds live worker step events from task.raw.events, deduplicates redeliveries, fails closed on unconfirmed steps, and masks customer words", () => {
    const startRead = buildLiveStepStart({
      stepId: "step:read_message",
      kind: "read_message",
      title: "Reading customer message",
      member: "nam",
      page: "message",
      refId: "msg-42",
      customerMasked: true,
      startedAt: new Date(T - 9_000).toISOString(),
    });
    const endRead = buildLiveStepEnd({
      stepId: "step:read_message",
      kind: "read_message",
      status: "done",
      title: "Read customer message",
      member: "nam",
      page: "message",
      refId: "msg-42",
      customerMasked: true,
      endedAt: new Date(T - 8_000).toISOString(),
    });
    const startModel = buildLiveStepStart({
      stepId: "step:call_model",
      kind: "call_model",
      title: "Preparing draft for 081-234-5678 ploy@shop.example",
      member: "nam",
      startedAt: new Date(T - 7_000).toISOString(),
    });

    const liveTask = task({
      attempts: [attempt({ id: "a1", status: "active", outcome: "", finishedAt: null })],
      raw: {
        events: [
          { seq: 1, kind: "agent", at: new Date(T - 9_000).toISOString(), attemptId: "a1", event: startRead },
          // Redelivered start and end for step:read_message must fold into ONE step.
          { seq: 2, kind: "agent", at: new Date(T - 9_000).toISOString(), attemptId: "a1", event: startRead },
          { seq: 3, kind: "agent", at: new Date(T - 8_000).toISOString(), attemptId: "a1", event: endRead },
          { seq: 4, kind: "agent", at: new Date(T - 8_000).toISOString(), attemptId: "a1", event: endRead },
          { seq: 5, kind: "agent", at: new Date(T - 7_000).toISOString(), attemptId: "a1", event: startModel },
        ],
      },
    });

    const job = jobOf(snap([liveTask]), "t1");
    expect(job?.trace).toHaveLength(2);
    expect(job?.trace[0]).toMatchObject({
      stepId: "a1:step:read_message",
      result: "pass",
      confirmedDone: true,
      ms: 1_000,
      live: expect.objectContaining({ kind: "read_message", status: "done", page: "message", refId: "msg-42", customerMasked: true }),
    });
    // Unclosed model step stays running with confirmedDone: false and PII masked.
    expect(job?.trace[1]).toMatchObject({
      stepId: "a1:step:call_model",
      result: "running",
      confirmedDone: false,
      ms: 7_000,
      live: expect.objectContaining({ kind: "call_model", status: "running" }),
    });
    expect(job?.trace[1]?.found).not.toContain("081-234-5678");
    expect(job?.trace[1]?.found).not.toContain("ploy@shop.example");

    // Even when the parent attempt ends `done`, an unclosed live step NEVER shows confirmedDone/pass.
    const endedUnclosed = task({
      attempts: [attempt({ id: "a1", status: "done", outcome: "done" })],
      raw: {
        events: [
          { seq: 1, kind: "agent", at: new Date(T - 7_000).toISOString(), attemptId: "a1", event: startModel },
        ],
      },
    });
    const endedJob = jobOf(snap([endedUnclosed]), "t1");
    expect(endedJob?.trace).toHaveLength(1);
    expect(endedJob?.trace[0]).toMatchObject({
      result: "stopped",
      confirmedDone: false,
    });

    // Known step kinds render in the user's active locale instead of hardcoded English wire titles (M2 / M6).
    setLang("th");
    const thaiJob = jobOf(snap([liveTask]), "t1");
    expect(thaiJob?.trace[0]?.found).toBe(t("livestep.kind.read_message"));
    expect(thaiJob?.trace[1]?.found).toBe(t("livestep.kind.call_model"));
    expect(thaiJob?.trace[0]?.found).not.toBe("Read customer message");
  });
});
