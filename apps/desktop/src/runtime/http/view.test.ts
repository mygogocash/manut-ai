// How one read of a shop shows in the app's own protocol: Buddy as the team, each task as one of Buddy's threads,
// each request waiting for an answer as an ask, each schedule as an automation.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { decodeApprovals, type ShopApproval } from "./approvals";
import type { ShopAction, ShopSchedule, ShopSnapshot, ShopTask, TeamRoutine } from "./shop";
import { approvalJson, OPTIONS, type ApprovalOver } from "./testkit";
import { actionText, attentionRows, automationRows, cronOf, pendingAsks, stateText, taskOpen, team, TEAM, threadRows } from "./view";

const T0 = Date.UTC(2026, 10, 23, 1, 0, 0);

/** A request as the API lists it, decoded as a read decodes it. */
function approval(over: ApprovalOver = {}): ShopApproval {
  return decodeApprovals({ state: "open", approvals: [approvalJson(over)] }, [])[0];
}

function action(over: Partial<ShopAction> = {}): ShopAction {
  return {
    id: "action-1",
    taskId: "task-1",
    operationType: "line.message.push",
    targetResourceId: "bot-user-1",
    recipients: ["U1"],
    payload: { text: "Your order ships tomorrow morning." },
    state: "proposed",
    proposedAt: T0 + 90_000,
    expiresAt: T0 + 86_400_000,
    approvedAt: null,
    approvedBy: "",
    dispatchedAt: null,
    raw: {},
    ...over,
  };
}

/** A run that ended with a request waiting for the owner, whoever ran it. */
const doneAttempt = {
  id: "att-1",
  executor: "nam",
  status: "done",
  outcome: "awaiting_owner",
  reason: "",
  claimedAt: T0,
  finishedAt: T0 + 1_000,
  deadline: null,
  leaseUntil: null,
  handedTo: null,
  costSatang: null,
  tokens: null,
  model: "",
  skippedAt: null,
};

function task(over: Partial<ShopTask> = {}): ShopTask {
  return {
    id: "task-1",
    title: "Reply to Khun Mali",
    objective: "Answer her question about delivery",
    state: "waitingForAuthorization",
    createdAt: T0,
    updatedAt: T0 + 120_000,
    actions: [action()],
    attempts: [],
    draft: null,
    raw: {},
    ...over,
  };
}

function schedule(over: Partial<ShopSchedule> = {}): ShopSchedule {
  return {
    id: "sched-1",
    name: "Morning brief",
    prompt: "Tell me what came in overnight",
    hour: 8,
    minute: 30,
    weekdays: [2, 3, 4, 5, 6],
    timeZone: "Asia/Bangkok",
    enabled: true,
    revision: 1,
    nextFire: T0 + 3600_000,
    createdAt: T0 - 86_400_000,
    raw: {},
    ...over,
  };
}

function snap(over: Partial<ShopSnapshot> = {}): ShopSnapshot {
  return { tasks: [task()], approvals: [approval()], schedules: [schedule()], attention: [], attentionOff: false, unreadable: [], readAt: T0 + 600_000, ...over };
}

afterEach(() => setLang("en"));

describe("the team", () => {
  it("is Manut alone, working while a task is", () => {
    setLang("en");
    expect(team(snap())).toEqual([
      { name: TEAM, display_name: "Manut", is_default: true, description: "", status: "online", running: false, model: "", provider: "", avatar_rev: null },
    ]);
    expect(team(snap({ tasks: [task({ state: "running" })] }))[0].running).toBe(true);
    expect(team(snap({ tasks: [task({ state: "verifying" })] }))[0].running).toBe(true);
    expect(team(null)[0]).toMatchObject({ status: "offline", running: false });
  });
});

describe("tasks as Manut's threads", () => {
  it("lists every task, newest activity first, marking the ones that wait for the owner", () => {
    const older = task({ id: "task-0", title: "", objective: "", state: "completed", createdAt: T0 - 7200_000, updatedAt: T0 - 3600_000, actions: [] });
    expect(threadRows(snap({ tasks: [older, task()] }))).toEqual([
      {
        thread: "task-1",
        title: "Reply to Khun Mali",
        cwd: "",
        started_at: T0 / 1000,
        last: (T0 + 120_000) / 1000,
        running: false,
        needs: true,
        message_count: 3,
        preview: "Answer her question about delivery",
        kind: "task",
      },
      { thread: "task-0", title: "Untitled task", cwd: "", started_at: (T0 - 7200_000) / 1000, last: (T0 - 3600_000) / 1000, running: false, needs: false, message_count: 2, preview: "", kind: "task" },
    ]);
  });

  it("marks a task as waiting for the owner by its requests, not by the actions its task lists as proposed", () => {
    expect(threadRows(snap({ approvals: [] }))[0].needs).toBe(false);
    expect(threadRows(snap({ tasks: [task({ actions: [] })] }))[0].needs).toBe(true);
    // a request this build cannot answer still waits for someone
    expect(threadRows(snap({ approvals: [approval({ kind: "refund_partial" })] }))[0].needs).toBe(true);
  });

  it("opens a task as Manut's notes: what it is for, what it asked, and where it stands", () => {
    const decided = action({ id: "action-0", state: "confirmed", proposedAt: T0 + 30_000, payload: { text: "Thanks!" } });
    const open = taskOpen(task({ actions: [action(), decided] }));
    expect(open).toMatchObject({ thread: "task-1", session_id: "task-1", title: "Reply to Khun Mali", cwd: "", running: false });
    expect(open.messages.map((m) => [m.role, m.text, m.ts])).toEqual([
      ["assistant", "**Reply to Khun Mali**\n\nAnswer her question about delivery", T0 / 1000],
      ["assistant", "Send on LINE: “Thanks!” (sent)", (T0 + 30_000) / 1000],
      ["assistant", "Send on LINE: “Your order ships tomorrow morning.” (waiting for you)", (T0 + 90_000) / 1000],
      ["assistant", "Now: waiting for your approval", (T0 + 120_000) / 1000],
    ]);
  });

  it("speaks the app's language", () => {
    setLang("ko");
    expect(stateText("running")).toBe("작업 중");
    expect(taskOpen(task()).messages.at(-1)?.text).toBe("지금: 승인을 기다리는 중");
  });

  it("keeps a state it does not know as the API wrote it", () => {
    expect(stateText("waitingForWeather")).toBe("waitingForWeather");
    expect(taskOpen(task({ state: "waitingForWeather", actions: [action({ state: "superseded" })] })).messages.map((m) => m.text).slice(1)).toEqual([
      "Send on LINE: “Your order ships tomorrow morning.” (superseded)",
      "Now: waitingForWeather",
    ]);
  });
});

describe("what waits for the owner", () => {
  it("is each open request, asked as the exact action at the revision shown, answered once or not at all", () => {
    expect(pendingAsks(snap())).toEqual([
      {
        event: "approval.request",
        bot: TEAM,
        request_id: "action-1@1",
        title: "Reply to Khun Mali",
        command: "Send on LINE: “Your order ships tomorrow morning.”",
        choices: ["once", "deny"],
        kind: "reply",
        member: "Manut",
        recipient: "U-customer",
        copy_text: "Your order ships tomorrow morning.",
        how: "Send on LINE",
      },
    ]);
  });

  it("says each request's approval-core kind as text, and a kind it does not know as the API wrote it", () => {
    // what a notification may offer depends on the kind (notify-rules): Approve for a message or a reply only
    for (const kind of ["message", "reply", "money", "public_post", "payment_confirmation", "command"]) {
      expect(pendingAsks(snap({ approvals: [approval({ kind })] })).map((a) => a.kind), kind).toEqual([kind]);
    }
    expect(pendingAsks(snap({ approvals: [approval({ kind: "refund_partial", detail: {} })] })).map((a) => a.kind)).toEqual(["refund_partial"]);
  });

  it("is never an action a task lists as proposed with no request to decide it: that is not the owner's to answer here", () => {
    expect(pendingAsks(snap({ approvals: [] }))).toEqual([]);
  });

  it("says how a message goes apart from its words, in the app's language and in several shops, and says none for what sends no message (item 380b)", () => {
    setLang("th");
    expect(pendingAsks(snap()).map((a) => a.how)).toEqual(["ส่งทาง LINE"]);
    setLang("en");
    const shop = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" as const };
    expect(pendingAsks(snap({ shops: [{ shop, approvals: [approval()] }], viewing: shop.id })).map((a) => a.how)).toEqual(["Send on LINE"]);
    // the task's own action says it when the request does not
    const bare = approval({ detail: { actionId: "action-1" } });
    expect(pendingAsks(snap({ approvals: [bare] })).map((a) => a.how)).toEqual(["Send on LINE"]);
    const issue = approval({ id: "req-7", kind: "command", detail: { actionId: "req-7", operationType: "linear.issue.create", targetResourceId: "project-1", payloadHash: "h" } });
    expect("how" in pendingAsks(snap({ tasks: [], approvals: [issue] }))[0]).toBe(false);
  });

  it("carries batch_id only on reply asks, never on money, public posts or commands (item 383d)", () => {
    const batchedReply = approval({ id: "r-1", createdAt: T0 + 1_000, kind: "reply", detail: { operationType: "line.message.push", recipient: "Khun Anong", text: "Yes!", batchId: "batch-nam-1" } });
    const money = approval({ id: "m-1", createdAt: T0 + 2_000, kind: "money", detail: { operationType: "shop.pay", text: "Pay", batchId: "batch-nam-1" } });
    const post = approval({ id: "p-1", createdAt: T0 + 3_000, kind: "public_post", detail: { operationType: "fb.post", text: "Post", batchId: "batch-nam-1" } });
    const cmd = approval({ id: "c-1", createdAt: T0 + 4_000, kind: "command", detail: { operationType: "linear.issue.create", batchId: "batch-nam-1" } });
    const asks = pendingAsks(snap({ tasks: [], approvals: [batchedReply, money, post, cmd] }));
    expect(asks.map((a) => [a.kind, a.batch_id])).toEqual([
      ["reply", "batch-nam-1"],
      ["money", undefined],
      ["public_post", undefined],
      ["command", undefined],
    ]);
    // Multi-shop path follows the same reply-only rule.
    const shop = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "owner" as const };
    const multi = pendingAsks(snap({ shops: [{ shop, approvals: [batchedReply, money] }], viewing: shop.id }));
    expect(multi.map((a) => [a.kind, a.batch_id])).toEqual([
      ["reply", "batch-nam-1"],
      ["money", undefined],
    ]);
  });

  it("names a worker's command by its action's words, which its request does not carry", () => {
    const issue = action({ id: "req-7", operationType: "linear.issue.create", targetResourceId: "project-1", payload: { title: "Restock jasmine gift sets" } });
    const asked = approval({ id: "req-7", kind: "command", attemptId: "attempt-2", detail: { actionId: "req-7", operationType: "linear.issue.create", targetResourceId: "project-1", payloadHash: "h" } });
    expect(pendingAsks(snap({ tasks: [task({ actions: [issue] })], approvals: [asked] }))).toEqual([
      expect.objectContaining({ request_id: "req-7@1", command: "Create a Linear issue: “Restock jasmine gift sets”", choices: ["once", "deny"] }),
    ]);
    // with no action to read the words from, it says what the request names
    expect(pendingAsks(snap({ tasks: [], approvals: [asked] }))).toEqual([expect.objectContaining({ title: "", command: "linear.issue.create on project-1" })]);
  });

  it("asks a request of a kind this build does not know, and offers no answer: update the app to answer it", () => {
    const refund = approval({ id: "req-9", kind: "refund_partial", detail: {} });
    expect(pendingAsks(snap({ approvals: [refund] }))).toEqual([
      { event: "approval.request", bot: TEAM, request_id: "req-9@1", title: "Reply to Khun Mali", command: "refund_partial", choices: [], outdated: true, kind: "refund_partial", member: "Manut" },
    ]);
    const unknownState = approval({ standing: { state: "paused_by_owner" } });
    expect(pendingAsks(snap({ approvals: [unknownState] }))).toEqual([expect.objectContaining({ request_id: "action-1@1", choices: [], outdated: true })]);
    const snooze = approval({ options: [...OPTIONS, { id: "later", label: "Later", effect: "snooze" }] });
    expect(pendingAsks(snap({ approvals: [snooze] }))).toEqual([expect.objectContaining({ choices: [], outdated: true })]);
  });

  it("does not ask what is no longer waiting", () => {
    const decided = approval({ standing: { state: "decided", reason: "decided", decision: { requestId: "action-1", optionId: "approve", seenRevision: 1, decidedBy: "owner-link", role: "owner", decidedAt: T0 } } });
    const expired = approval({ standing: { state: "expired", reason: "expired", expiredAt: T0 } });
    expect(pendingAsks(snap({ approvals: [decided, expired] }))).toEqual([]);
  });

  it("asks the oldest first, as they were asked", () => {
    const later = approval({ id: "action-2", createdAt: T0 + 200_000, detail: { operationType: "line.message.push", text: "Second" } });
    const first = approval({ id: "action-3", createdAt: T0 + 100_000, detail: { operationType: "line.message.push", text: "First" } });
    expect(pendingAsks(snap({ tasks: [], approvals: [later, first] })).map((a) => a.command)).toEqual(["Send on LINE: “First”", "Send on LINE: “Second”"]);
  });

  it("names every kind of action, and one it does not know by what the API calls it", () => {
    expect(actionText(action({ operationType: "linear.issue.create", payload: { title: "Fix the scale" } }))).toBe("Create a Linear issue: “Fix the scale”");
    expect(actionText(action({ operationType: "shopee.price.set", targetResourceId: "item-9" }))).toBe("shopee.price.set on item-9");
  });

  it("names the requesting member, the recipient, and the copyable text on Connected asks (item 363)", () => {
    const namTask = task({ attempts: [{ ...doneAttempt, executor: "nam" }] });
    const teamWithCustom = { paused: false, since: null, members: ["nam", "pim", "ton"], names: { nam: "Nong Nam" }, faceRevs: {} };

    // Uses the member's custom name when configured, else the roster name.
    const [custom] = pendingAsks(snap({ tasks: [namTask], team: teamWithCustom, approvals: [approval({ attemptId: "att-1" })] }));
    expect(custom).toMatchObject({ member: "Nong Nam", recipient: "U-customer", copy_text: "Your order ships tomorrow morning." });

    const [defaultNam] = pendingAsks(snap({ tasks: [namTask], approvals: [approval({ attemptId: "att-1" })] }));
    expect(defaultNam).toMatchObject({ member: "Nam", recipient: "U-customer", copy_text: "Your order ships tomorrow morning." });

    // Multi-shop owned asks resolve member from that shop's tasks/team, while helper asks carry detail recipient and text without fabricating a member.
    const ownedShop = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" as const };
    const helperShop = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" as const };
    const multi = pendingAsks(
      snap({
        shops: [
          {
            shop: ownedShop,
            approvals: [approval({ id: "a-1", attemptId: "att-1" })],
            work: { tasks: [namTask], schedules: [], attention: [], team: teamWithCustom, routines: [], questions: [] },
          },
          {
            shop: helperShop,
            approvals: [approval({ id: "b-1" })],
          },
        ],
        viewing: ownedShop.id,
      }),
    );
    const ownedAsk = multi.find((a) => a.request_id.endsWith("/a-1@1"))!;
    const helperAsk = multi.find((a) => a.request_id.endsWith("/b-1@1"))!;
    expect(ownedAsk).toMatchObject({ member: "Nong Nam", recipient: "U-customer", copy_text: "Your order ships tomorrow morning." });
    expect(helperAsk).toMatchObject({ recipient: "U-customer", copy_text: "Your order ships tomorrow morning." });
    expect(helperAsk.member).toBeUndefined();
  });

  // Item 381a: the side menu's rows and My team put an ask on the member who asks, and a display name cannot say which member that is.
  it("carries the id of the member asking while the team lists them, and the name alone once it does not (item 381a)", () => {
    const by = (executor: string) => task({ attempts: [{ ...doneAttempt, executor }] });
    const asks = [approval({ attemptId: "att-1" })];
    const listed = { paused: false, since: null, members: ["nam", "pim"], names: { nam: "Nong Nam" }, faceRevs: {} };

    expect(pendingAsks(snap({ tasks: [by("nam")], team: listed, approvals: asks }))[0]).toMatchObject({ bot: TEAM, member: "Nong Nam", member_id: "nam" });
    // Ton left the team while the request was open: the card still names Ton, and the ask is Manut's to hold.
    const gone = pendingAsks(snap({ tasks: [by("ton")], team: listed, approvals: asks }))[0];
    expect(gone.member).toBe("Ton");
    expect(gone).not.toHaveProperty("member_id");
    // Manut's own request, and one whose team was not read, are on Manut's row because they are in Manut's chat.
    expect(pendingAsks(snap({ tasks: [task()], team: listed, approvals: [approval()] }))[0]).not.toHaveProperty("member_id");
    expect(pendingAsks(snap({ tasks: [by("nam")], approvals: asks }))[0]).not.toHaveProperty("member_id");
  });

  it("reads the asking member of a workspace the person owns from that workspace's own team, and of one they help at not at all (item 381a)", () => {
    const own = { id: "pilot:a", name: "Northlight Studio", owner: "Fon", role: "owner" as const };
    const other = { id: "pilot:c", name: "Second Studio", owner: "Fon", role: "owner" as const };
    const helps = { id: "pilot:b", name: "Ran Pa Noi", owner: "Noi", role: "helper" as const };
    const part = (shop: typeof own | typeof other, members: string[]) => ({
      shop,
      approvals: [approval({ id: "a-1", attemptId: "att-1" })],
      work: { tasks: [task({ attempts: [{ ...doneAttempt, executor: "nam" }] })], schedules: [], attention: [], team: { paused: false, since: null, members, names: {}, faceRevs: {} }, routines: [], questions: [] },
    });
    const asks = pendingAsks(snap({ shops: [part(own, ["nam"]), part(other, ["pim"]), { shop: helps, approvals: [approval({ id: "b-1" })] }], viewing: own.id }));
    const at = (shop: string) => asks.find((a) => a.shop?.id === shop)!;
    expect(at(own.id)).toMatchObject({ member: "Nam", member_id: "nam" });
    // the same member asked at a workspace whose team no longer has them
    expect(at(other.id).member).toBe("Nam");
    expect(at(other.id)).not.toHaveProperty("member_id");
    expect(at(helps.id)).not.toHaveProperty("member_id");
  });

  it("tells the attention items in Manut's chat, oldest first, by what changed and where", () => {
    const rows = attentionRows(
      snap({
        attention: [
          { id: "b", connectionId: "c", eventType: "linear.issue.remove", issueId: "ISS-2", receivedAt: T0 + 60_000, raw: {} },
          { id: "a", connectionId: "c", eventType: "linear.issue.create", issueId: "ISS-1", receivedAt: T0, raw: {} },
          { id: "z", connectionId: "c", eventType: "shopee.order.create", issueId: "order-3", receivedAt: null, raw: {} },
        ],
      }),
    );
    expect(rows.map((m) => [m.id, m.role, m.text, m.ts])).toEqual([
      ["attention:a", "assistant", "A Linear issue was created (ISS-1).", T0 / 1000],
      ["attention:b", "assistant", "A Linear issue was removed (ISS-2).", (T0 + 60_000) / 1000],
      ["attention:z", "assistant", "shopee.order.create (order-3).", (T0 + 600_000) / 1000],
    ]);
  });
});

describe("schedules as automations", () => {
  it("writes each schedule's days and time in cron, the shape the Automations page reads", () => {
    expect(cronOf(schedule())).toBe("30 8 * * 1-5");
    expect(cronOf(schedule({ weekdays: [1, 2, 3, 4, 5, 6, 7] }))).toBe("30 8 * * *");
    expect(cronOf(schedule({ weekdays: [1] }))).toBe("30 8 * * 0");
    expect(cronOf(schedule({ weekdays: [7, 2, 4] }))).toBe("30 8 * * 1,3,6");
    expect(cronOf(schedule({ hour: null }))).toBe("");
  });

  it("lists each one under Manut, paused when it is off, its next run in seconds", () => {
    expect(automationRows(snap({ schedules: [schedule(), schedule({ id: "sched-2", enabled: false, nextFire: null, createdAt: null })] }))).toEqual([
      {
        id: "sched-1",
        name: "Morning brief",
        schedule: "30 8 * * 1-5",
        next_run_at: (T0 + 3600_000) / 1000,
        last_run_at: null,
        last_status: null,
        enabled: true,
        time_zone: "Asia/Bangkok",
        bot: TEAM,
        paused: false,
        prompt: "Tell me what came in overnight",
        script: null,
        deliver: "",
        origin: null,
        created_at: (T0 - 86_400_000) / 1000,
        last_error: null,
        repeat: { times: null, completed: 0 },
      },
      expect.objectContaining({ id: "sched-2", enabled: false, paused: true, next_run_at: null, created_at: null }),
    ]);
  });
});

describe("a team routine's last run on the Automations page (item 237t)", () => {
  const routine = (lastRun: TeamRoutine["lastRun"]): TeamRoutine => ({ id: "rt-1", name: "Morning brief", action: "brief", member: "ton", when: "Every day at 08:00", timeZone: "Asia/Bangkok", asksFirst: false, paused: false, next: null, trigger: { kind: "daily", at: "08:00" }, allowance: null, allowable: false, allowanceOffer: false, lastRun });
  const last = (lastRun: TeamRoutine["lastRun"]) => {
    const row = automationRows(snap({ schedules: [], routines: [routine(lastRun)] }))[0];
    return [row.last_run_at, row.last_status];
  };

  it("keeps a run that ended done or failed, rather than dropping it", () => {
    expect(last({ status: "done", instant: T0, reason: null, taskId: "t1" })).toEqual([T0 / 1000, "done"]);
    expect(last({ status: "failed", instant: T0, reason: "job_error", taskId: null })).toEqual([T0 / 1000, "failed"]);
  });

  it("says nothing for a run that was skipped, missed or is running, one never made, or one it cannot read: none is a failure", () => {
    for (const status of ["skipped", "missed", "running"] as const) expect(last({ status, instant: T0, reason: null, taskId: null })).toEqual([null, null]);
    expect(last(null)).toEqual([null, null]);
    expect(last("unknown")).toEqual([null, null]);
  });

  it("carries paused_with_everyone, waiting_for_you, paused_reason, last_progress and capped recent_runs (item 365)", () => {
    const runs = Array.from({ length: 12 }, (_, i) => ({
      status: "done" as const,
      instant: T0 - i * 60_000,
      reason: null,
      taskId: `t-${i + 1}`,
      ...(i === 0 ? { progress: { sent: 2, total: 3 } } : {}),
    }));
    const active: TeamRoutine = { ...routine(runs[0]), recentRuns: runs, next: T0 + 3600_000 };
    const removed: TeamRoutine = { ...routine(null), id: "rt-2", paused: true, pausedReason: "member_removed" };
    const rows = automationRows(snap({
      schedules: [],
      team: { paused: true, since: T0, members: ["nam", "pim", "ton"], names: {}, faceRevs: {} },
      approvals: [{
        taskId: "t-1",
        record: {
          status: "pending",
          request: {
            id: "req-1",
            kind: "reply",
            revision: 1,
            createdAt: T0,
            expiresAt: T0 + 600_000,
            detail: {},
            options: [{ id: "yes", label: "Send", effect: "approve" }, { id: "no", label: "No", effect: "decline" }],
          },
        },
        standing: { state: "open", reason: "waiting" },
        passedOn: null,
        raw: null,
      }],
      routines: [active, removed],
    }));
    expect(rows[0]).toMatchObject({
      paused_with_everyone: true,
      waiting_for_you: true,
      next_run_at: null,
      last_progress: { sent: 2, total: 3 },
    });
    expect(rows[0].recent_runs).toHaveLength(10);
    expect(rows[1]).toMatchObject({ paused: true, paused_reason: "member_removed" });
    expect(rows[1].paused_with_everyone).toBeUndefined();
  });
});
