// The workspace's reads on the shared cloud client (item 341e, src/cloud/client.ts and reads.ts), over a stand-in
// transport: each call's request exactly (its path, its query only on a GET, its body), the answers read field by field
// (a companion segment left out of the chats, a kind of update this build cannot say left out, only the counts a sentence
// says kept), which answers end the session, and the lifted conversation rules paging through the client.
import { describe, expect, it } from "vitest";
import {
  cloudClient,
  companionApi,
  endsSession,
  feedOf,
  feedSentence,
  offlineReadOf,
  openCompanion,
  readAnswer,
  taskThreadsOf,
  threadPageOf,
  workspaceOf,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type FeedWords,
} from "../src";

function stand(answer: (r: CloudRequest) => CloudReply = () => ({ status: 200, body: {} })) {
  const sent: CloudRequest[] = [];
  const client = cloudClient({ send: async (r) => (sent.push(r), answer(r)), forget: async () => true });
  return { client, sent };
}

const WORDS: FeedWords = {
  "mfeed.title": "Updates",
  "mfeed.empty": "All caught up.",
  "mfeed.failed": "Couldn't load updates",
  "mfeed.retry": "Try again",
  "mfeed.loading": "Loading updates",
  "mfeed.kind.job.done": "{who} finished a job.",
  "mfeed.kind.job.failed": "{who} could not finish a job.",
  "mfeed.kind.routine.done": "{who} ran a routine.",
  "mfeed.kind.routine.failed": "{who}'s routine did not finish.",
  "mfeed.kind.night.replied": "{who} answered {count} order questions overnight.",
  "mfeed.kind.team.paused_long": "Everyone has been paused for {hours} hours.",
  "mfeed.kind.device.new": "New sign-in.",
  "mfeed.kind.budget.near": "{percent}% of this month's AI budget is used.",
  "mfeed.kind.summary.skipped": "Skipped today's summary: the AI budget is used up.",
};

describe("the client's workspace reads", () => {
  it("send exactly the web routes /app/ calls, a query only on a GET", async () => {
    const { client, sent } = stand();
    await client.threads("t_1");
    await client.thread("t_1", "cht-1", { before: "m9", limit: 30 });
    await client.thread("t_1", "cht-1");
    await client.companion("t_1");
    await client.companionSend("t_1", "Hello");
    await client.feed("t_1");
    await client.feed("t_1", "u9");
    expect(sent).toEqual([
      { method: "GET", path: "/v1/web/chat/threads", query: { shop: "t_1" } },
      { method: "GET", path: "/v1/web/chat/threads/cht-1", query: { shop: "t_1", before: "m9", limit: "30" } },
      { method: "GET", path: "/v1/web/chat/threads/cht-1", query: { shop: "t_1" } },
      { method: "GET", path: "/v1/web/chat/companion", query: { shop: "t_1" } },
      { method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_1", thread: "companion", text: "Hello" } },
      { method: "GET", path: "/v1/web/feed", query: { shop: "t_1" } },
      { method: "GET", path: "/v1/web/feed", query: { shop: "t_1", before: "u9" } },
    ]);
  });

  it("escape an id into its path, so an id can never step outside the route", async () => {
    const { client, sent } = stand();
    await client.thread("t_1", "../admin");
    expect(sent[0]!.path).toBe("/v1/web/chat/threads/..%2Fadmin");
  });
});

describe("reading the answers", () => {
  it("lists the task chats newest first, leaving out the companion's segments and anything not whole", () => {
    const threads = taskThreadsOf({
      threads: [
        { id: "cht-1", title: "Older", createdAt: "2026-12-05T01:00:00Z", updatedAt: "2026-12-05T01:30:00Z" },
        { id: "cmp-1", title: "Companion", updatedAt: "2026-12-05T03:00:00Z", companion: true },
        { id: "cht-2", title: "Newer", createdAt: "2026-12-05T02:00:00Z", updatedAt: "2026-12-05T02:30:00Z" },
        { id: "cht-2", title: "Twice", updatedAt: "2026-12-05T02:30:00Z" },
        { id: "", title: "No id", updatedAt: "2026-12-05T02:30:00Z" },
        { id: "cht-3", title: "No time" },
      ],
    });
    expect(threads?.map((t) => t.id)).toEqual(["cht-2", "cht-1"]);
    expect(taskThreadsOf({})).toBeNull();
  });

  it("reads a page of messages and where the page before starts", () => {
    expect(threadPageOf({ messages: [{ id: "m1", from: "owner", text: "Hi", at: "2026-12-05T01:00:00Z" }, { id: "m2", from: "stranger", text: "?" }], next: "m1" }))
      .toEqual({ messages: [{ id: "m1", from: "owner", text: "Hi", at: Date.parse("2026-12-05T01:00:00Z") }], next: "m1" });
  });

  it("keeps a post's counts and nothing else of its params, and says it in the desktop's words", () => {
    const feed = feedOf({
      posts: [
        { id: "u2", kind: "night.replied", member: "pim", at: "2026-12-05T02:00:00Z", opens: { routine: "r1" }, params: { count: 3, routineId: "r1" } },
        { id: "u1", kind: "made.up", member: "nam", at: "2026-12-05T01:00:00Z", params: {} },
        { id: "u0", kind: "job.done", member: "someone", at: "2026-12-05T01:00:00Z", params: {} },
      ],
      next: null,
    });
    expect(feed?.posts).toEqual([{ id: "u2", kind: "night.replied", member: "pim", at: Date.parse("2026-12-05T02:00:00Z"), count: 3, hours: null, percent: null, opens: "routine", text: null }]);
    expect(feedSentence(WORDS, feed!.posts[0]!)).toBe("Pim answered 3 order questions overnight.");
  });

  it("reads night morning-note counts for quiet nights, waiting replies, and failed sends", () => {
    const feed = feedOf({
      posts: [
        { id: "n1", kind: "night.replied", member: "nam", at: "2026-12-05T01:00:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 0 } },
        { id: "n2", kind: "night.replied", member: "nam", at: "2026-12-05T01:01:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 2, waiting: 1 } },
        { id: "n3", kind: "night.replied", member: "nam", at: "2026-12-05T01:02:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 2, waiting: 3 } },
        { id: "n4", kind: "night.replied", member: "nam", at: "2026-12-05T01:03:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 0, waiting: 1 } },
        { id: "n5", kind: "night.replied", member: "nam", at: "2026-12-05T01:04:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 0, failed: 1, waiting: -2 } },
        { id: "n6", kind: "night.replied", member: "nam", at: "2026-12-05T01:05:00Z", opens: { routine: "r1" }, params: { routineId: "r1", count: 2, waiting: 1, failed: 2 } },
      ],
      next: null,
    });
    expect(feed?.posts.map((p) => feedSentence(WORDS, p))).toEqual([
      "Nobody wrote last night.",
      "Answered 2 last night. 1 is waiting for you.",
      "Answered 2 last night. 3 are waiting for you.",
      "1 is waiting for you from last night.",
      "1 reply couldn't be confirmed last night. Open to check.",
      "Answered 2 last night. 1 is waiting for you. 2 replies couldn't be confirmed last night. Open to check.",
    ]);
  });

  it("ends the session on any 401 and a 403 that is not the route's owner-only rule", () => {
    expect(endsSession({ status: 401, body: { error: "signed_out" } })).toBe(true);
    expect(endsSession({ status: 403, body: { error: "removed" } })).toBe(true);
    expect(endsSession({ status: 403, body: { error: "owner_only" } })).toBe(false);
    expect(endsSession({ status: 503, body: {} })).toBe(false);
    expect(readAnswer({ ok: true, value: { status: 401, body: {} } }, () => 1)).toEqual({ ok: false, why: "ended" });
    expect(readAnswer({ ok: true, value: { status: 403, body: { error: "owner_only" } } }, () => 1)).toEqual({ ok: false, why: "owner_only" });
    expect(readAnswer({ ok: false, refusal: { kind: "offline" } }, () => 1)).toEqual({ ok: false, why: "offline" });
    expect(readAnswer({ ok: true, value: { status: 200, body: { x: 1 } } }, () => null)).toEqual({ ok: false, why: "failed" });
  });

  it("reads the workspace the person owns first, else the first that is ready", () => {
    const ws = (id: string, role: CloudWorkspace["role"], ready = true): CloudWorkspace => ({ id, name: id, ownerName: "Fon", role, you: "p", ready });
    expect(workspaceOf([ws("a", "helper"), ws("b", "owner", false), ws("c", "owner")])?.id).toBe("c");
    expect(workspaceOf([ws("a", "helper"), ws("b", "owner", false)])?.id).toBe("a");
    expect(workspaceOf([ws("b", "owner", false)])).toBeNull();
  });

  it("keeps offline only the fields the offline page draws", () => {
    const read = offlineReadOf({ you: "You", manut: "Manut" }, {
      threads: [Object.assign({ id: "cht-1", title: "Rice", at: 5 }, { messageCount: 9 })],
      companion: [{ key: "cmp-1/m1", from: "buddy", text: "Hello", at: 7 }],
    });
    expect(read).toEqual({
      threads: [{ id: "cht-1", title: "Rice", at: 5 }, { id: "companion", title: "Manut", at: 7 }],
      messages: [{ id: "companion/cmp-1/m1", thread: "companion", from: "Manut", text: "Hello", at: 7 }],
      feed: [],
    });
  });
});

describe("the lifted conversation rules over the client", () => {
  it("open the conversation through the cloud client, and say no network as offline", async () => {
    const { client, sent } = stand((r) =>
      r.path === "/v1/web/chat/companion"
        ? { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } }
        : { status: 200, body: { messages: [{ id: "m1", from: "owner", text: "Hi", at: "2026-12-05T01:00:00Z" }], next: null } },
    );
    const read = await openCompanion(companionApi(client), "t_1");
    expect(read.ok && read.value.messages.map((m) => m.text)).toEqual(["Hi"]);
    expect(sent.map((r) => r.path)).toEqual(["/v1/web/chat/companion", "/v1/web/chat/threads/cmp-1"]);
    const offline = cloudClient({ send: async () => ({ error: "offline" }), forget: async () => true });
    expect(await openCompanion(companionApi(offline), "t_1")).toEqual({ ok: false, why: "offline" });
  });
});
