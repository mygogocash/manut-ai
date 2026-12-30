import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatRoute, CHAT_MODEL } from "../src/chat";
import { JOB_GOES_ON, JOB_INSTRUCTION, JOB_MAX_OUTPUT_TOKENS, readJobAnswer, wholeOf } from "../src/chat-jobs";
import { HOUR_MS, MAX_BEFORE, MAX_THREAD_MESSAGES } from "../src/chat-store";
import { ProviderError, type ModelProvider } from "../src/model-provider";
import { tenantCall } from "../src/tenant-data";
import { MAX_TOPIC } from "../src/workers";
import { plant } from "./chat-fixtures";
import {
  ANN,
  ask,
  askingShop,
  before,
  begin,
  ended,
  finish,
  hour,
  kept,
  KEY,
  named,
  PLOY,
  post,
  press,
  requestId,
  runsWith,
  scripted,
  usage,
  write,
  type Asking,
  type Chat,
  type ChatLine,
  type Options,
} from "./chat-jobs-fixtures";
import { admin, asSession, auditEntries, bindings } from "./people-fixtures";

// What happens when the app read a message as a request for the team and started nothing for it (item 383c2; docs/pilot-api.md, "A
// job asked for in the chat"): Manut is told why and asks for what is missing, the message is kept with why, and what the owner
// answers is read together with it. How the words are read is chat-jobs.test.ts's, and how a started job is kept
// chat-jobs-kept.test.ts's.

type Message = ChatLine & { unstarted?: { unclear: string; found?: number; before?: true }; noted?: true };
type Sent = { thread: Chat; message: Message; answer: Message; error?: string };

/// What Manut's instructions say of starting work: as they always have, after a message the app read first that has a line saying
/// why it started nothing, and after one that has none.
const OWNER_STARTS = "say that the team can do it and that the owner starts it and approves it in the app.";
const ASK_ONE_THING = "The app read the owner's newest message before you did.";
const ASK_AGAIN = "ask the owner to write the whole request again in one message";

const LINE = "[Manut AI: the app gave nothing to the team for the message above. As the app read it, ";
const ABOUT = "it asks for a post or a page without saying what it is about";

beforeEach(begin);
afterEach(finish);

/// One message to Manut, as the app sends it.
async function say(one: Asking, text: string, more: Record<string, unknown> = {}, options: { now?: () => number; provider?: ModelProvider } = {}) {
  const provider = scripted("Which one?");
  const request = new Request("https://api.manut.test/v1/chat/messages", { method: "POST",
    headers: { ...one.headers, "content-type": "application/json" }, body: JSON.stringify({ text, ...more }) });
  const answered = await chatRoute(request, new URL(request.url), bindings, async () => ({ buddyChat: true }), { provider, ...options });
  const body = (await answered!.json()) as Sent & Record<string, unknown>;
  const [asked] = provider.asked;
  return { status: answered!.status, body, asked: provider.asked, system: asked?.system ?? "", newest: asked?.messages.at(-1)?.content };
}

/// A request in the chat `thread` names, or in none, read as `said`, which starts nothing, and then sent to Manut as the app sends
/// it. Answers what the app was told of the reading, the chat, and Manut's side.
async function asked(one: Asking, words: string, said: unknown, thread?: string, options: Options = {}) {
  const sent = press(one, words, thread);
  const provider = scripted(said);
  const reading = await post(one.headers, sent, provider, options);
  expect(reading.body, reading.raw).toMatchObject({ unclear: expect.any(String) });
  const manut = await say(one, words, { press: sent.requestId, ...(thread === undefined ? {} : { thread }) });
  expect(manut.status, JSON.stringify(manut.body)).toBe(200);
  return { sent, reading: reading.body, readAs: provider.asked[0]!, manut, chat: manut.body.thread, message: manut.body.message };
}

const linesOf = async (one: Asking, chat: string) =>
  (await asSession<{ messages: Message[] }>(one.headers, "GET", `/v1/chat/threads/${chat}`)).body.messages;

/// The workspace's object asked straight, as the Worker asks it.
const store = async (one: Asking, path: string, body: object) => {
  const tenant = one.shop.tenant;
  const answer = await tenantCall(bindings, tenant, path, { method: "POST", headers: { "content-type": "application/json", "x-chat": "1" },
    body: JSON.stringify({ tenant, ...body }) });
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
};

describe("a message the app started nothing for", () => {
  it.each([
    ["Write a post", { unclear: "about" }, { unclear: "about" }, ABOUT],
    ["Answer Ploy and post about the rain", { unclear: "several" }, { unclear: "several" }, "it asks for more than one job, and the team is given one at a time"],
    ["Post about the menu every Monday", { unclear: "later" }, { unclear: "later" },
      "it asks for work at a later time or again and again, and what is asked for here starts at once"],
    ["Answer Somchai", { job: "reply", to: "Somchai" }, { unclear: "customer", found: 0 },
      "it asks for a reply, and none of the customers whose messages the app still has, seven days of them at most, could be the one meant"],
    ["Answer the customer", { job: "reply" }, { unclear: "customer", found: 2 },
      "it asks for a reply, and 2 of the customers whose messages the app still has, seven days of them at most, could be the one meant"],
  ])("%j reaches Manut with why, is kept with why, and says so in every later turn", async (words, said, unstarted, read) => {
    const one = await askingShop();
    await write(one.shop, [[PLOY, "Are you open on Sunday?"], [ANN, "Do you ship to Phuket?"]]);
    const { manut, chat, message } = await asked(one, words, said);
    expect(manut.asked[0]!.messages).toHaveLength(1);
    expect(manut.newest).toMatch(/ If it is not, just answer the message\.\]$/);
    expect(manut.newest!.startsWith(`${words}\n\n${LINE}${read}. If that is what the owner means, `)).toBe(true);
    expect(manut.system).toContain(ASK_ONE_THING);
    expect(manut.system).not.toContain(OWNER_STARTS);
    // The owner's words are kept alone, and why beside them, in codes.
    expect(message).toEqual({ id: "m1", from: "owner", text: words, at: expect.any(String), seenAt: expect.any(String), unstarted });
    expect(await linesOf(one, chat.id)).toEqual([message, manut.body.answer]);
    const exported = await asSession<{ chat: { threads: { messages: Message[] }[] } }>(one.headers, "GET", "/v1/tenant/export");
    expect(exported.body.chat.threads[0]!.messages).toEqual([message, manut.body.answer]);

    const later = await say(one, "Never mind", { thread: chat.id });
    expect(later.asked[0]!.messages).toEqual([
      { role: "user", content: `${words}\n\n${LINE}${read}.]` },
      { role: "assistant", content: "Which one?" },
      { role: "user", content: "Never mind" },
    ]);
    expect(later.system).toContain(OWNER_STARTS);
    expect(later.body.message).not.toHaveProperty("unstarted");
  });

  it.each([
    ["How are you today?", { unclear: "none" }],
    ["Write a post about the rainy day sale", "Sure, I will!"],
    ["Answer Ploy", { job: "reply", to: "Somchai" }],
  ])("%j read as %j reaches Manut as it is, who asks for a whole request if there was one, and nothing is kept of it", async (words, said) => {
    const one = await askingShop();
    const { manut, chat } = await asked(one, words, said);
    expect(manut.asked[0]!.messages).toEqual([{ role: "user", content: words }]);
    expect(manut.system).toContain(ASK_AGAIN);
    expect(manut.system).not.toContain(OWNER_STARTS);
    expect(await linesOf(one, chat.id)).toEqual([{ id: "m1", from: "owner", text: words, at: expect.any(String), seenAt: expect.any(String) },
      manut.body.answer]);
  });

  it("is an ordinary message when the workspace knows nothing of the press, or it ended another way", async () => {
    const one = await askingShop();
    const other = await askingShop(true, "Rain & Co");
    const theirs = press(other, "Write a post");
    expect((await post(other.headers, theirs, scripted({ unclear: "about" }))).body.unclear).toBe("about");
    const failed = press(one, "Write a post");
    expect((await post(one.headers, failed, scripted("", new ProviderError({ status: 503, retryable: false })))).status).toBe(503);
    const started = press(one, "Write a post about the rainy day sale");
    expect((await post(one.headers, started, scripted({ job: "post" }))).body.job).toBeDefined();
    for (const [what, id] of [["never made", requestId()], ["another workspace's", theirs.requestId], ["refused", failed.requestId],
      ["one that started a job", started.requestId]] as const) {
      const manut = await say(one, "Write a post", { press: id });
      expect(manut.status, what).toBe(200);
      expect(manut.asked[0]!.messages, what).toEqual([{ role: "user", content: "Write a post" }]);
      expect(manut.system, what).toContain(OWNER_STARTS);
      expect(manut.body.message, what).not.toHaveProperty("unstarted");
    }
  });

  it("is an ordinary message once the hour has let go of its press", async () => {
    const one = await askingShop();
    const at = Date.parse("2026-12-26T02:00:00.000Z");
    const sent = press(one, "Write a post");
    expect((await post(one.headers, sent, scripted({ unclear: "about" }), { now: () => at })).body.unclear).toBe("about");
    const inTime = await say(one, "Write a post", { press: sent.requestId }, { now: () => at + HOUR_MS - 1 });
    expect(inTime.body.message.unstarted).toEqual({ unclear: "about" });
    // Test expiry on a fresh unused press so the boundary checks the hour window rather than `used: true`.
    const expiring = press(one, "Write a page");
    expect((await post(one.headers, expiring, scripted({ unclear: "about" }), { now: () => at })).body.unclear).toBe("about");
    const late = await say(one, "Write a page", { press: expiring.requestId }, { now: () => at + HOUR_MS });
    expect(late.system).toContain(OWNER_STARTS);
    expect(late.body.message).not.toHaveProperty("unstarted");
  });

  it("binds a press to its target thread and marks it used on commit so cross-thread or retried deliveries cannot misattribute or duplicate unstarted", async () => {
    const one = await askingShop();
    const threadA = (await say(one, "Hello A")).body.thread;
    const threadB = (await say(one, "Hello B")).body.thread;

    // 1. Press read in Thread A does not apply to Thread B, a new chat, or companion, and remains available for Thread A.
    const pressA = press(one, "Write a post", threadA.id);
    expect((await post(one.headers, pressA, scripted({ unclear: "about" }))).body.unclear).toBe("about");
    for (const wrong of [{ thread: threadB.id }, {}, { thread: "companion" }]) {
      const other = await say(one, "Write a post", { press: pressA.requestId, ...wrong });
      expect(other.status, JSON.stringify(wrong)).toBe(200);
      expect(other.system, JSON.stringify(wrong)).toContain(OWNER_STARTS);
      expect(other.body.message, JSON.stringify(wrong)).not.toHaveProperty("unstarted");
    }
    // Pre-commit model failure leaves the press unused so a retry in Thread A still carries `unstarted`.
    const failed = await say(one, "Write a post", { press: pressA.requestId, thread: threadA.id },
      { provider: scripted("", new ProviderError({ status: 503, retryable: true })) });
    expect(failed.status).toBe(503);
    const committed = await say(one, "Write a post", { press: pressA.requestId, thread: threadA.id });
    expect(committed.status).toBe(200);
    expect(committed.body.message.unstarted).toEqual({ unclear: "about" });

    // 2. Once committed, a lost-response retry with the same press in Thread A is treated as ordinary (no duplicate unstarted).
    const retryAfterCommit = await say(one, "Write a post", { press: pressA.requestId, thread: threadA.id });
    expect(retryAfterCommit.status).toBe(200);
    expect(retryAfterCommit.system).toContain(OWNER_STARTS);
    expect(retryAfterCommit.body.message).not.toHaveProperty("unstarted");

    // 3. Companion target normalizes `"companion"` and companion segment ids together, and never matches a task thread.
    const compFirst = await say(one, "Hi companion", { thread: "companion" });
    const compSegId = compFirst.body.thread.id;
    const pressComp = press(one, "Write a post", "companion");
    expect((await post(one.headers, pressComp, scripted({ unclear: "about" }))).body.unclear).toBe("about");
    const wrongTask = await say(one, "Write a post", { press: pressComp.requestId, thread: threadB.id });
    expect(wrongTask.body.message).not.toHaveProperty("unstarted");
    const compById = await say(one, "Write a post", { press: pressComp.requestId, thread: compSegId });
    expect(compById.body.message.unstarted).toEqual({ unclear: "about" });

    // 4. Concurrent double-delivery passing admit together only commits `unstarted` once.
    const pressRace = press(one, "Write a post", threadA.id);
    expect((await post(one.headers, pressRace, scripted({ unclear: "about" }))).body.unclear).toBe("about");
    let releaseRace!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRace = resolve;
    });
    let entered = 0;
    let bothIn!: () => void;
    const bothReady = new Promise<void>((resolve) => {
      bothIn = resolve;
    });
    const gated: ModelProvider = {
      id: "gated",
      missing: null,
      async complete() {
        entered += 1;
        if (entered === 2) bothIn();
        await gate;
        return { text: "Which one?", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } };
      },
    };
    const p1 = say(one, "Write a post", { press: pressRace.requestId, thread: threadA.id }, { provider: gated });
    const p2 = say(one, "Write a post", { press: pressRace.requestId, thread: threadA.id }, { provider: gated });
    await bothReady;
    releaseRace();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const stamped = [r1.body.message.unstarted, r2.body.message.unstarted].filter(Boolean);
    expect(stamped).toEqual([{ unclear: "about" }]);
  });

  it("may go with a note to Manut, which comes last", async () => {
    const one = await askingShop();
    const sent = press(one, "Write a post");
    await post(one.headers, sent, scripted({ unclear: "about" }));
    const note = "[Manut AI: a note to Manut]\nReach: none.\n[End of the Manut AI note]";
    const manut = await say(one, "Write a post", { press: sent.requestId, note });
    expect(manut.newest!.startsWith(`Write a post\n\n${LINE}${ABOUT}.`)).toBe(true);
    expect(manut.newest!.endsWith(`just answer the message.]\n\n${note}`)).toBe(true);
    expect(manut.body.message).toMatchObject({ noted: true, unstarted: { unclear: "about" } });
  });

  it("is refused when the press is no press, or goes with words or a file that are never read as a request", async () => {
    const one = await askingShop();
    const sent = press(one, "Write a post");
    await post(one.headers, sent, scripted({ unclear: "about" }));
    const { requestId: id } = sent;
    for (const more of [{ press: "short" }, { press: "" }, { press: null }, { press: 7 }, { press: [id] }, { press: `${id} ` },
      { press: id, sentOnFrom: "Plan the sale" }, { press: id, file: { name: "a.txt", text: "ten percent off" } },
      // What became of a press is the workspace's to say, never the app's.
      { unstarted: { unclear: "about" } }]) {
      const manut = await say(one, "Write a post", more);
      expect([manut.status, manut.body], JSON.stringify(more)).toEqual([400, { error: "invalid_request" }]);
      expect(manut.asked).toEqual([]);
    }
    expect(await kept(one.shop.tenant, "chat-hour:")).toEqual([]);
  });

  it("is written in codes alone, whoever writes, and only a press is looked for", async () => {
    const one = await askingShop();
    const at = Date.parse("2026-12-26T02:00:00.000Z");
    const exchange = { thread: null, owner: "Write a post", sentAtMs: at, seenAtMs: at, answer: "About what?", stopReason: "end_turn", nowMs: at + 5_000 };
    for (const unstarted of [null, true, "about", {}, [], { unclear: "Write a post" }, { unclear: "about", words: "Write a post" }, { unclear: "customer", found: -1 },
      { unclear: "customer", found: "2" }, { unclear: "about", before: false }, { unclear: "about", before: "Write a post" },
      { error: "team_paused", status: 409 }]) {
      expect(await store(one, "/chat/commit", { ...exchange, unstarted }), JSON.stringify(unstarted)).toEqual({ status: 400, body: { error: "invalid_request" } });
    }
    for (const id of ["short", 7, null]) {
      expect((await store(one, "/chat/admit", { thread: null, nowMs: at, press: id })).status, String(id)).toBe(400);
    }
    expect(await kept(one.shop.tenant, "chat-")).toEqual([]);
    const written = await store(one, "/chat/commit", { ...exchange, unstarted: { unclear: "customer", found: 2, before: true } });
    expect(written.body).toMatchObject({ message: { text: "Write a post", unstarted: { unclear: "customer", found: 2, before: true } } });
    expect((written.body.answer as Message)).not.toHaveProperty("unstarted");
  });
});

/// What a job was asked for in, as its task keeps it, and what the member who writes it was given.
async function wrote(one: Asking, words: string, said: unknown, thread?: string) {
  const sent = press(one, words, thread);
  const writer = scripted("A post.");
  const taskId = await runsWith(sent, writer);
  const provider = scripted(said);
  const answer = await post(one.headers, sent, provider);
  expect(answer.body, answer.raw).toMatchObject({ taskId, job: { kind: expect.any(String) } });
  const { task } = await ended(one.shop.tenant, taskId);
  return { sent, taskId, answer: answer.body, readAs: provider.asked[0]!, goal: task.objective, given: JSON.stringify(writer.asked) };
}

const readWith = (words: string[], now: string) => ({ model: CHAT_MODEL, system: `${JOB_INSTRUCTION}\n${JOB_GOES_ON}`,
  messages: [{ role: "user", content: JSON.stringify({ before: words, now }) }], maxOutputTokens: JOB_MAX_OUTPUT_TOKENS });
const readAlone = (words: string) => ({ model: CHAT_MODEL, system: JOB_INSTRUCTION, messages: [{ role: "user", content: words }],
  maxOutputTokens: JOB_MAX_OUTPUT_TOKENS });

describe("a request that goes on over more than one message", () => {
  it("is read together with what the owner wrote before, and the job is about both", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    const { readAs, goal, given, answer, taskId } = await wrote(one, "The rainy day sale", { job: "post", with_before: true }, chat.id);
    // The owner's words alone: nothing of what Manut asked.
    expect(readAs).toEqual(readWith(["Write a post"], "The rainy day sale"));
    expect(goal).toBe("Write a post\nThe rainy day sale");
    expect(given).toContain("Write a post");
    expect(given).toContain("The rainy day sale");
    expect(Object.keys(answer).sort()).toEqual(["answer", "costSatang", "job", "message", "taskId", "thread"]);
    // The chat has each message once, as the owner wrote it.
    expect((await linesOf(one, chat.id)).map((line) => [line.id, line.text, line.unstarted, line.job])).toEqual([
      ["m1", "Write a post", { unclear: "about" }, undefined],
      ["m2", "Which one?", undefined, undefined],
      ["m3", "The rainy day sale", undefined, undefined],
      ["m4", "", undefined, { kind: "post", member: "pim", taskId }],
    ]);
  });

  it("is not when the new words ask for something of their own", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    const { readAs, goal, given } = await wrote(one, "Make a price list instead", { job: "price_sheet" }, chat.id);
    expect(readAs).toEqual(readWith(["Write a post"], "Make a price list instead"));
    expect(goal).toBe("Make a price list instead");
    expect(given).not.toContain("Write a post");
    // A job was started, so the next request stands alone.
    const next = await asked(one, "And the other one?", { unclear: "none" }, chat.id);
    expect(next.readAs).toEqual(readAlone("And the other one?"));
  });

  it("is still read with what came before when the cap refused its press first and the press is sent again", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    const sent = press(one, "The rainy day sale", chat.id);
    const taskId = await runsWith(sent, scripted("A post."));
    const provider = scripted({ job: "post", with_before: true });
    const cap = async (capSatang: number | null) =>
      expect((await admin("PUT", "/v1/admin/model/cap", { tenant: one.shop.tenant, capSatang })).status).toBe(200);
    await cap(0);
    expect((await post(one.headers, sent, provider)).body.error).toBe("budget_exceeded");
    await cap(null);
    expect((await post(one.headers, sent, provider)).body).toMatchObject({ taskId });
    expect(provider.asked).toEqual([readWith(["Write a post"], "The rainy day sale")]);
    expect((await ended(one.shop.tenant, taskId)).task.objective).toBe("Write a post\nThe rainy day sale");
  });

  it("may name the customer in either message", async () => {
    const one = await askingShop();
    await named(one.shop, PLOY, "Ploy");
    await named(one.shop, ANN, "Ann");
    await write(one.shop, [[PLOY, "Are you open on Sunday?"], [ANN, "Do you ship to Phuket?"]]);
    const first = await asked(one, "Answer Somchai", { job: "reply", to: "Somchai" });
    expect(first.reading).toEqual({ unclear: "customer", found: 0, name: "Somchai", costSatang: expect.any(Number) });
    const second = await asked(one, "Sorry, Somsak", { job: "reply", to: "Somsak", with_before: true }, first.chat.id);
    expect(second.reading).toEqual({ unclear: "customer", found: 0, name: "Somsak", costSatang: expect.any(Number) });
    expect(second.message.unstarted).toEqual({ unclear: "customer", found: 0, before: true });
    const corrected = await wrote(one, "Ploy, I mean", { job: "reply", to: "Ploy", with_before: true }, first.chat.id);
    expect(corrected.answer.job).toMatchObject({ kind: "reply", customer: { name: "Ploy" } });
    expect(corrected.goal).toBe("Answer Somchai\nSorry, Somsak\nPloy, I mean");

    // A name only the earlier message has is what that message asked for, said or not.
    const both = await asked(one, "Answer Ann and post about the sale", { unclear: "several" });
    const picked = await wrote(one, "The answer first, kindly", { job: "reply", to: "Ann" }, both.chat.id);
    expect(picked.answer.job).toMatchObject({ kind: "reply", customer: { name: "Ann" } });
    expect(picked.goal).toBe("Answer Ann and post about the sale\nThe answer first, kindly");

    // One that neither has was made up.
    const again = await asked(one, "Answer Ann and post about the sale", { unclear: "several" });
    expect((await asked(one, "The answer first", { job: "reply", to: "Tanaka", with_before: true }, again.chat.id)).reading)
      .toEqual({ unclear: "answer", costSatang: expect.any(Number) });
  });

  it(`goes back over ${MAX_BEFORE} messages at most, and the app is not told that it did`, async () => {
    const one = await askingShop();
    const words = ["Write a post", "For the shop", "Something warm", "With the rain in it", "In Thai"];
    let { chat, reading } = await asked(one, words[0]!, { unclear: "about" });
    expect(reading).toEqual({ unclear: "about", costSatang: expect.any(Number) });
    for (const [n, next] of words.slice(1).entries()) {
      const step = await asked(one, next, { unclear: "about", with_before: true }, chat.id);
      expect(step.readAs, next).toEqual(readWith(words.slice(Math.max(0, n + 1 - MAX_BEFORE), n + 1), next));
      expect(step.reading, next).toEqual({ unclear: "about", costSatang: expect.any(Number) });
      expect(step.message.unstarted, next).toEqual({ unclear: "about", before: true });
      // A second delivery hears no more than the first did.
      expect((await post(one.headers, step.sent, scripted("never asked"))).body, next).toEqual({ unclear: "about", already: true });
      chat = step.chat;
    }
    const { goal } = await wrote(one, "The rainy day sale", { job: "post", with_before: true }, chat.id);
    expect(goal).toBe([...words.slice(-MAX_BEFORE), "The rainy day sale"].join("\n"));
  });

  it("starts again at a request that did not go on from the one before, and at anything that was not one", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    // A request of its own.
    expect((await asked(one, "Write a page", { unclear: "about" }, chat.id)).readAs).toEqual(readWith(["Write a post"], "Write a page"));
    const next = await asked(one, "Hm, let me think", { unclear: "none" }, chat.id);
    expect(next.readAs).toEqual(readWith(["Write a page"], "Hm, let me think"));
    // No request at all, though it was read after one.
    expect((await asked(one, "The opening hours", { unclear: "about" }, chat.id)).readAs).toEqual(readAlone("The opening hours"));
    // A message the app did not read first.
    await say(one, "What is the weather like?", { thread: chat.id });
    expect((await asked(one, "The rainy day sale", { unclear: "about" }, chat.id)).readAs).toEqual(readAlone("The rainy day sale"));
    // Another chat, and a new one.
    const other = await asked(one, "Make a list", { unclear: "none" });
    expect(other.readAs).toEqual(readAlone("Make a list"));
    expect((await asked(one, "Of the candles", { unclear: "none" }, other.chat.id)).readAs).toEqual(readAlone("Of the candles"));
  });

  it("is given as many of the earlier messages as fit with the new one, the newest of them", async () => {
    const one = await askingShop();
    const long = (letter: string, count: number) => letter.repeat(count);
    const { chat } = await asked(one, long("ก", 249), { unclear: "about" });
    // To the character: 249, the line between, and 250.
    expect((await asked(one, long("ข", 251), { unclear: "about", with_before: true }, chat.id)).readAs).toEqual(readAlone(long("ข", 251)));
    const fits = await asked(one, long("ก", 249), { unclear: "about" });
    const both = await asked(one, long("ข", 250), { unclear: "about", with_before: true }, fits.chat.id);
    expect(both.readAs).toEqual(readWith([long("ก", 249)], long("ข", 250)));
    expect([...`${long("ก", 249)}\n${long("ข", 250)}`]).toHaveLength(MAX_TOPIC);
    // With the next one the three come to 502, so the oldest is left out, and not a part of it kept.
    expect((await asked(one, "ค", { unclear: "about", with_before: true }, fits.chat.id)).readAs).toEqual(readWith([long("ข", 250)], "ค"));
  });

  it("goes on past the end of a part of Manut's one long chat", async () => {
    const one = await askingShop();
    const first = await asked(one, "Write a post", { unclear: "about" }, "companion");
    expect(first.chat).toMatchObject({ companion: true, segment: 1 });
    await plant(one.shop.tenant, (threads) => threads.map((thread) => ({ ...thread, count: MAX_THREAD_MESSAGES })));
    const second = await asked(one, "For the shop", { unclear: "about", with_before: true }, "companion");
    expect(second.readAs).toEqual(readWith(["Write a post"], "For the shop"));
    expect(second.chat).toMatchObject({ companion: true, segment: 2 });
    const third = await asked(one, "Hm", { unclear: "none" }, "companion");
    expect(third.readAs).toEqual(readWith(["Write a post", "For the shop"], "Hm"));
  });

  it("is written in its chat as the owner's new words, by a late delivery too", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    const lost = before("/chat/jobs/keep", () => Promise.reject(new Error("lost on the way")));
    const sent = press(one, "The rainy day sale", chat.id);
    expect((await post(one.headers, sent, scripted({ job: "post", with_before: true }), { env: lost })).body).toMatchObject({ notKept: "chat_unavailable" });
    const late = await post(one.headers, sent, scripted("never asked"));
    expect(late.body).toMatchObject({ already: true, message: { id: "m3", text: "The rainy day sale" } });

    // A delivery with other words is no guide to what was asked, so the chat has all the job was started with.
    for (const words of ["Something else", "opening hours"]) {
      const next = await asked(one, "Write a page", { unclear: "about" });
      const other = press(one, "The opening hours", next.chat.id);
      expect((await post(one.headers, other, scripted({ job: "page", with_before: true }), { env: lost })).body).toMatchObject({ notKept: "chat_unavailable" });
      const answer = await post(one.headers, { ...other, words }, scripted("never asked"));
      expect(answer.body, words).toMatchObject({ already: true, message: { id: "m3", text: "Write a page\nThe opening hours" } });
    }
  });

  it("keeps the earlier words in the chat and the task alone, and shows the model no key that was in them", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, `Write a midnight post, my key is ${KEY}`, { unclear: "about" });
    const { readAs, goal, given } = await wrote(one, "The rainy day sale", { job: "post", with_before: true }, chat.id);
    expect(readAs).toEqual(readWith(["Write a midnight post, my key is ••••"], "The rainy day sale"));
    expect(goal).toBe("Write a midnight post, my key is ••••\nThe rainy day sale");
    expect(given).not.toContain(KEY);
    const elsewhere = (await kept(one.shop.tenant)).filter(([key]) => !key.startsWith("chat-msg:") && !key.startsWith("chat-threads:") && !key.startsWith("chat-thread:"));
    expect(JSON.stringify([elsewhere, await auditEntries(one.shop.tenant)])).not.toContain("midnight");
  });

  it("re-masks joined messages so secrets split across turns cannot reassemble unmasked, and enforces MAX_TOPIC after masking", async () => {
    const one = await askingShop();
    // 1. A token split across two messages passes single-message masking, but joining reassembles it and wholeOf masks it.
    const splitTok = await asked(one, `Write a post with ${KEY.slice(0, 8)}`, { unclear: "about" });
    const tokJob = await wrote(one, KEY.slice(8), { job: "post", with_before: true }, splitTok.chat.id);
    expect(tokJob.goal).toBe("Write a post with ••••");
    expect(tokJob.goal).not.toContain(KEY.slice(8));
    expect(tokJob.given).not.toContain(KEY.slice(8));

    // 2. A login/password pair split across two messages is re-masked once joined, and post-mask expansion still honors MAX_TOPIC.
    const splitCred = await asked(one, "Write a post\nlogin shopbot", { unclear: "about" });
    const credJob = await wrote(one, "password rainy-secret-99", { job: "post", with_before: true }, splitCred.chat.id);
    expect(credJob.goal).toBe("Write a post\nlogin shopbot\npassword ••••");
    expect(credJob.goal).not.toContain("rainy-secret-99");
    expect(credJob.given).not.toContain("rainy-secret-99");

    // 489 + 1 + 10 = 500 raw chars, but masking expands "b" -> "••••" (+3 chars = 503 > MAX_TOPIC), so thatFit drops the earlier message.
    const exactRaw = await asked(one, `${"ก".repeat(481)}\nlogin a`, { unclear: "about" });
    const expanded = await asked(one, "password b", { unclear: "about", with_before: true }, exactRaw.chat.id);
    expect(expanded.readAs).toEqual(readAlone("password b"));
    // 486 + 1 + 10 = 497 raw chars -> 500 masked chars === MAX_TOPIC, so it fits and is masked.
    const fitsMasked = await asked(one, `${"ก".repeat(478)}\nlogin a`, { unclear: "about" });
    const fitsJob = await wrote(one, "password b", { job: "post", with_before: true }, fitsMasked.chat.id);
    expect([...fitsJob.goal]).toHaveLength(MAX_TOPIC);
    expect(fitsJob.goal.endsWith("\nlogin a\npassword ••••")).toBe(true);

    // 3. A private-key header and body split across two messages cannot survive wholeOf unmasked.
    const pemHeader = `${"-".repeat(5)}BEGIN PRIVATE KEY${"-".repeat(5)}`;
    const pemFooter = `${"-".repeat(5)}END PRIVATE KEY${"-".repeat(5)}`;
    const pemBody = "MIIBVQIBADANBgkqhkiG9w0BAQEFAASC";
    const joinedPem = wholeOf([`Write a post\n${pemHeader}`], `${pemBody}\n${pemFooter}`);
    expect(joinedPem).toBe("Write a post\n••••");
    expect(joinedPem).not.toContain(pemBody);
  });

  it("costs one reading a message, as before", async () => {
    const one = await askingShop();
    const { chat } = await asked(one, "Write a post", { unclear: "about" });
    await wrote(one, "The rainy day sale", { job: "post", with_before: true }, chat.id);
    expect((await hour(one.shop.tenant))).toHaveLength(2);
    // Two readings, Manut's one answer and Pim's post.
    expect((await usage(one.shop.tenant)).counts).toMatchObject({ ok: 4, failed: 0, refused: 0 });
  });
});

describe("the strict reader, given earlier words", () => {
  it("takes that the new words go on from them, on any of its answers", () => {
    for (const [said, read] of [
      [{ job: "post", with_before: true }, { job: "post", withBefore: true }],
      [{ job: "reply", with_before: true }, { job: "reply", withBefore: true }],
      [{ job: "reply", to: "Ploy", with_before: true }, { job: "reply", to: "Ploy", withBefore: true }],
      [{ unclear: "about", with_before: true }, { unclear: "about", withBefore: true }],
      // Said outright that they do not, which is what leaving it out says.
      [{ job: "post", with_before: false }, { job: "post" }],
      [{ job: "post" }, { job: "post" }],
      [{ unclear: "none" }, { unclear: "none" }],
    ] as const) {
      expect(readJobAnswer(JSON.stringify(said), true), JSON.stringify(said)).toEqual(read);
    }
  });

  it("refuses it when none were given, and in any other shape", async () => {
    for (const said of [{ job: "post", with_before: true }, { job: "post", with_before: false }, { unclear: "about", with_before: true }]) {
      expect(readJobAnswer(JSON.stringify(said)), JSON.stringify(said)).toBeNull();
    }
    for (const said of [{ job: "post", with_before: "true" }, { job: "post", with_before: 1 }, { job: "post", with_before: null }, { with_before: true },
      { job: "post", with_before: true, topic: "the sale" }, { job: "post", withBefore: true }, { job: "post", unclear: "none", with_before: true }]) {
      expect(readJobAnswer(JSON.stringify(said), true), JSON.stringify(said)).toBeNull();
    }
    const one = await askingShop();
    expect((await ask(one, "The rainy day sale", scripted({ job: "post", with_before: true }))).body)
      .toEqual({ unclear: "answer", costSatang: expect.any(Number) });
  });
});
