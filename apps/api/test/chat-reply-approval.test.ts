import { runInDurableObject } from "cloudflare:test";
import type { ApprovalRecord } from "@manut/approval-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchApproved, type JobFlags } from "../src/job-flow";
import { JOBS_NEXT_PATH, jobsNextRoute } from "../src/jobs-next";
import { JOBS_REDO_PATH, jobsRedoRoute } from "../src/jobs-redo";
import type { ModelProvider } from "../src/model-provider";
import { isPriorReplyOpen, prepareReplyAsk } from "../src/pilot";
import type { ActionProposalJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import {
  askingShop,
  begin,
  ended,
  finish,
  named,
  PLOY,
  post,
  press,
  runsWith,
  scripted,
  write,
  type Asking,
} from "./chat-jobs-fixtures";
import { admin, asSession, auditEntries, bindings, decide, joinHelper, setFlags, taskStub } from "./people-fixtures";

// Item 383g: a reply drafted by a job started from chat shows up as an approval card in Needs you,
// settled once through packages/approval-core. Tests prove it is impossible to send twice, to
// approve for another shop, or to approve a text other than the one shown.

const DAY_MS = 24 * 60 * 60 * 1000;
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });

type CapturedPush = {
  to: string;
  text: string;
  retryKey: string | null;
};

let pushes: CapturedPush[] = [];

beforeEach(async () => {
  await begin();
  pushes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://api.line.me/v2/bot/message/push") {
      const headers = new Headers(init?.headers);
      const raw = typeof init?.body === "string" ? init.body : "";
      const body = JSON.parse(raw) as { to?: string; messages?: { text?: string }[] };
      pushes.push({
        to: body.to ?? "",
        text: body.messages?.[0]?.text ?? "",
        retryKey: headers.get("x-line-retry-key"),
      });
      return Response.json(
        { sentMessages: [{ id: `line-msg-${pushes.length}` }] },
        { headers: { "x-line-request-id": `req-${pushes.length}` } },
      );
    }
    if (url.startsWith("https://api.line.me/v2/bot/profile/")) return Response.json({ displayName: "Ploy" });
    return Response.json({ error: "unexpected_outbound_call" }, { status: 599 });
  });
});

afterEach(finish);

/// Moves the shop's LINE connection four days into the past so its 3-day practice window is over.
async function pastLinePractice(tenant: string): Promise<void> {
  const vault = bindings.CRED.get(bindings.CRED.idFromName(`t:${tenant}`));
  await runInDurableObject(vault, async (_instance, state) => {
    for (const [key, record] of await state.storage.list<Record<string, unknown>>({ prefix: "conn:" })) {
      if (record.provider !== "line") continue;
      await state.storage.put(key, { ...record, createdAt: new Date(Date.now() - 4 * DAY_MS).toISOString() });
    }
  });
}

type ListedApproval = {
  taskId: string;
  payloadHash?: string;
  record: {
    status: string;
    request: {
      id: string;
      kind: string;
      revision: number;
      attemptId?: string;
      detail: {
        actionId: string;
        operationType: string;
        targetResourceId: string;
        recipient: string;
        text: string;
        payloadHash: string;
      };
    };
  };
  standing: { state: string; reason: string };
};

async function listApprovals(headers: { authorization: string }, state: "open" | "recent" = "open") {
  const res = await asSession<{ approvals: ListedApproval[] }>(headers, "GET", `/v1/approvals?state=${state}`);
  expect(res.status).toBe(200);
  return res.body.approvals;
}

async function startChatReply(
  one: Asking,
  words: string,
  draftedReply: string,
  options: { pastPractice?: boolean } = {},
) {
  if (options.pastPractice !== false) await pastLinePractice(one.shop.tenant);
  const sent = press(one, words);
  const taskId = await runsWith(sent, scripted(draftedReply));
  const answer = await post(one.headers, sent, scripted({ job: "reply", to: "Ploy" }));
  expect(answer.status).toBe(200);
  const job = await ended(one.shop.tenant, taskId);
  return { sent, taskId, answer, job };
}

async function callJobRoute(one: Asking, path: string, body: object, provider: ModelProvider) {
  const request = new Request(`https://api.manut.test${path}`, {
    method: "POST",
    headers: { ...one.headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const route = path === JOBS_REDO_PATH ? jobsRedoRoute : jobsNextRoute;
  const response = await route(request, new URL(request.url), bindings, { flags: on, provider });
  if (!response) throw new Error(`route did not handle ${path}`);
  return { status: response.status, body: await response.json<Record<string, unknown>>() };
}

describe("chat-started reply approval card in Needs you (item 383g)", () => {
  it("surfaces the drafted reply as an approval card in Needs you and settles once through approval-core", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    const [messageId] = await write(one.shop, [[PLOY, "Are you open on Sunday?"]]);
    const drafted = "Yes, we are open on Sunday from 09:00 to 18:00.";

    const { taskId, job } = await startChatReply(one, "Answer Ploy that we open Sunday 9-6", drafted);

    // The worker saved the draft and stopped awaiting the owner's decision; nothing was sent yet.
    expect(pushes).toEqual([]);
    expect(job.attempts).toMatchObject([{ executorId: "nam", outcome: "awaiting_owner" }]);
    expect(job.drafts).toMatchObject([{ member: "nam", job: "reply", text: drafted, about: { messageId } }]);

    // The reply shows up in Needs you (`GET /v1/approvals?state=open`) naming the exact text and customer.
    const open = await listApprovals(one.headers, "open");
    expect(open).toHaveLength(1);
    const card = open[0]!;
    expect(card.taskId).toBe(taskId);
    expect(card.payloadHash).toBe(card.record.request.detail.payloadHash);
    expect(card.standing).toEqual({ state: "open", reason: "waiting" });
    expect(card.record.status).toBe("pending");
    expect(card.record.request).toMatchObject({
      kind: "reply",
      revision: 1,
      attemptId: job.attempts[0]!.id,
      detail: {
        actionId: card.record.request.id,
        operationType: "line.message.push",
        recipient: PLOY,
        text: drafted,
        payloadHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    // The owner's private chat instruction is never placed into the approval card's reply text.
    expect(JSON.stringify(card)).not.toContain("Answer Ploy that we open Sunday 9-6");

    // Approving through the service settles once and pushes the exact shown text once to LINE.
    const requestId = card.record.request.id;
    const approved = await decide(one.headers, requestId, {
      optionId: "approve",
      seenRevision: card.record.request.revision,
      seenPayloadHash: card.record.request.detail.payloadHash,
    });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({
      result: {
        ok: true,
        decision: { requestId, optionId: "approve", seenRevision: 1, decidedBy: one.accountId, role: "owner" },
      },
      action: "confirmed",
    });
    expect(pushes).toEqual([{ to: PLOY, text: drafted, retryKey: requestId }]);

    // Card leaves Needs you and appears in recent approvals.
    expect(await listApprovals(one.headers, "open")).toEqual([]);
    const recent = await listApprovals(one.headers, "recent");
    expect(recent.map((item) => item.record.request.id)).toEqual([requestId]);
    expect(recent[0]?.record.status).toBe("decided");

    // Audit log recorded the request, decision, and dispatch settlement.
    const entries = await auditEntries(one.shop.tenant);
    expect(entries.some((e) => e.action === "approval.requested" && e.subject.requestId === requestId && e.outcome === "ok")).toBe(true);
    expect(entries.some((e) => e.action === "approval.decided" && e.subject.requestId === requestId && e.outcome === "approved")).toBe(true);
    expect(entries.some((e) => e.action === "dispatch.settled" && e.subject.actionId === requestId && e.outcome === "confirmed")).toBe(true);
  });

  it("stays draft-only during the LINE connection's 3-day practice mode and opens no card", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "How much is shipping?"]]);
    const { job } = await startChatReply(one, "Answer Ploy shipping is 50 baht", "Shipping is 50 baht.", {
      pastPractice: false,
    });
    expect(job.attempts).toMatchObject([{ executorId: "nam", outcome: "done" }]);
    expect(job.drafts).toMatchObject([{ send: { answer: "draft_only", kind: "reply" } }]);
    expect(await listApprovals(one.headers, "open")).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it("makes it impossible to send twice across retries, concurrent decisions, redeliveries, and duplicate proposals", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    const [messageId] = await write(one.shop, [[PLOY, "Is the red mug in stock?"]]);
    const drafted = "Yes, the red mug is in stock today.";
    const { sent, taskId } = await startChatReply(one, "Answer Ploy about the red mug", drafted);
    const [card] = await listApprovals(one.headers, "open");
    expect(card).toBeDefined();
    const requestId = card!.record.request.id;

    // 1. Redelivering the same chat press finds the existing job and opens no second approval.
    const redelivered = await post(one.headers, sent, scripted({ job: "reply", to: "Ploy" }));
    expect(redelivered.status).toBe(200);
    expect(redelivered.body).toMatchObject({ taskId, already: true });
    expect(await listApprovals(one.headers, "open")).toHaveLength(1);

    // 2. A second chat press targeting the same customer message while the approval is open fails `reply_pending` without opening a second card.
    const secondPress = press(one, "Answer Ploy again about the red mug");
    const secondTask = await runsWith(secondPress, scripted("Duplicate draft that must never ask."));
    expect((await post(one.headers, secondPress, scripted({ job: "reply", to: "Ploy" }))).status).toBe(200);
    const secondJob = await ended(one.shop.tenant, secondTask);
    expect(secondJob.attempts).toMatchObject([{ outcome: "failed", reason: "reply_pending" }]);
    expect(await listApprovals(one.headers, "open")).toHaveLength(1);

    // 3. An operator trying to propose a reply for the same message is refused 409 reply_pending.
    const opDup = await admin<{ error?: string }>("POST", "/v1/admin/pilot/replies", {
      tenant: one.shop.tenant,
      messageId,
      text: "Operator duplicate",
    });
    expect(opDup).toEqual({ status: 409, body: { error: "reply_pending" } });

    // 4. Legacy POST /actions/:id/decision is refused `decide_by_request` on a worker-asked reply.
    const legacyBypass = await taskStub(taskId).fetch(
      new Request(`https://task/actions/${encodeURIComponent(requestId)}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant": one.shop.tenant },
        body: JSON.stringify({ approve: true, by: one.accountId }),
      }),
    );
    expect(legacyBypass.status).toBe(409);
    expect(await legacyBypass.json()).toEqual({ error: "decide_by_request" });
    expect(pushes).toEqual([]);

    // 5. Concurrent approvals (owner + helper racing) settle strictly once and push to LINE once.
    const helper = await joinHelper(one.shop, "Mint");
    const [r1, r2] = await Promise.all([
      decide(one.headers, requestId, { optionId: "approve", seenRevision: 1 }),
      decide(helper.headers, requestId, { optionId: "approve", seenRevision: 1 }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error).toBe("already_decided");
    expect(pushes).toHaveLength(1);

    // 6. Sequential repeat decision and direct re-dispatch never send a second LINE message.
    const third = await decide(one.headers, requestId, { optionId: "approve", seenRevision: 1 });
    expect(third.status).toBe(409);
    expect(third.body.error).toBe("already_decided");
    expect(await dispatchApproved(bindings, one.shop.tenant, taskId, requestId, { flags: on })).toBe("confirmed");
    expect(pushes).toHaveLength(1);
  });

  it("makes it impossible to approve for another shop, even with a poisoned index", async () => {
    const shopA = await askingShop(true, "Shop Alpha");
    const shopB = await askingShop(true, "Shop Beta");
    await named(shopA.shop, PLOY, "Ploy");
    await write(shopA.shop, [[PLOY, "Can I pick up at 5?"]]);
    const { taskId } = await startChatReply(shopA, "Answer Ploy yes at 5", "Yes, 5pm pickup is ready.");
    const [cardA] = await listApprovals(shopA.headers, "open");
    expect(cardA).toBeDefined();
    const requestId = cardA!.record.request.id;

    // Shop B's owner and helper never see Shop A's approval card.
    const helperB = await joinHelper(shopB.shop, "May");
    expect(await listApprovals(shopB.headers, "open")).toEqual([]);
    expect(await listApprovals(helperB.headers, "open")).toEqual([]);

    // Shop B's owner and helper cannot approve Shop A's request.
    expect(await decide(shopB.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 404,
      body: { error: "not_found" },
    });
    expect(await decide(helperB.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 404,
      body: { error: "not_found" },
    });

    // Even if Shop A's taskId were poisoned into Shop B's task index, Shop B still gets 404.
    expect(
      (
        await tenantCall(bindings, shopB.shop.tenant, "/index", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenant: shopB.shop.tenant, taskId }),
        })
      ).status,
    ).toBe(200);
    expect(await listApprovals(shopB.headers, "open")).toEqual([]);
    expect(await decide(shopB.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 404,
      body: { error: "not_found" },
    });

    // Shop A's request stayed open and untouched, and zero LINE pushes went out.
    expect(pushes).toEqual([]);
    expect((await listApprovals(shopA.headers, "open")).map((c) => c.record.request.id)).toEqual([requestId]);
  });

  it("makes it impossible to approve a text other than the one shown", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "What is the price of the green tea?"]]);
    const shownText = "Green tea is 120 baht per box.";
    const { taskId } = await startChatReply(one, "Answer Ploy green tea is 120 baht", shownText);
    const [card] = await listApprovals(one.headers, "open");
    expect(card).toBeDefined();
    const requestId = card!.record.request.id;
    const realHash = card!.record.request.detail.payloadHash;

    // 1. Supplying override `text` or `payload` in the decision body is refused 400 invalid_request.
    for (const tampered of [
      { optionId: "approve", seenRevision: 1, text: "Free for you!" },
      { optionId: "approve", seenRevision: 1, payload: { text: "Free for you!" } },
      { optionId: "approve", seenRevision: 1, seenPayloadHash: "not-a-sha256" },
    ]) {
      expect(await decide(one.headers, requestId, tampered)).toMatchObject({
        status: 400,
        body: { error: "invalid_request" },
      });
    }

    // 2. Supplying a wrong `seenPayloadHash` (hash of a different text) is refused 409 payload_changed.
    const wrongHash = "0".repeat(64);
    expect(wrongHash).not.toBe(realHash);
    expect(
      await decide(one.headers, requestId, { optionId: "approve", seenRevision: 1, seenPayloadHash: wrongHash }),
    ).toMatchObject({
      status: 409,
      body: { error: "payload_changed" },
    });

    // 3. Supplying a mismatched `seenRevision` is refused 409 changed by approval-core.
    expect(await decide(one.headers, requestId, { optionId: "approve", seenRevision: 2 })).toMatchObject({
      status: 409,
      body: { error: "changed" },
    });
    expect(pushes).toEqual([]);

    // 4. If stored `action.payload.text` is mutated after the request was shown, decision refuses 409 payload_changed
    //    WITHOUT settling the approval or calling LINE.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const stored = (await state.storage.get<ActionProposalJSON>(`action:${requestId}`))!;
      await state.storage.put(`action:${requestId}`, {
        ...stored,
        payload: { text: "TAMPERED TEXT: 99% off!" },
      });
    });
    expect(await decide(one.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 409,
      body: { error: "payload_changed" },
    });
    expect(pushes).toEqual([]);

    // 5. Even if `action.payloadHash` were also forged to match the tampered payload, `request.detail.text` /
    //    `request.detail.payloadHash` still disagree with the action and decision STILL refuses 409 payload_changed!
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const stored = (await state.storage.get<ActionProposalJSON>(`action:${requestId}`))!;
      const rec = (await state.storage.get<ApprovalRecord>(`request:${requestId}`))!;
      // Confirm the request was NEVER settled by the failed tampered decision above.
      expect(rec.status).toBe("pending");
      expect(stored.state).toBe("proposed");
      await state.storage.put(`action:${requestId}`, {
        ...stored,
        payload: { text: shownText },
        payloadHash: realHash,
      });
      await state.storage.put(`request:${requestId}`, {
        ...rec,
        request: {
          ...rec.request,
          detail: {
            ...(rec.request.detail as Record<string, unknown>),
            text: "DIFFERENT SHOWN TEXT",
          },
        },
      });
    });
    expect(await decide(one.headers, requestId, { optionId: "approve", seenRevision: 1 })).toMatchObject({
      status: 409,
      body: { error: "payload_changed" },
    });
    expect(pushes).toEqual([]);

    // Restore original consistent detail and verify approval sends the exact shown text once.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const rec = (await state.storage.get<ApprovalRecord>(`request:${requestId}`))!;
      await state.storage.put(`request:${requestId}`, {
        ...rec,
        request: {
          ...rec.request,
          detail: {
            ...(rec.request.detail as Record<string, unknown>),
            text: shownText,
          },
        },
      });
    });
    const ok = await decide(one.headers, requestId, {
      optionId: "approve",
      seenRevision: 1,
      seenPayloadHash: realHash,
    });
    expect(ok.status).toBe(200);
    expect(pushes).toEqual([{ to: PLOY, text: shownText, retryKey: requestId }]);
  });

  it("enforces fail-closed gates: external writes switch, member removal, decline + restart, and redo block while waiting", async () => {
    const one = await askingShop();
    await pastLinePractice(one.shop.tenant);
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Do you deliver to Chiang Mai?"]]);

    // 1. With officeExternalWrites off, the chat-started reply fails closed and opens no card.
    expect(
      (await setFlags({ buddyChat: true, chatJobs: true, officeInbound: true, officeCloud: true, officeExternalWrites: false }))
        .status,
    ).toBe(200);
    const offRun = await startChatReply(one, "Answer Ploy yes we deliver", "Yes, nationwide delivery.", {
      pastPractice: false,
    });
    expect(offRun.job.attempts).toMatchObject([{ outcome: "failed", reason: "feature_disabled" }]);
    expect(await listApprovals(one.headers, "open")).toEqual([]);
    expect(pushes).toEqual([]);

    // Turn officeExternalWrites back on.
    expect(
      (await setFlags({ buddyChat: true, chatJobs: true, officeInbound: true, officeCloud: true, officeExternalWrites: true }))
        .status,
    ).toBe(200);

    // 2. Open an ask; redo is refused while waiting; declining sends nothing and unlocks Restart.
    const first = await startChatReply(one, "Answer Ploy yes we deliver", "Yes, nationwide delivery.", {
      pastPractice: false,
    });
    const [card1] = await listApprovals(one.headers, "open");
    expect(card1).toBeDefined();

    // Redo is blocked while waiting in Needs you.
    expect(
      await callJobRoute(one, JOBS_REDO_PATH, { taskId: first.taskId, note: "Make it warmer" }, scripted("Warmer.")),
    ).toEqual({ status: 409, body: { error: "running" } });

    // Owner declines in Needs you: zero LINE pushes.
    const declined = await decide(one.headers, card1!.record.request.id, { optionId: "decline", seenRevision: 1 });
    expect(declined).toMatchObject({ status: 200, body: { result: { ok: true }, action: "rejected" } });
    expect(pushes).toEqual([]);

    // Owner restarts via POST /v1/jobs/next -> opens a fresh approval card on a new task.
    const restarted = await callJobRoute(
      one,
      JOBS_NEXT_PATH,
      { taskId: first.taskId, act: "restart", pressId: `press-${crypto.randomUUID().slice(0, 12)}`, attemptId: first.job.attempts[0]!.id },
      scripted("Yes, we ship to Chiang Mai in 2 days."),
    );
    expect(restarted.status).toBe(200);
    expect(restarted.body).toMatchObject({ outcome: "asked", kind: "reply" });
    const [card2] = await listApprovals(one.headers, "open");
    expect(card2?.record.request.detail.text).toBe("Yes, we ship to Chiang Mai in 2 days.");

    // 3. Removing Nam while card2 is open withdraws card2 so it can never be approved or sent.
    const askRemove = await asSession<{ request: { id: string; revision: number } }>(
      one.headers,
      "POST",
      "/v1/team/removal",
      { member: "nam" },
    );
    expect(askRemove.status).toBe(200);
    expect(
      (
        await asSession(one.headers, "POST", "/v1/team/removal/decision", {
          approval: askRemove.body.request.id,
          seenRevision: askRemove.body.request.revision,
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await asSession(one.headers, "POST", "/v1/team/remove", {
          member: "nam",
          approval: askRemove.body.request.id,
        })
      ).status,
    ).toBe(200);

    const afterRemove = await decide(one.headers, card2!.record.request.id, { optionId: "approve", seenRevision: 1 });
    expect(afterRemove.status).toBe(409);
    expect(afterRemove.body.error).toBe("superseded");
    expect(pushes).toEqual([]);
  });

  it("supersedes the losing card when two chat reply jobs race for the same message", async () => {
    const one = await askingShop();
    await pastLinePractice(one.shop.tenant);
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Do you have size M?"]]);

    const pressA = press(one, "Answer Ploy size M is ready");
    const pressB = press(one, "Answer Ploy size M is in stock");
    const [taskA, taskB] = await Promise.all([
      runsWith(pressA, scripted("Yes, size M is ready.")),
      runsWith(pressB, scripted("Yes, size M is in stock.")),
    ]);
    const [resA, resB] = await Promise.all([
      post(one.headers, pressA, scripted({ job: "reply", to: "Ploy" })),
      post(one.headers, pressB, scripted({ job: "reply", to: "Ploy" })),
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const [jobA, jobB] = await Promise.all([ended(one.shop.tenant, taskA), ended(one.shop.tenant, taskB)]);
    const outcomes = [jobA.attempts[0]?.outcome, jobB.attempts[0]?.outcome].sort();
    expect(outcomes).toEqual(["awaiting_owner", "failed"]);
    const failedJob = jobA.attempts[0]?.outcome === "failed" ? jobA : jobB;
    expect(failedJob.attempts[0]?.reason).toBe("reply_pending");

    // Strictly one open approval card exists in Needs you, and approving it sends strictly once.
    const open = await listApprovals(one.headers, "open");
    expect(open).toHaveLength(1);
    const winner = open[0]!;
    const approved = await decide(one.headers, winner.record.request.id, {
      optionId: "approve",
      seenRevision: 1,
      seenPayloadHash: winner.record.request.detail.payloadHash,
    });
    expect(approved.status).toBe(200);
    expect(pushes).toHaveLength(1);
  });

  it("keeps an open chat reply approval decidable when paused and lets a shop helper settle it once", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Can I pay by PromptPay?"]]);
    const drafted = "Yes, PromptPay is accepted.";
    await startChatReply(one, "Answer Ploy PromptPay is fine", drafted);
    const [card] = await listApprovals(one.headers, "open");
    expect(card).toBeDefined();
    const requestId = card!.record.request.id;

    // Pausing the team must never supersede or cancel an open reply approval card.
    expect((await asSession(one.headers, "POST", "/v1/team/pause", {})).status).toBe(200);
    expect((await listApprovals(one.headers, "open")).map((c) => c.record.request.id)).toEqual([requestId]);

    // A helper of the same shop may decide a `reply` approval once; the owner cannot decide a second time.
    const helper = await joinHelper(one.shop, "Fah");
    const helperYes = await decide(helper.headers, requestId, {
      optionId: "approve",
      seenRevision: 1,
      seenPayloadHash: card!.record.request.detail.payloadHash,
    });
    expect(helperYes.status).toBe(200);
    expect(helperYes.body).toMatchObject({
      result: { ok: true, decision: { requestId, optionId: "approve", role: "helper", decidedBy: helper.id } },
      action: "confirmed",
    });
    expect(pushes).toEqual([{ to: PLOY, text: drafted, retryKey: requestId }]);

    const ownerAfter = await decide(one.headers, requestId, { optionId: "approve", seenRevision: 1 });
    expect(ownerAfter.status).toBe(409);
    expect(ownerAfter.body.error).toBe("already_decided");
    expect(pushes).toHaveLength(1);
  });

  it("blocks duplicate replies after an unconfirmed unknown send, fails closed on missing bound task, and refuses custom-member askReply", async () => {
    const one = await askingShop();
    await pastLinePractice(one.shop.tenant);
    await named(one.shop, PLOY, "Ploy");
    const [messageId] = await write(one.shop, [[PLOY, "Did my parcel ship?"]]);

    // 1. Open and settle a chat reply whose LINE send ends `"unknown"` (timeout / unconfirmed).
    const { taskId } = await startChatReply(one, "Answer Ploy parcel shipped", "Your parcel shipped today.", {
      pastPractice: false,
    });
    const [card] = await listApprovals(one.headers, "open");
    expect(card).toBeDefined();
    const requestId = card!.record.request.id;
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      const stored = (await state.storage.get<ActionProposalJSON>(`action:${requestId}`))!;
      await state.storage.put(`action:${requestId}`, { ...stored, state: "unknown" });
    });

    // Neither a second chat reply nor an operator proposal may open another reply while `"unknown"`.
    const dupPress = press(one, "Answer Ploy again about parcel");
    const dupTask = await runsWith(dupPress, scripted("Duplicate after unknown"));
    expect((await post(one.headers, dupPress, scripted({ job: "reply", to: "Ploy" }))).status).toBe(200);
    const dupJob = await ended(one.shop.tenant, dupTask);
    expect(dupJob.attempts).toMatchObject([{ outcome: "failed", reason: "reply_pending" }]);

    const opDup = await admin<{ error?: string }>("POST", "/v1/admin/pilot/replies", {
      tenant: one.shop.tenant,
      messageId,
      text: "Operator duplicate after unknown",
    });
    expect(opDup).toEqual({ status: 409, body: { error: "reply_pending" } });

    // 2. If an explicit reply binding exists in TenantObject but its task/action is missing (404), fail closed.
    await runInDurableObject(taskStub(taskId), async (_instance, state) => {
      await state.storage.delete(`action:${requestId}`);
      await state.storage.delete(`request:${requestId}`);
    });
    expect(await isPriorReplyOpen(bindings, one.shop.tenant, one.shop.taskId, requestId)).toEqual({
      ok: false,
      error: "reply_unavailable",
    });

    // 3. A custom member (`ch-...`) fails closed on `prepareReplyAsk` rather than opening an un-withdrawable card.
    const customAsk = await prepareReplyAsk(
      bindings,
      { tenant: one.shop.tenant, member: "ch-custom-reply-1" },
      { messageId, text: "Custom reply" },
      Date.now(),
    );
    expect(customAsk).toEqual({ ok: false, error: "member_not_allowed" });
  });
});
