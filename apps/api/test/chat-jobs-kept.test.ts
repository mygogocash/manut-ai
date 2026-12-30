import type { ApprovalRequest } from "@manut/approval-core";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoute } from "../src/chat";
import { jobTaskId } from "../src/chat-jobs";
import { HOUR_MS, JOB_READS_PER_HOUR, MAX_COMPANION_SEGMENTS, MAX_THREAD_MESSAGES, MAX_THREADS, type ThreadRecord } from "../src/chat-store";
import { ShopFeed } from "../src/feed";
import type { JobRunObject } from "../src/job-run-object";
import { routineWrite } from "../src/routine-setup";
import { tenantCall, tenantDelete, tenantPrune } from "../src/tenant-data";
import { objectOf, plant, plantedId, plantedThread } from "./chat-fixtures";
import {
  after,
  ask,
  askingShop,
  before,
  begin,
  ended,
  finish,
  held,
  hour,
  jobRead,
  kept,
  KEY,
  named,
  PLOY,
  post,
  press,
  requestId,
  runsWith,
  scripted,
  tasksOf,
  untouched,
  whileReading,
  write,
  type Asking,
  type Chat,
  type ChatLine,
  type Options,
} from "./chat-jobs-fixtures";
import { admin, asSession, auditEntries, bindings, failingWhere, setFlags } from "./people-fixtures";

// A job the app started from what the owner asked for in the chat is kept in that chat (item 383c1; docs/pilot-api.md, "A job asked
// for in the chat"): the owner's words, and a line of Manut's that says who has the job, once for each job however often the press
// is delivered. How the words are read is chat-jobs.test.ts's, and how the job is started chat-jobs-start.test.ts's.

const POST_WORDS = "Write a post about the rainy day sale";
const CHAT_ID = /^cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

beforeEach(begin);
afterEach(finish);

const chatsOf = async (one: Asking) => (await asSession<{ threads: Chat[] }>(one.headers, "GET", "/v1/chat/threads")).body.threads;
const linesOf = async (one: Asking, chat: string) =>
  (await asSession<{ messages: ChatLine[] }>(one.headers, "GET", `/v1/chat/threads/${chat}`)).body.messages;
const sentIn = async (one: Asking) => (await auditEntries(one.shop.tenant)).filter((entry) => entry.action === "chat.message_sent");

/// The workspace's object asked straight, as the Worker asks it: with the header only its own writes carry, unless `headers` says other.
const store = async (one: Asking, path: string, body: object, headers: Record<string, string> = { "x-chat": "1" }) => {
  const tenant = one.shop.tenant;
  const answer = await tenantCall(bindings, tenant, path, { method: "POST", headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ tenant, ...body }) });
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
};
const iso = (ms: number) => new Date(ms).toISOString();

/// What an owner asked for, read as `said`, once its job has started and its chat has it.
async function given(one: Asking, words: string, said: unknown = { job: "post" }, thread?: string | null, options: Options = {}) {
  const sent = press(one, words, thread);
  const answer = await post(one.headers, sent, scripted(said), options);
  expect(answer.status, answer.raw).toBe(200);
  const { thread: chat, message, answer: line, job, taskId } = answer.body;
  if (!chat || !message || !line || !job || taskId === undefined) throw new Error(`not in its chat: ${answer.raw}`);
  return { sent, body: answer.body, chat, message, line, job, taskId };
}

/// The owner's yes to removing a chat, and the removal.
async function removed(one: Asking, chat: Chat): Promise<void> {
  const opened = await asSession<{ request: ApprovalRequest }>(one.headers, "POST", "/v1/chat/threads/removal", { id: chat.id, title: chat.title });
  const { id: approval, revision: seenRevision } = opened.body.request;
  expect((await asSession(one.headers, "POST", "/v1/chat/threads/removal/decision", { approval, seenRevision, approve: true })).status).toBe(200);
  expect((await asSession(one.headers, "POST", "/v1/chat/threads/remove", { id: chat.id, approval })).status).toBe(200);
}

describe("a started job is kept in the chat it was asked in", () => {
  it("is a chat of its own when the request names none: the owner's words, and a line of Manut's that says who has the job", async () => {
    const one = await askingShop();
    const { body, chat, message, line, taskId } = await given(one, POST_WORDS);
    expect(body).toEqual({ job: { kind: "post", member: "pim" }, taskId, thread: chat, message, answer: line, costSatang: expect.any(Number) });
    expect(chat).toEqual({ id: expect.stringMatching(CHAT_ID), title: POST_WORDS, createdAt: message.at, updatedAt: line.at, messageCount: 2 });
    expect(message).toEqual({ id: "m1", from: "owner", text: POST_WORDS, at: expect.any(String), seenAt: message.at });
    // The line has no words of its own: each app says it in the person's language.
    expect(line).toEqual({ id: "m2", from: "buddy", text: "", at: expect.any(String), job: { kind: "post", member: "pim", taskId } });
    expect(await linesOf(one, chat.id)).toEqual([message, line]);
    expect(await chatsOf(one)).toEqual([chat]);

    // The next request is another chat, and the newest comes first.
    const next = await given(one, "Make a price list", { job: "price_sheet" }, null);
    expect(await chatsOf(one)).toEqual([next.chat, chat]);
  });

  it("goes on in the chat the request names, and in Manut's one long chat when it names that", async () => {
    const one = await askingShop();
    const first = await given(one, POST_WORDS);
    const next = await given(one, "And a page about it", { job: "page" }, first.chat.id);
    expect(next.chat).toMatchObject({ id: first.chat.id, title: POST_WORDS, messageCount: 4 });
    expect([next.message.id, next.line.id]).toEqual(["m3", "m4"]);
    const long = await given(one, "How did we do yesterday?", { job: "daily_summary" }, "companion");
    expect(long.chat).toMatchObject({ companion: true, segment: 1, messageCount: 2 });
    // Naming one of its parts by id goes to it too.
    expect((await given(one, "Make a price list", { job: "price_sheet" }, long.chat.id)).chat).toMatchObject({ id: long.chat.id, messageCount: 4 });
    expect((await chatsOf(one)).map((chat) => chat.id)).toEqual([long.chat.id, first.chat.id]);
  });

  it("holds the words with a key in them hidden, and says of the job only what it is, whose, and its task", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await write(one.shop, [[PLOY, "Are you open on Sunday?"]]);
    const { body, chat, taskId } = await given(one, `Answer Ploy, my key is ${KEY}`, { job: "reply", to: "Ploy" });
    expect(body.job!.customer).toMatchObject({ name: "Ploy" });
    const stored = (await kept<Record<string, unknown>>(one.shop.tenant, "chat-msg:")).map(([, record]) => record);
    expect(stored).toEqual([
      { id: "m1", from: "owner", text: "Answer Ploy, my key is ••••", at: expect.any(Number), seenAt: expect.any(Number) },
      { id: "m2", from: "buddy", text: "", at: expect.any(Number), job: { kind: "reply", member: "nam", taskId } },
    ]);
    expect(chat.title).toBe("Answer Ploy, my key is ••••");
  });

  it("is in the log by ids alone", async () => {
    const one = await askingShop();
    const { chat } = await given(one, POST_WORDS);
    expect(await sentIn(one)).toMatchObject([{ actor: { kind: "owner", id: one.accountId }, subject: { threadId: chat.id, messageId: "m1" } }]);
    expect(JSON.stringify(await auditEntries(one.shop.tenant))).not.toContain("rainy");
  });

  it("is no chat at all for a request that started nothing, whatever the reason", async () => {
    const one = await askingShop();
    for (const said of [{ unclear: "none" }, { unclear: "several" }, "Sure!", { job: "reply" }, { job: "reply", to: "Somchai" }]) {
      expect((await ask(one, "Answer Somchai and post about the rain", scripted(said))).body, JSON.stringify(said))
        .toMatchObject({ unclear: expect.any(String) });
    }
    expect((await routineWrite(bindings, one.shop.tenant, "/routines/team", { paused: true, nowMs: Date.now(),
      actor: { kind: "owner", id: one.accountId } }))?.status).toBe(200);
    expect((await ask(one, POST_WORDS, scripted({ job: "post" }))).body).toMatchObject({ error: "team_paused" });
    expect((await routineWrite(bindings, one.shop.tenant, "/routines/team", { paused: false, nowMs: Date.now(),
      actor: { kind: "owner", id: one.accountId } }))?.status).toBe(200);
    // Refused by the run's own look at the switch, after the route let it go.
    expect((await setFlags({ officeCloud: false })).status).toBe(200);
    expect((await ask(one, POST_WORDS, scripted({ job: "post" }))).body).toMatchObject({ error: "feature_disabled" });
    expect(await chatsOf(one)).toEqual([]);
    expect(await kept(one.shop.tenant, "chat-msg:")).toEqual([]);
    expect(await kept(one.shop.tenant, "chat-job-line:")).toEqual([]);
  });
});

const full = (n: number, extra: Partial<ThreadRecord> = {}) => plantedThread(n, { count: MAX_THREAD_MESSAGES, next: MAX_THREAD_MESSAGES + 1, ...extra });
const many = (length: number, of: (n: number) => ThreadRecord) => Array.from({ length }, (_, i) => of(i + 1));

describe("a chat that cannot take a request", () => {
  it.each<[string, () => ThreadRecord[], string | null, number, object]>([
    ["one that is gone", () => [], plantedId(9), 404, { error: "thread_not_found" }],
    ["one that is full", () => [full(1)], plantedId(1), 409, { error: "thread_full", maxMessages: 1_000 }],
    ["a new one past the 500th", () => many(MAX_THREADS, plantedThread), null, 409, { error: "threads_full", maxThreads: 500 }],
    ["any once all of them together are full", () => [...many(50, full), plantedThread(51)], plantedId(51), 409,
      { error: "chats_full", maxMessages: 50_000 }],
    ["Manut's one long chat, full", () => many(MAX_COMPANION_SEGMENTS, (n) => full(n, { companion: true, segment: n })), "companion", 409,
      { error: "companion_full", maxSegments: 10 }],
  ])("refuses it before anything is counted, read or paid for: %s", async (_what, chats, thread, status, body) => {
    const one = await askingShop();
    await plant(one.shop.tenant, chats);
    const was = await kept(one.shop.tenant, "chat-");
    const provider = scripted({ job: "post" });
    const sent = press(one, POST_WORDS, thread);
    const refused = await post(one.headers, sent, provider);
    expect([refused.status, refused.body]).toEqual([status, body]);
    await untouched(one.shop.tenant, provider);
    expect(await kept(one.shop.tenant, "chat-")).toEqual(was);
    // So the very same press may still be read, once there is a chat for it.
    await plant(one.shop.tenant, () => []);
    expect((await post(one.headers, { ...sent, thread: null }, provider)).body).toMatchObject({ job: { kind: "post" }, thread: { messageCount: 2 } });
  });

  it("does not keep a second delivery from hearing why the first one started nothing", async () => {
    const one = await askingShop();
    await plant(one.shop.tenant, () => [plantedThread(1)]);
    const sent = press(one, "Do all of it", plantedId(1));
    expect((await post(one.headers, sent, scripted({ unclear: "several" }))).body.unclear).toBe("several");
    for (const chats of [[], [full(1)]]) {
      await plant(one.shop.tenant, () => chats);
      const again = await post(one.headers, sent, scripted({ job: "post" }));
      expect([again.status, again.body]).toEqual([200, { unclear: "several", already: true }]);
    }
  });

  it.each<[string, () => ThreadRecord[]]>([["was removed", () => []], ["filled up", () => [full(1)]]])(
    "reads no press again whose chat %s after the cap refused it, and says only that it was sent before", async (_what, chats) => {
      const one = await askingShop();
      await plant(one.shop.tenant, () => [plantedThread(1)]);
      const sent = press(one, POST_WORDS, plantedId(1));
      const provider = scripted({ job: "post" });
      const cap = async (capSatang: number | null) =>
        expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang })).status).toBe(200);
      await cap(0);
      expect(await post(one.headers, sent, provider)).toMatchObject({ status: 402, body: { error: "budget_exceeded" } });
      await cap(null);
      await plant(one.shop.tenant, chats);
      const again = await post(one.headers, sent, provider);
      expect([again.status, again.body]).toEqual([409, { error: "already_sent" }]);
      expect(provider.asked).toEqual([]);
      expect(await hour(one.shop.tenant)).toEqual([sent.requestId]);
      // It may still be read, once, when its chat can take it.
      await plant(one.shop.tenant, () => [plantedThread(1)]);
      expect((await post(one.headers, sent, provider)).body).toMatchObject({ job: { kind: "post" }, thread: { id: plantedId(1), messageCount: 4 } });
      expect(await hour(one.shop.tenant)).toEqual([sent.requestId]);
    });

  it("is not what a second delivery is told while the first is being read, which may start the job yet", async () => {
    const one = await askingShop();
    await plant(one.shop.tenant, () => [plantedThread(1)]);
    const sent = press(one, POST_WORDS, plantedId(1));
    const reading = held({ job: "post" });
    const first = post(one.headers, sent, reading.provider);
    await reading.reached;
    await plant(one.shop.tenant, () => []);
    const second = await post(one.headers, sent, scripted({ job: "page" }));
    expect([second.status, second.body]).toEqual([409, { error: "already_sent" }]);
    reading.release();
    expect((await first).body).toMatchObject({ job: { kind: "post" }, notKept: "thread_not_found" });
  });

  it("is said before that the hour is full, so the owner is not told to wait for a chat that is gone", async () => {
    const one = await askingShop();
    const at = Date.now();
    await runInDurableObject(objectOf(one.shop.tenant), async (_instance, state) => {
      await state.storage.put(`chat-job-hour:${encodeURIComponent(one.shop.tenant)}`,
        Array.from({ length: JOB_READS_PER_HOUR }, () => ({ id: requestId(), at })));
    });
    const provider = scripted({ job: "post" });
    expect(await post(one.headers, press(one, POST_WORDS, plantedId(9)), provider)).toMatchObject({ status: 404, body: { error: "thread_not_found" } });
    expect(await post(one.headers, press(one, POST_WORDS), provider)).toMatchObject({ status: 429, body: { error: "rate_limited" } });
    expect(provider.asked).toEqual([]);
  });

  it.each<[string, (chats: ThreadRecord[]) => ThreadRecord[], string]>([
    ["was removed", () => [], "thread_not_found"],
    ["filled up", () => [full(1)], "thread_full"],
  ])("starts the job all the same when the chat %s while the words were read, and says the chat does not have it", async (_what, change, code) => {
    const one = await askingShop();
    await plant(one.shop.tenant, () => [plantedThread(1)]);
    const sent = press(one, POST_WORDS, plantedId(1));
    const answer = await post(one.headers, sent, whileReading({ job: "post" }, () => plant(one.shop.tenant, change)));
    const taskId = await jobTaskId(one.shop.tenant, sent.requestId);
    const job = { kind: "post", member: "pim" };
    expect([answer.status, answer.body]).toEqual([200, { job, taskId, notKept: code, costSatang: expect.any(Number) }]);
    expect(await tasksOf(one.shop.tenant)).toEqual([taskId]);
    expect(await kept(one.shop.tenant, "chat-msg:")).toEqual([]);
    expect(await sentIn(one)).toEqual([]);
    // Nor is a chat made for it, now or for the same press again, which is told its job once the hour has forgotten it too.
    for (const now of [Date.now, () => Date.now() + 2 * HOUR_MS]) {
      const again = await post(one.headers, sent, scripted({ job: "page" }), { now });
      expect([again.status, again.body]).toEqual([200, { job, taskId, notKept: code, already: true }]);
    }
    expect(await chatsOf(one)).toHaveLength(change([]).length);
    // Once that chat can take it, the same press puts it there.
    await plant(one.shop.tenant, () => [plantedThread(1)]);
    expect((await post(one.headers, sent, scripted({ job: "page" }))).body).toMatchObject({ job, taskId, already: true,
      thread: { id: plantedId(1), messageCount: 4 }, message: { id: "m3", text: POST_WORDS }, answer: { id: "m4", job: { taskId } } });
  });
});

describe("one press is kept once", () => {
  it("answers a second delivery with the same two messages, whatever words or chat it names, and writes nothing", async () => {
    const one = await askingShop();
    const { sent, chat, message, line, job, taskId } = await given(one, POST_WORDS);
    const other = await given(one, "Make a price list", { job: "price_sheet" });
    const was = await kept(one.shop.tenant, "chat-");
    const log = await auditEntries(one.shop.tenant);
    const provider = scripted({ job: "page" });
    for (const again of [sent, { ...sent, words: "Post about the sun" }, { ...sent, thread: other.chat.id }, { ...sent, thread: "companion" },
      { ...sent, thread: plantedId(9) }]) {
      const second = await post(one.headers, again, provider);
      expect([second.status, second.body]).toEqual([200, { job, taskId, thread: chat, message, answer: line, already: true }]);
    }
    expect(provider.asked).toEqual([]);
    expect(await kept(one.shop.tenant, "chat-")).toEqual(was);
    expect((await auditEntries(one.shop.tenant)).filter((entry) => entry.action.startsWith("chat.")))
      .toEqual(log.filter((entry) => entry.action.startsWith("chat.")));
  });

  it("still does when the hour and the month have forgotten the press, with nothing read or counted again", async () => {
    const one = await askingShop();
    const start = Date.parse("2026-12-26T02:00:00.000Z");
    const { sent, chat, message, line, job, taskId } = await given(one, POST_WORDS, { job: "post" }, null, { now: () => start });
    const provider = scripted({ job: "page" });
    for (const later of [2 * HOUR_MS, 60 * 24 * HOUR_MS]) {
      const again = await post(one.headers, sent, provider, { now: () => start + later });
      expect([again.status, again.body]).toEqual([200, { job, taskId, thread: chat, message, answer: line, already: true }]);
    }
    expect(provider.asked).toEqual([]);
    // The hour still holds the first delivery alone: a later one adds nothing to it.
    expect(await kept(one.shop.tenant, "chat-job-hour:")).toEqual([[expect.any(String), [{ id: sent.requestId, at: start }]]]);
    expect(await chatsOf(one)).toEqual([chat]);
  });

  it("is written by a delivery that comes months late when none before could, dated then, and with nothing said of when it was seen", async () => {
    const one = await askingShop();
    const tenant = one.shop.tenant;
    const start = Date.parse("2026-12-26T02:00:00.000Z");
    // The run's own times are the clock's and not the route's, and the sweep below goes by when the run ended.
    vi.spyOn(Date, "now").mockReturnValue(start);
    const sent = press(one, POST_WORDS);
    const env = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/chat/jobs/keep", false);
    const { job, taskId, notKept } = (await post(one.headers, sent, scripted({ job: "post" }), { env })).body;
    expect(notKept).toBe("chat_unavailable");
    await ended(tenant, taskId!);
    // The next press has the hour let go of this one, and the retention sweep deletes the job's one run.
    const later = start + 100 * 24 * HOUR_MS;
    expect((await ask(one, "What do you think?", scripted({ unclear: "none" }), { now: () => later })).body.unclear).toBe("none");
    const counted = await hour(tenant);
    expect(counted).not.toContain(sent.requestId);
    expect((await tenantPrune(bindings, tenant, later)).status).toBe(200);
    expect((await jobRead(tenant, taskId!))!.attempts).toEqual([]);

    const provider = scripted({ job: "page" });
    const then = iso(later + 5_000);
    const again = await post(one.headers, { ...sent, words: "Post about the sun" }, provider, { now: () => later + 5_000 });
    expect([again.status, again.body]).toEqual([200, { job, taskId, already: true,
      thread: { id: expect.stringMatching(CHAT_ID), title: POST_WORDS, createdAt: then, updatedAt: then, messageCount: 2 },
      message: { id: "m1", from: "owner", text: POST_WORDS, at: then },
      answer: { id: "m2", from: "buddy", text: "", at: then, job: { ...job, taskId } } }]);
    expect(provider.asked).toEqual([]);
    expect(await hour(tenant)).toEqual(counted);
    expect((await post(one.headers, sent, provider, { now: () => later + 9_000 })).body).toEqual(again.body);
  });

  it("never brings back a chat the owner removed, and the job goes on without it", async () => {
    const one = await askingShop();
    const { sent, chat, job, taskId } = await given(one, POST_WORDS);
    await removed(one, chat);
    const again = await post(one.headers, sent, scripted({ job: "page" }));
    expect([again.status, again.body]).toEqual([200, { job, taskId, notKept: "thread_not_found", already: true }]);
    expect(await chatsOf(one)).toEqual([]);
    expect(await kept(one.shop.tenant, "chat-msg:")).toEqual([]);
    expect((await jobRead(one.shop.tenant, taskId))!.task.objective).toBe(POST_WORDS);
  });

  it.each([["answered an error", false], ["could not be reached", true]])(
    "says the chat does not have it when the workspace's object %s, and the same press puts it there", async (_what, throws) => {
      const one = await askingShop();
      const sent = press(one, POST_WORDS);
      const env = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/chat/jobs/keep", throws);
      const first = await post(one.headers, sent, scripted({ job: "post" }), { env });
      const { job, taskId } = first.body;
      expect([first.status, first.body]).toEqual([200, { job: { kind: "post", member: "pim" }, taskId, notKept: "chat_unavailable",
        costSatang: expect.any(Number) }]);
      expect(await chatsOf(one)).toEqual([]);
      // With the words the job was started with, whatever this delivery says.
      const again = await post(one.headers, { ...sent, words: "Post about the sun" }, scripted({ job: "page" }));
      expect(again.body).toMatchObject({ job, taskId, already: true, message: { text: POST_WORDS }, answer: { job: { ...job, taskId } } });
      expect(await chatsOf(one)).toEqual([again.body.thread]);
    });

  it("enforces the stored JobPress thread target when replaying keepJob after an initial keep failure", async () => {
    const one = await askingShop();
    const threadA = (await given(one, "First chat")).chat;
    const threadB = (await given(one, "Second chat")).chat;
    const comp = (await given(one, "Companion chat", { job: "daily_summary" }, "companion")).chat;
    const failKeep = failingWhere("TENANT", (request) => new URL(request.url).pathname === "/chat/jobs/keep", false);

    // 1. Job started in threadA whose initial keepJob failed refuses replays targeting threadB, a new chat, or companion.
    const sentA = press(one, POST_WORDS, threadA.id);
    const firstA = await post(one.headers, sentA, scripted({ job: "post" }), { env: failKeep });
    expect(firstA.body).toMatchObject({ notKept: "chat_unavailable" });
    for (const wrong of [threadB.id, null, "companion", comp.id]) {
      const replay = await post(one.headers, { ...sentA, thread: wrong }, scripted({ job: "page" }));
      expect(replay.body, String(wrong)).toMatchObject({ already: true, taskId: firstA.body.taskId, notKept: "thread_mismatch" });
    }
    expect(await linesOf(one, threadB.id)).toHaveLength(2);
    expect(await linesOf(one, comp.id)).toHaveLength(2);
    expect(await chatsOf(one)).toHaveLength(3);
    // Replaying with the original threadA target writes the line cleanly.
    const okA = await post(one.headers, sentA, scripted({ job: "page" }));
    expect(okA.body).toMatchObject({ already: true, thread: { id: threadA.id, messageCount: 4 }, message: { id: "m3", text: POST_WORDS } });

    // 2. Job started for a new chat (thread: null) refuses replays targeting an existing task thread or companion.
    const sentNew = press(one, "Make a price list", null);
    const firstNew = await post(one.headers, sentNew, scripted({ job: "price_sheet" }), { env: failKeep });
    expect(firstNew.body).toMatchObject({ notKept: "chat_unavailable" });
    for (const wrong of [threadA.id, "companion"]) {
      const replay = await post(one.headers, { ...sentNew, thread: wrong }, scripted({ job: "page" }));
      expect(replay.body, String(wrong)).toMatchObject({ already: true, taskId: firstNew.body.taskId, notKept: "thread_mismatch" });
    }
    const okNew = await post(one.headers, sentNew, scripted({ job: "page" }));
    expect(okNew.body).toMatchObject({ already: true, thread: { messageCount: 2 }, message: { text: "Make a price list" } });

    // 3. Job started in companion normalizes "companion" and companion segment ids together, rejecting task threads.
    const sentComp = press(one, "Write a page about mangoes", "companion");
    const firstComp = await post(one.headers, sentComp, scripted({ job: "page" }), { env: failKeep });
    expect(firstComp.body).toMatchObject({ notKept: "chat_unavailable" });
    expect((await post(one.headers, { ...sentComp, thread: threadB.id }, scripted({ job: "post" }))).body)
      .toMatchObject({ already: true, taskId: firstComp.body.taskId, notKept: "thread_mismatch" });
    const okComp = await post(one.headers, { ...sentComp, thread: comp.id }, scripted({ job: "post" }));
    expect(okComp.body).toMatchObject({ already: true, thread: { id: comp.id, messageCount: 4 }, message: { text: "Write a page about mangoes" } });
  });

  it("finds it when it was written and only the answer was lost, and writes it no second time", async () => {
    const one = await askingShop();
    const sent = press(one, POST_WORDS);
    const env = after("/chat/jobs/keep", async () => { throw new Error("fixture: the answer was lost"); });
    expect((await post(one.headers, sent, scripted({ job: "post" }), { env })).body.notKept).toBe("chat_unavailable");
    const [chat] = await chatsOf(one);
    const again = await post(one.headers, sent, scripted({ job: "page" }));
    expect(again.body).toMatchObject({ already: true, thread: chat, message: { id: "m1" }, answer: { id: "m2" } });
    expect(await chatsOf(one)).toEqual([chat]);
    expect(await sentIn(one)).toHaveLength(1);
  });

  it("is one chat when two deliveries meet at its end, and both are told of the same one", async () => {
    const one = await askingShop();
    const sent = press(one, POST_WORDS);
    const reached = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const env = before("/chat/jobs/keep", async () => { reached.resolve(); await gate.promise; });
    const first = post(one.headers, sent, scripted({ job: "post" }), { env });
    await reached.promise;
    // The job has started and its chat is not written: the second delivery finds the job, and is the one that writes it.
    const second = (await post(one.headers, sent, scripted({ job: "page" }))).body;
    expect(second).toMatchObject({ already: true, thread: { messageCount: 2 } });
    gate.resolve();
    const { thread, message, answer } = (await first).body;
    expect({ thread, message, answer }).toEqual({ thread: second.thread, message: second.message, answer: second.answer });
    expect(await chatsOf(one)).toEqual([second.thread]);
    expect(await sentIn(one)).toHaveLength(1);
  });

  it("waits until the start is known, and then keeps the words the job was started with", async () => {
    const one = await askingShop();
    const sent = press(one, POST_WORDS);
    const taskId = await runsWith(sent, scripted("A post."));
    // The run's own look at the workspace waits for the test, which is before its first claim.
    const gate = Promise.withResolvers<void>();
    await runInDurableObject(bindings.JOB_RUN.get(bindings.JOB_RUN.idFromName(taskId)), (instance: JobRunObject) => {
      const object = instance as unknown as { env: Record<string, unknown> };
      object.env = { ...object.env, TENANT: after("/pilot/shop", () => gate.promise).TENANT };
    });
    expect((await post(one.headers, sent, scripted({ job: "post" }), { startMs: 5 })).body).toEqual({ error: "start_unconfirmed",
      job: { kind: "post", member: "pim" }, taskId, costSatang: expect.any(Number) });
    expect((await post(one.headers, sent, scripted({ job: "post" }))).body).toEqual({ error: "already_sent" });
    expect(await kept(one.shop.tenant, "chat-threads:")).toEqual([]);
    expect(await kept(one.shop.tenant, "chat-thread:")).toEqual([]);
    gate.resolve();
    await ended(one.shop.tenant, taskId);
    const again = await post(one.headers, { ...sent, words: "Post about the sun" }, scripted({ job: "page" }));
    expect(again.body).toMatchObject({ taskId, already: true, thread: { title: POST_WORDS }, message: { text: POST_WORDS } });
    expect(await chatsOf(one)).toEqual([again.body.thread]);
  });
});

describe("a request in its chat, afterwards", () => {
  it("reaches the model with a mark after it in later turns, and with nothing the model could take for its own words", async () => {
    const one = await askingShop();
    const { chat } = await given(one, POST_WORDS);
    const provider = scripted("Any time.");
    const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
      headers: { ...one.headers, "content-type": "application/json" }, body: JSON.stringify({ thread: chat.id, text: "Thanks" }) });
    const answered = await chatRoute(request, new URL(request.url), bindings, async () => ({ buddyChat: true }), { provider });
    expect(answered!.status).toBe(200);
    expect(provider.asked[0]!.messages).toEqual([
      { role: "user", content: `${POST_WORDS}\n\n[Manut AI: the app gave the request above to Pim as a job: a post. You did not do it and cannot see how it went, which the app shows the owner. Nothing it makes is sent or posted before the owner says yes.]` },
      { role: "user", content: "Thanks" },
    ]);
  });

  it("is in the workspace's export with its job, and leaves with the workspace, whole", async () => {
    const one = await askingShop();
    const { chat, message, line, taskId } = await given(one, POST_WORDS);
    await ended(one.shop.tenant, taskId);
    const exported = await asSession<{ chat: { threads: (Chat & { messages: ChatLine[] })[] } }>(one.headers, "GET", "/v1/tenant/export");
    expect(exported.body.chat.threads).toEqual([{ ...chat, messages: [message, line] }]);
    expect((await tenantDelete(bindings, one.shop.tenant)).status).toBe(200);
    expect(await kept(one.shop.tenant, "chat-")).toEqual([]);
  });

  it("is not written into a workspace that was deleted while its job was starting", async () => {
    const one = await askingShop();
    const env = before("/chat/jobs/keep", () => tenantDelete(bindings, one.shop.tenant));
    const sent = press(one, POST_WORDS);
    expect((await post(one.headers, sent, scripted({ job: "post" }), { env })).body).toMatchObject({ notKept: "chat_unavailable" });
    const line = { requestId: sent.requestId, thread: null, owner: POST_WORDS, nowMs: Date.now(),
      job: { kind: "post", member: "pim", taskId: await jobTaskId(one.shop.tenant, sent.requestId) } };
    expect(await store(one, "/chat/jobs/keep", line)).toEqual({ status: 403, body: { error: "workspace_gone" } });
    expect(await kept(one.shop.tenant, "chat-")).toEqual([]);
  });

  it("is written in codes, as sent when its press was let through, and the workspace's live feed is told of it once", async () => {
    const one = await askingShop();
    const tenant = one.shop.tenant;
    const at = Date.parse("2026-12-26T02:00:00.000Z");
    const touch = vi.spyOn(ShopFeed.prototype, "touch");
    const id = requestId();
    const taskId = await jobTaskId(tenant, id);
    const job = { kind: "post", member: "pim", taskId };
    const line = { requestId: id, thread: null, owner: "Post about the sale", job, nowMs: at + 5_000, actor: { kind: "owner", id: one.accountId } };
    for (const body of [{ ...line, requestId: "short" }, { ...line, thread: "t1" }, { ...line, owner: " " }, { ...line, owner: 7 },
      { ...line, owner: "x".repeat(8_001) }, { ...line, nowMs: "now" }, { ...line, answer: "I gave this to Pim" }, { ...line, job: "post" },
      { ...line, job: { ...job, customer: "Ploy" } }, { ...line, job: { kind: "post", member: "pim" } },
      { ...line, job: { ...job, kind: "Post about the sale" } }, { ...line, job: { ...job, member: "Pim, who writes" } },
      { ...line, job: { ...job, taskId: "task-1" } }]) {
      expect(await store(one, "/chat/jobs/keep", body), JSON.stringify(body).slice(0, 200)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    // Without the Worker's own header the object answers no write at all.
    expect((await store(one, "/chat/jobs/keep", line, {})).status).toBe(403);
    expect(await store(one, "/chat/jobs/admit", { requestId: id, thread: null, nowMs: at })).toEqual({ status: 200, body: { counted: true } });
    expect(await kept(tenant, "chat-msg:")).toEqual([]);
    expect(touch).not.toHaveBeenCalled();

    const written = await store(one, "/chat/jobs/keep", line);
    expect(written).toEqual({ status: 201, body: {
      thread: { id: expect.stringMatching(CHAT_ID), title: "Post about the sale", createdAt: iso(at), updatedAt: iso(at + 5_000), messageCount: 2 },
      // Sent and seen when the press was let through, which is kept with it: the Worker is not asked.
      message: { id: "m1", from: "owner", text: "Post about the sale", at: iso(at), seenAt: iso(at) },
      answer: { id: "m2", from: "buddy", text: "", at: iso(at + 5_000), job },
    } });
    expect(touch).toHaveBeenCalledTimes(1);
    // The same job again finds its line, and no phone reads the chat again for it.
    expect(await store(one, "/chat/jobs/keep", { ...line, owner: "Other words" })).toEqual({ status: 200, body: written.body });
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it("is never kept as sent after the line about it, when the second delivery's clock is behind the first's", async () => {
    const one = await askingShop();
    const at = Date.parse("2026-12-26T02:00:00.000Z");
    const id = requestId();
    const taskId = await jobTaskId(one.shop.tenant, id);
    expect((await store(one, "/chat/jobs/admit", { requestId: id, thread: null, nowMs: at })).body).toEqual({ counted: true });
    const { body } = await store(one, "/chat/jobs/keep", { requestId: id, thread: null, owner: POST_WORDS,
      job: { kind: "post", member: "pim", taskId }, nowMs: at - 1_000 });
    expect(body).toMatchObject({ message: { at: iso(at - 1_000), seenAt: iso(at - 1_000) }, answer: { at: iso(at - 1_000) } });
  });

  it("may still be given a title of its own, from the owner's words alone", async () => {
    const one = await askingShop();
    const { chat } = await given(one, POST_WORDS);
    const provider = scripted("Rainy day sale post");
    const request = new Request("https://api.manut.test/v1/chat/threads/title", { method: "POST",
      headers: { ...one.headers, "content-type": "application/json" }, body: JSON.stringify({ id: chat.id }) });
    const answered = await chatRoute(request, new URL(request.url), bindings, async () => ({ buddyChat: true }), { provider });
    expect(await answered!.json()).toMatchObject({ generated: true, thread: { id: chat.id, title: "Rainy day sale post" } });
    expect(provider.asked[0]!.messages[0]!.content).toContain(`First message:\n${POST_WORDS}\n\nFirst answer:\n\n`);
  });
});
