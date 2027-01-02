import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatRoute } from "../src/chat";
import {
  CHAT_JOBS_PATH,
  MAX_SEVERAL_JOBS,
  readJobAnswer,
  type RemainingJob,
} from "../src/chat-jobs";
import { routineWrite } from "../src/routine-setup";
import { routineStateKey } from "../src/routine-store";
import {
  ANN,
  ask,
  askingShop,
  begin,
  finish,
  inItsChat,
  jobRead,
  named,
  PLOY,
  post,
  press,
  scripted,
  tasksOf,
  untouched,
  write,
} from "./chat-jobs-fixtures";
import { asSession, bindings, joinHelper } from "./people-fixtures";

// Item 383k: when one message asks for several jobs, Manut starts the one it can
// and says plainly what happened to the rest, with a way to go on with it.
// Nothing is dropped in silence, and nothing extra is started without a yes.

type SeveralBody = {
  job?: { kind: string; member: string; customer?: { name: string | null; messageId: string } };
  taskId?: string;
  unclear?: string;
  remaining?: RemainingJob[];
  withBefore?: boolean;
  already?: boolean;
  error?: string;
  costSatang?: number;
};

beforeEach(begin);
afterEach(finish);

describe("several jobs in one message (item 383k)", () => {
  it("parses 2 to MAX_SEVERAL_JOBS structured job lists in readJobAnswer and rejects invalid or duplicate lists", () => {
    expect(MAX_SEVERAL_JOBS).toBe(4);
    expect(readJobAnswer(JSON.stringify({ jobs: [{ job: "reply", to: "Ploy" }, { job: "post" }] }))).toEqual({
      jobs: [{ job: "reply", to: "Ploy" }, { job: "post" }],
    });
    expect(
      readJobAnswer(
        JSON.stringify({
          jobs: [{ job: "reply", to: "Ploy" }, { job: "reply", to: "Ann" }, { job: "daily_summary" }],
          with_before: true,
        }),
        true,
      ),
    ).toEqual({
      jobs: [{ job: "reply", to: "Ploy" }, { job: "reply", to: "Ann" }, { job: "daily_summary" }],
      withBefore: true,
    });
    // Existing fallback stays accepted.
    expect(readJobAnswer(JSON.stringify({ unclear: "several" }))).toEqual({ unclear: "several" });

    // Refuses <2, >4, unknown kind, extra fields (e.g. model-invented words), duplicate identical jobs, or unrequested with_before.
    const refused = [
      { jobs: [] },
      { jobs: [{ job: "post" }] },
      { jobs: [{ job: "post" }, { job: "page" }, { job: "price_sheet" }, { job: "daily_summary" }, { job: "reply" }] },
      { jobs: [{ job: "post" }, { job: "refund" }] },
      { jobs: [{ job: "post", words: "injected" }, { job: "daily_summary" }] },
      { jobs: [{ job: "post" }, { job: "post" }] },
      { jobs: [{ job: "reply", to: "Ploy" }, { job: "reply", to: "ploy" }] },
      { jobs: [{ job: "post" }, { job: "daily_summary" }], with_before: true },
    ];
    for (const bad of refused) {
      expect(readJobAnswer(JSON.stringify(bad)), JSON.stringify(bad)).toBeNull();
    }
  });

  it("starts only the first runnable job and returns the rest as waiting without starting anything extra", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    const [ployMsg] = await write(one.shop, [[PLOY, "Are you open on Sunday?"]]);

    const provider = scripted({ jobs: [{ job: "reply", to: "Ploy" }, { job: "post" }, { job: "daily_summary" }] });
    const answer = await ask(one, "Answer Ploy, write a post about the rainy day sale, and sum up yesterday's sales", provider);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");

    const body = answer.body as SeveralBody;
    expect(body).toMatchObject({
      job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: ployMsg } },
      taskId: expect.any(String),
      ...inItsChat,
      costSatang: expect.any(Number),
      remaining: [
        { kind: "post", member: "pim", status: "waiting" },
        { kind: "daily_summary", member: "ton", status: "waiting" },
      ],
    });
    // Strictly one task created; nothing extra started without a yes.
    expect(await tasksOf(one.shop.tenant)).toHaveLength(1);
  });

  it("starts the later runnable job when earlier parts are blocked and reports exact reasons for every skipped part", async () => {
    const one = await askingShop();
    // Pause Pim (`post`), leave Ton (`daily_summary`) running, and have no customer named Somchai.
    const pausedPim = await routineWrite(bindings, one.shop.tenant, "/routines/team/member", {
      member: "pim",
      paused: true,
      nowMs: Date.now(),
      actor: { kind: "owner", id: one.accountId },
    });
    expect(pausedPim?.status).toBe(200);

    const provider = scripted({
      jobs: [{ job: "reply", to: "Somchai" }, { job: "post" }, { job: "daily_summary" }],
    });
    const answer = await ask(one, "Answer Somchai, write a post about rain, and sum up yesterday's sales", provider);
    expect(answer.status).toBe(200);
    const body = answer.body as SeveralBody;
    expect(body).toMatchObject({
      job: { kind: "daily_summary", member: "ton" },
      taskId: expect.any(String),
      ...inItsChat,
      remaining: [
        { kind: "reply", member: "nam", to: "Somchai", status: "customer_not_found" },
        { kind: "post", member: "pim", status: "member_paused" },
      ],
    });
    expect(await tasksOf(one.shop.tenant)).toHaveLength(1);
  });

  it("starts nothing and reports per-part reasons when zero parts can run, while failing closed on team pause or corrupted powers", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Are you open?"]]);
    // Turn off Nam's reply power (`never`) and pause Pim (`member_paused`) -> neither part can run.
    expect(
      (await asSession(one.headers, "POST", "/v1/team/powers", { member: "nam", power: "reply_customers", answer: "never" })).status,
    ).toBe(200);
    expect(
      (
        await routineWrite(bindings, one.shop.tenant, "/routines/team/member", {
          member: "pim",
          paused: true,
          nowMs: Date.now(),
          actor: { kind: "owner", id: one.accountId },
        })
      )?.status,
    ).toBe(200);

    const blocked = await ask(
      one,
      "Answer Ploy and write a post about rain",
      scripted({ jobs: [{ job: "reply", to: "Ploy" }, { job: "post" }] }),
    );
    expect(blocked.status).toBe(200);
    expect(blocked.body as SeveralBody).toMatchObject({
      unclear: "several",
      costSatang: expect.any(Number),
      remaining: [
        { kind: "reply", member: "nam", to: "Ploy", status: "never" },
        { kind: "post", member: "pim", status: "member_paused" },
      ],
    });
    expect(await tasksOf(one.shop.tenant)).toEqual([]);

    // Team paused fails closed 409 team_paused without starting any part.
    const pausedShop = await askingShop();
    expect(
      (
        await routineWrite(bindings, pausedShop.shop.tenant, "/routines/team", {
          paused: true,
          nowMs: Date.now(),
          actor: { kind: "owner", id: pausedShop.accountId },
        })
      )?.status,
    ).toBe(200);
    const teamPaused = await ask(
      pausedShop,
      "Write a post about rain and sum up yesterday's sales",
      scripted({ jobs: [{ job: "post" }, { job: "daily_summary" }] }),
    );
    expect(teamPaused.status).toBe(409);
    expect(teamPaused.body).toMatchObject({ error: "team_paused" });
    expect(await tasksOf(pausedShop.shop.tenant)).toEqual([]);

    // Hallucinated customer name in any part rejects the whole classifier answer as unclear: "answer".
    const hallucinated = await ask(
      one,
      "Write a post about rain and sum up yesterday's sales",
      scripted({ jobs: [{ job: "reply", to: "GhostCustomer" }, { job: "post" }] }),
    );
    expect(hallucinated.status).toBe(200);
    expect(hallucinated.body).toMatchObject({ unclear: "answer" });
    expect(await tasksOf(one.shop.tenant)).toEqual([]);

    // Corrupted team.powers fails closed 503 without starting any part.
    await runInDurableObject(bindings.TENANT.get(bindings.TENANT.idFromName(`t:${one.shop.tenant}`)), (_instance, state) =>
      state.storage.put(routineStateKey(one.shop.tenant), {
        team: { paused: false, since: null, members: null, powers: "corrupted" },
        routines: [],
        questions: [],
      }),
    );
    const corrupt = await ask(
      one,
      "Write a post about rain and sum up yesterday's sales",
      scripted({ jobs: [{ job: "post" }, { job: "daily_summary" }] }),
    );
    expect(corrupt.status).toBe(503);
    expect(corrupt.body).toMatchObject({ error: "powers_unavailable" });
    expect(await tasksOf(one.shop.tenant)).toEqual([]);
  });

  it("starts a remaining part via explicit onlyJob with zero extra classifier spend, full security gates, idempotency, and withBefore context", async () => {
    const shopA = await askingShop(true, "Shop A");
    const shopB = await askingShop(true, "Shop B");
    await named(shopA.shop, ANN, "Ann");
    await write(shopA.shop, [[ANN, "Do you deliver today?"]]);

    const provider = scripted({ job: "post" });
    const req = {
      ...press(shopA, "Answer Ann and write a post about the rainy day sale"),
      onlyJob: { kind: "post" },
    };
    const started = await post(shopA.headers, req, provider);
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({
      job: { kind: "post", member: "pim" },
      taskId: expect.any(String),
      ...inItsChat,
    });
    expect((started.body as SeveralBody).remaining).toBeUndefined();
    // Zero classifier calls spent on explicit follow-up.
    expect(provider.asked).toEqual([]);

    // Redelivery with same requestId is idempotent.
    const replay = await post(shopA.headers, req, provider);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ taskId: started.body.taskId, already: true });
    expect(await tasksOf(shopA.shop.tenant)).toHaveLength(1);

    // Invalid onlyJob payloads and hallucinated `to` fail closed 400 before admitting.
    for (const bad of [
      { onlyJob: { kind: "refund" } },
      { onlyJob: { kind: "post", to: "Ann" } },
      { onlyJob: { kind: "reply", to: "Ghost" } },
      { onlyJob: { kind: "post", extra: true } },
      { withBefore: true },
    ]) {
      const res = await post(shopA.headers, { ...press(shopA, "Answer Ann and post about rain"), ...bad }, provider);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body).toEqual({ error: "invalid_request" });
    }

    // Helper refused 403; cross-shop expectedShop refused 409; switches off refused 403.
    const helper = await joinHelper(shopA.shop);
    expect((await post(helper.headers, { ...press(shopA, "Post about rain"), onlyJob: { kind: "post" } }, provider)).status).toBe(403);
    expect(
      (await post(shopA.headers, { ...press(shopB, "Post about rain"), onlyJob: { kind: "post" } }, provider)).status,
    ).toBe(409);
    expect(
      (
        await post(shopA.headers, { ...press(shopA, "Post about rain"), onlyJob: { kind: "post" } }, provider, {
          flags: async () => ({ buddyChat: true, chatJobs: false, officeCloud: true }),
        })
      ).status,
    ).toBe(403);

    // Turn 1 unclear + Turn 2 follow-up preserves withBefore context in explicit onlyJob objective.
    const t1Press = press(shopA, "Prepare something for our rainy day menu");
    await post(shopA.headers, t1Press, scripted({ unclear: "about" }));
    const msgRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/messages", {
        method: "POST",
        headers: { ...shopA.headers, "content-type": "application/json" },
        body: JSON.stringify({ text: "Prepare something for our rainy day menu", press: t1Press.requestId }),
      }),
      new URL("https://api.manut.test/v1/chat/messages"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider: scripted("Post or page?") },
    );
    expect(msgRes?.status).toBe(200);
    const { thread } = await msgRes!.json<{ thread: { id: string } }>();
    const follow = await post(
      shopA.headers,
      { ...press(shopA, "Post and summary", thread.id), onlyJob: { kind: "post" }, withBefore: true },
      provider,
    );
    expect(follow.status).toBe(200);
    const doc = await jobRead(shopA.shop.tenant, follow.body.taskId!);
    expect(doc?.task.objective).toBe("Prepare something for our rainy day menu\nPost and summary");

    await untouched(shopB.shop.tenant, provider);
    expect(CHAT_JOBS_PATH).toBe("/v1/chat/jobs");
  });

  it("recovers Turn 1 context via tenant-scoped beforeTaskId after Job 1 commits, and refuses cross-shop or malformed beforeTaskId", async () => {
    const shopA = await askingShop(true, "Shop A");
    const shopB = await askingShop(true, "Shop B");
    await named(shopA.shop, PLOY, "Ploy");
    const [ployMsg] = await write(shopA.shop, [[PLOY, "Is the rainy day sale still on?"]]);

    // Turn 1: unclear about -> committed to thread via /v1/chat/messages.
    const t1Press = press(shopA, "Answer Ploy about our rainy day sale");
    await post(shopA.headers, t1Press, scripted({ unclear: "about" }));
    const msgRes = await chatRoute(
      new Request("https://api.manut.test/v1/chat/messages", {
        method: "POST",
        headers: { ...shopA.headers, "content-type": "application/json" },
        body: JSON.stringify({ text: "Answer Ploy about our rainy day sale", press: t1Press.requestId }),
      }),
      new URL("https://api.manut.test/v1/chat/messages"),
      bindings,
      async () => ({ buddyChat: true }),
      { provider: scripted("Post or reply?") },
    );
    expect(msgRes?.status).toBe(200);
    const { thread } = await msgRes!.json<{ thread: { id: string } }>();

    // Turn 2: multi-job starts Job 1 (post) and commits Turn 2 into the thread (clearing unstarted prefix).
    const t2Press = press(shopA, "Post and answer her", thread.id);
    const t2 = await post(
      shopA.headers,
      t2Press,
      scripted({ jobs: [{ job: "post" }, { job: "reply", to: "Ploy" }], with_before: true }),
    );
    expect(t2.status).toBe(200);
    const t2Body = t2.body as SeveralBody;
    expect(t2Body).toMatchObject({
      job: { kind: "post", member: "pim" },
      taskId: expect.any(String),
      withBefore: true,
      remaining: [{ kind: "reply", member: "nam", to: "Ploy", status: "waiting" }],
    });

    // Follow-up Job 2 (`reply` to Ploy) recovers Turn 1 context via server-stored `beforeTaskId` (zero classifier spend).
    const noSpend = scripted({ job: "post" });
    const job2 = await post(
      shopA.headers,
      {
        ...press(shopA, "Post and answer her", thread.id),
        onlyJob: { kind: "reply", to: "Ploy" },
        withBefore: true,
        beforeTaskId: t2Body.taskId,
      },
      noSpend,
    );
    expect(job2.status).toBe(200);
    expect(job2.body).toMatchObject({
      job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: ployMsg } },
      taskId: expect.any(String),
    });
    expect(noSpend.asked).toEqual([]);
    const job2Doc = await jobRead(shopA.shop.tenant, job2.body.taskId!);
    expect(job2Doc?.task.objective).toBe("Answer Ploy about our rainy day sale\nPost and answer her");

    // Cross-shop `beforeTaskId` fails closed: Shop B cannot read Shop A's task objective to authorize `to: "Ploy"`.
    const crossShop = await post(
      shopB.headers,
      {
        ...press(shopB, "Post and answer her"),
        onlyJob: { kind: "reply", to: "Ploy" },
        withBefore: true,
        beforeTaskId: t2Body.taskId,
      },
      noSpend,
    );
    expect(crossShop.status).toBe(400);
    expect(crossShop.body).toMatchObject({ error: "invalid_request" });

    // Malformed `beforeTaskId` or `beforeTaskId` without `withBefore: true` fails closed 400.
    for (const bad of [
      { onlyJob: { kind: "post" }, beforeTaskId: t2Body.taskId },
      { onlyJob: { kind: "post" }, withBefore: true, beforeTaskId: "not-a-worker-task-id" },
    ]) {
      const res = await post(shopA.headers, { ...press(shopA, "Post and answer her"), ...bad }, noSpend);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body).toEqual({ error: "invalid_request" });
    }
    expect(await tasksOf(shopB.shop.tenant)).toEqual([]);
    expect(noSpend.asked).toEqual([]);
  });

  it("preserves remaining and withBefore on replay of started or blocked multi-job presses, parses 4 max-length Thai names, and deduplicates same-message replies", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    const [ployMsg] = await write(one.shop, [[PLOY, "Are you open today?"]]);

    // 4 max-length (64-char) Thai names + with_before fit within MAX_JOB_ANSWER_CHARS.
    const thai64 = (ch: string) => ch.repeat(64);
    const maxFour = JSON.stringify({
      jobs: [
        { job: "reply", to: thai64("ก") },
        { job: "reply", to: thai64("ข") },
        { job: "reply", to: thai64("ค") },
        { job: "reply", to: thai64("ง") },
      ],
      with_before: true,
    });
    expect(readJobAnswer(maxFour, true)).toEqual({
      jobs: [
        { job: "reply", to: thai64("ก") },
        { job: "reply", to: thai64("ข") },
        { job: "reply", to: thai64("ค") },
        { job: "reply", to: thai64("ง") },
      ],
      withBefore: true,
    });

    // Replay of a started multi-job press preserves `remaining` with `already: true` and zero extra tasks.
    const startedReq = press(one, "Answer Ploy and write a post about rain");
    const first = await post(one.headers, startedReq, scripted({ jobs: [{ job: "reply", to: "Ploy" }, { job: "post" }] }));
    expect(first.status).toBe(200);
    const replayStarted = await post(one.headers, startedReq, scripted({ job: "daily_summary" }));
    expect(replayStarted.status).toBe(200);
    expect(replayStarted.body as SeveralBody).toMatchObject({
      job: { kind: "reply", member: "nam" },
      taskId: first.body.taskId,
      remaining: [{ kind: "post", member: "pim", status: "waiting" }],
      already: true,
    });
    expect(await tasksOf(one.shop.tenant)).toHaveLength(1);

    // Duplicate resolved messageId (`to: "Ploy"` + unnamed `reply` when Ploy is the sole waiting customer) collapses to 1 job with no `remaining`.
    const dedup = await ask(
      one,
      "Answer Ploy and answer the waiting customer",
      scripted({ jobs: [{ job: "reply", to: "Ploy" }, { job: "reply" }] }),
    );
    expect(dedup.status).toBe(200);
    expect(dedup.body as SeveralBody).toMatchObject({
      job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: ployMsg } },
    });
    expect((dedup.body as SeveralBody).remaining).toBeUndefined();
    expect(await tasksOf(one.shop.tenant)).toHaveLength(2);

    // Replay of a zero-started `several_blocked` press preserves `remaining` with `already: true`.
    expect(
      (
        await routineWrite(bindings, one.shop.tenant, "/routines/team/member", {
          member: "pim",
          paused: true,
          nowMs: Date.now(),
          actor: { kind: "owner", id: one.accountId },
        })
      )?.status,
    ).toBe(200);
    const blockedReq = press(one, "Answer Somchai and write a post about rain");
    const blocked1 = await post(
      one.headers,
      blockedReq,
      scripted({ jobs: [{ job: "reply", to: "Somchai" }, { job: "post" }] }),
    );
    expect(blocked1.status).toBe(200);
    const blocked2 = await post(one.headers, blockedReq, scripted({ job: "daily_summary" }));
    expect(blocked2.status).toBe(200);
    expect(blocked2.body as SeveralBody).toMatchObject({
      unclear: "several",
      remaining: [
        { kind: "reply", member: "nam", to: "Somchai", status: "customer_not_found" },
        { kind: "post", member: "pim", status: "member_paused" },
      ],
      already: true,
    });

    // Plain `{ unclear: "several" }` replay still has no `remaining`.
    const plainReq = press(one, "Do a few things for me");
    await post(one.headers, plainReq, scripted({ unclear: "several" }));
    const plainReplay = await post(one.headers, plainReq, scripted({ job: "daily_summary" }));
    expect(plainReplay.status).toBe(200);
    expect(plainReplay.body).toEqual({ unclear: "several", already: true });
  });
});
