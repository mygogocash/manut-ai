// Item 341g: the phone reads the workspace, the rest. Replying to a task chat (the request's exact shape, what each answer
// comes to, a refusal keeping the words, an answer that never came said as unknown, a late answer dropped), what a feed post
// opens (read by kind alone, a place the host lacks is no tap) and older pages of the feed (merged by id, one at a time,
// a late page dropped after a workspace change, a failure keeping what is held, a named limit).
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cloudClient, feedOf, useWorkspaceReads, type CloudReply, type CloudRequest, type CloudWorkspace, type FeedWords } from "../src";
import { CloudChatPage, FeedCard } from "../src/cloud/CloudPages";
import { destinationOf, replyToTask } from "../src/cloud/reads";
import { FEED_HOLD_MAX } from "../src/cloud/useWorkspaceReads";
import { cloudReadsEn } from "../src/strings/cloudReads";
import { phoneStrings } from "./words";

const OWNER: CloudWorkspace = { id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
const OTHER: CloudWorkspace = { id: "t_2", name: "Khao Soi", ownerName: "Lek", role: "owner", you: "o-2", ready: true };
const iso = (n: number) => new Date(Date.UTC(2026, 11, 5, 3, 0, n)).toISOString();
const WORDS = Object.fromEntries(
  ["title", "empty", "failed", "retry", "loading", "kind.job.done", "kind.job.failed", "kind.routine.done", "kind.routine.failed", "kind.night.replied", "kind.team.paused_long", "kind.device.new", "kind.budget.near"].map((k) => [`mfeed.${k}`, `${k} {who}`]),
) as FeedWords;

function stand(handler: (r: CloudRequest) => CloudReply | Promise<CloudReply>) {
  const sent: CloudRequest[] = [];
  const client = cloudClient({ send: async (r) => (sent.push(r), handler(r)), forget: async () => true });
  return { client, sent };
}

const post = (n: number, opens: unknown = { task: "job-1" }) => ({ id: `u${n}`, kind: "job.done", member: "nam", at: iso(n), opens, params: {} });

describe("replying to a task chat", () => {
  it("sends exactly { shop, thread, text } to the web messages route", async () => {
    const { client, sent } = stand(() => ({ status: 200, body: {} }));
    await client.chatSend("t_1", "cht-1", "Hello");
    expect(sent).toEqual([{ method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_1", thread: "cht-1", text: "Hello" } }]);
  });

  it("reads the two messages the server wrote and the chat they belong to", async () => {
    const { client } = stand(() => ({
      status: 200,
      body: { thread: { id: "cht-1" }, message: { id: "m3", from: "owner", text: "Hi", at: iso(1) }, answer: { id: "m4", from: "buddy", text: "Done", at: iso(2) } },
    }));
    const read = await replyToTask(client, "t_1", "cht-1", "Hi");
    expect(read).toMatchObject({ ok: true, thread: "cht-1" });
    expect(read.ok && read.written.map((m) => m.id)).toEqual(["m3", "m4"]);
  });

  it.each([
    [404, "thread_not_found", "thread_gone"],
    [409, "thread_full", "thread_full"],
    [403, "owner_only", "owner_only"],
    [403, "feature_disabled", "switched_off"],
    [401, "signed_out", "signed_out"],
    [401, "unauthorized", "session_ended"],
    [400, "text_too_long", "too_long"],
    [503, "x", "unavailable"],
  ])("says a %i %s as %s, a refusal that wrote nothing", async (status, error, why) => {
    const { client } = stand(() => ({ status, body: { error } }));
    expect(await replyToTask(client, "t_1", "cht-1", "Hi")).toEqual({ ok: false, kind: "refused", why });
  });

  it("says a 503 chat_unavailable as unknown, since the commit may have stored both messages", async () => {
    const { client } = stand(() => ({ status: 503, body: { error: "chat_unavailable" } }));
    expect(await replyToTask(client, "t_1", "cht-1", "Hi")).toEqual({ ok: false, kind: "unknown" });
  });

  it.each([[null], [[]], ["ok"], [7]])("takes a 200 whose body is %j as written with nothing trusted", async (body) => {
    const { client } = stand(() => ({ status: 200, body }));
    expect(await replyToTask(client, "t_1", "cht-1", "Hi")).toEqual({ ok: true, written: [], thread: "" });
  });

  it("says an answer that never came as unknown, never as refused, and sends nothing a second time", async () => {
    const { client, sent } = stand(() => ({ error: "offline" }));
    expect(await replyToTask(client, "t_1", "cht-1", "Hi")).toEqual({ ok: false, kind: "unknown" });
    expect(sent).toHaveLength(1);
  });
});

const GOOD_THREAD = (r: CloudRequest): CloudReply => {
  if (r.method === "GET") return { status: 200, body: { thread: { id: "cht-1" }, messages: [{ id: "m1", from: "owner", text: "First", at: iso(0) }], next: null } };
  return {
    status: 200,
    body: { thread: { id: "cht-1" }, message: { id: "m2", from: "owner", text: "Second", at: iso(1) }, answer: { id: "m3", from: "buddy", text: "Reply", at: iso(2) } },
  };
};

function chat(client: ReturnType<typeof cloudClient>, workspace = OWNER, ended = () => undefined) {
  return (
    <CloudChatPage client={client} workspace={workspace} thread="cht-1" title="Orders" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={Date.UTC(2026, 11, 5, 4)} offline={null} keepWords={{ you: "You", manut: "Manut" }} reason="r" ended={ended} />
  );
}
const type = async (words: string) => {
  fireEvent.change(await screen.findByLabelText(cloudReadsEn.replyLabel), { target: { value: words } });
  fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
};

describe("the task chat's box", () => {
  it("appends what the server wrote and clears the box", async () => {
    const { client, sent } = stand(GOOD_THREAD);
    render(chat(client));
    await type("Second");
    expect(await screen.findByText("Reply")).toBeTruthy();
    expect(screen.getByText("Second")).toBeTruthy();
    expect(sent.filter((r) => r.method === "POST")).toHaveLength(1);
    expect((screen.getByLabelText(cloudReadsEn.replyLabel) as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the words and says why when the server refused", async () => {
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : { status: 409, body: { error: "thread_full" } }));
    render(chat(client));
    await type("Second");
    expect((await screen.findByTestId("cloud-reply-error")).textContent).toBe(cloudReadsEn.sendFailed("thread_full"));
    expect((screen.getByLabelText(cloudReadsEn.replyLabel) as HTMLTextAreaElement).value).toBe("Second");
  });

  it("says it could not confirm, not that nothing was sent, when no answer came", async () => {
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : { error: "offline" }));
    render(chat(client));
    await type("Second");
    expect((await screen.findByTestId("cloud-reply-error")).textContent).toBe(cloudReadsEn.replyUnknown);
    expect((screen.getByLabelText(cloudReadsEn.replyLabel) as HTMLTextAreaElement).value).toBe("Second");
  });

  it("reads the chat again after an unknown reply, keeping the box, the draft and the notice, and Send locked until then", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((go) => (release = go));
    let gets = 0;
    const { client } = stand(async (r) => {
      if (r.method === "POST") return { error: "offline" };
      gets += 1;
      if (gets === 2) await gate;
      return GOOD_THREAD(r);
    });
    render(chat(client));
    await type("Second");
    const box = screen.getByLabelText(cloudReadsEn.replyLabel) as HTMLTextAreaElement;
    await waitFor(() => expect(gets).toBe(2));
    // A newer draft typed while the read is pending is kept, and the box is never unmounted.
    fireEvent.change(box, { target: { value: "Third" } });
    expect((screen.getByLabelText(cloudReadsEn.send) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => release());
    await waitFor(() => expect((screen.getByLabelText(cloudReadsEn.send) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByLabelText(cloudReadsEn.replyLabel)).toBe(box);
    expect(box.value).toBe("Third");
    expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.replyUnknown);
  });

  it("keeps the box and the notice when the read after an unknown reply fails", async () => {
    let gets = 0;
    const { client } = stand((r) => {
      if (r.method === "POST") return { error: "offline" };
      gets += 1;
      return gets === 1 ? GOOD_THREAD(r) : { status: 503, body: {} };
    });
    render(chat(client));
    await type("Second");
    await waitFor(() => expect(gets).toBe(2));
    await waitFor(() => expect((screen.getByLabelText(cloudReadsEn.send) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.replyUnknown);
    expect(screen.getByLabelText(cloudReadsEn.replyLabel)).toBeTruthy();
  });

  it("reads the chat again after a 200 with an unreadable body", async () => {
    let gets = 0;
    const { client } = stand((r) => {
      if (r.method === "POST") return { status: 200, body: null };
      gets += 1;
      return gets === 1 ? GOOD_THREAD(r) : { status: 200, body: { thread: { id: "cht-1" }, messages: [{ id: "m1", from: "owner", text: "First", at: iso(0) }, { id: "m2", from: "owner", text: "Second", at: iso(1) }], next: null } };
    });
    render(chat(client));
    await type("Second");
    expect(await screen.findByText("Second")).toBeTruthy();
    expect(gets).toBe(2);
  });

  it("moves focus off Send before the box locks it, and limits the words to what the API takes", async () => {
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : new Promise<CloudReply>(() => undefined)));
    render(chat(client));
    const box = (await screen.findByLabelText(cloudReadsEn.replyLabel)) as HTMLTextAreaElement;
    expect(box.maxLength).toBe(8000);
    fireEvent.change(box, { target: { value: "Second" } });
    const send = screen.getByLabelText(cloudReadsEn.send) as HTMLButtonElement;
    send.focus();
    fireEvent.submit(send.form!);
    await waitFor(() => expect(send.disabled).toBe(true));
    expect(document.activeElement).toBe(box);
  });

  it("asks the account to check the session when the reply finds it over", async () => {
    let ended = 0;
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : { status: 401, body: { error: "unauthorized" } }));
    render(chat(client, OWNER, () => void (ended += 1)));
    await type("Second");
    await screen.findByTestId("cloud-reply-error");
    expect(ended).toBe(1);
  });

  it("drops an answer that arrives after the workspace changed", async () => {
    let release: () => void = () => undefined;
    const late = new Promise<void>((go) => (release = go));
    const { client } = stand(async (r) => {
      if (r.method === "POST") await late;
      return GOOD_THREAD(r);
    });
    const view = render(chat(client));
    await type("Second");
    // The other workspace's reads of the same chat id start; the first workspace's reply then answers last.
    view.rerender(chat(client, OTHER));
    await act(async () => release());
    await waitFor(() => expect(screen.queryByText("Reply")).toBeNull());
    expect(screen.queryByText("Second")).toBeNull();
  });

  it("shows no box to a helper", async () => {
    const { client } = stand(GOOD_THREAD);
    render(chat(client, { ...OWNER, role: "helper" }));
    await screen.findByText("First");
    expect(screen.queryByLabelText(cloudReadsEn.replyLabel)).toBeNull();
  });
});

describe("what a feed post opens", () => {
  it("is read by kind alone, keeping no id, and anything else is none", () => {
    const read = feedOf({ posts: [post(1, { task: "job-1" }), post(2, { routine: "r-1" }), post(3, { page: "budget" }), post(4, { page: "nope" }), post(5, { task: "a", routine: "b" }), post(6, "x")], next: null });
    expect(read?.posts.map((p) => p.opens)).toEqual(["task", "routine", "budget", null, null, null]);
    expect(JSON.stringify(read)).not.toContain("job-1");
  });

  it("goes to Manut for a job, More for a routine and Settings for a page only where the host has Settings", () => {
    expect(destinationOf("task", { settings: false })).toBe("manut");
    expect(destinationOf("routine", { settings: false })).toBe("more");
    expect(destinationOf("team", { settings: true })).toBe("settings");
    expect(destinationOf("team", { settings: false })).toBeNull();
    expect(destinationOf(null, { settings: true })).toBeNull();
  });

  it("makes a post a button only where it has a place, and taps through to it", () => {
    const posts = feedOf({ posts: [post(1, { task: "j" }), post(2, { page: "people" })], next: null })!.posts;
    const seen: string[] = [];
    render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={phoneStrings()} now={Date.UTC(2026, 11, 5, 4)} retry={() => undefined} open={{ has: { settings: false }, go: (p) => seen.push(p) }} />);
    const buttons = screen.getAllByTestId("feed-open");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(seen).toEqual(["manut"]);
  });
});

function feedReads(handler: (r: CloudRequest) => CloudReply | Promise<CloudReply>, workspace: CloudWorkspace) {
  const { client, sent } = stand(handler);
  const view = renderHook(({ ws }) => useWorkspaceReads({ client, workspace: ws, ended: () => undefined, offline: null, keepWords: { you: "You", manut: "Manut" }, feedWords: WORDS, reason: "r" }), { initialProps: { ws: workspace } });
  return { ...view, sent };
}
const feedRoute = (pages: Record<string, { posts: unknown[]; next: string | null }>) => (r: CloudRequest): CloudReply =>
  r.path === "/v1/web/feed" ? { status: 200, body: pages[r.query?.before ?? ""] ?? { posts: [], next: null } } : { status: 200, body: { threads: [], approvals: [], current: null, earlier: [], posts: [], next: null } };

describe("older pages of the feed", () => {
  it("reads the page after the cursor, adds only posts not held, and ends when the API does", async () => {
    const { result, sent } = feedReads(feedRoute({ "": { posts: [post(3), post(2)], next: "u2" }, u2: { posts: [post(2), post(1)], next: null } }), OWNER);
    await waitFor(() => expect(result.current.feed.state).toBe("ok"));
    expect(result.current.feedNext).toBe("u2");
    await act(async () => result.current.readEarlierFeed());
    expect(result.current.feed.state === "ok" && result.current.feed.value.map((p) => p.id)).toEqual(["u3", "u2", "u1"]);
    expect(result.current.feedNext).toBeNull();
    expect(sent.filter((r) => r.path === "/v1/web/feed").map((r) => r.query)).toEqual([{ shop: "t_1" }, { shop: "t_1", before: "u2" }]);
  });

  it("keeps the posts and the cursor when a page fails, so the same page is asked again", async () => {
    let fail = true;
    const routes = feedRoute({ "": { posts: [post(2)], next: "u2" }, u2: { posts: [post(1)], next: null } });
    const { result } = feedReads((r) => (fail && r.query?.before ? { status: 503, body: {} } : routes(r)), OWNER);
    await waitFor(() => expect(result.current.feedNext).toBe("u2"));
    await act(async () => result.current.readEarlierFeed());
    expect(result.current.feedMore).toBe("failed");
    expect(result.current.feedNext).toBe("u2");
    expect(result.current.feed.state === "ok" && result.current.feed.value).toHaveLength(1);
    fail = false;
    await act(async () => result.current.readEarlierFeed());
    expect(result.current.feed.state === "ok" && result.current.feed.value).toHaveLength(2);
  });

  it("does not run two page reads together", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((go) => (release = go));
    const routes = feedRoute({ "": { posts: [post(2)], next: "u2" }, u2: { posts: [post(1)], next: null } });
    const { result, sent } = feedReads(async (r) => {
      if (r.query?.before) await gate;
      return routes(r);
    }, OWNER);
    await waitFor(() => expect(result.current.feedNext).toBe("u2"));
    await act(async () => {
      void result.current.readEarlierFeed();
    });
    await act(async () => result.current.readEarlierFeed());
    expect(sent.filter((r) => r.query?.before)).toHaveLength(1);
    await act(async () => release());
    await waitFor(() => expect(result.current.feedMore).toBe("idle"));
  });

  it("drops a page that answers after the workspace changed", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((go) => (release = go));
    const routes = feedRoute({ "": { posts: [post(2)], next: "u2" }, u2: { posts: [post(1)], next: null } });
    const { result, rerender } = feedReads(async (r) => {
      if (r.query?.before) await gate;
      return routes(r);
    }, OWNER);
    await waitFor(() => expect(result.current.feedNext).toBe("u2"));
    await act(async () => {
      void result.current.readEarlierFeed();
    });
    rerender({ ws: OTHER });
    await waitFor(() => expect(result.current.feed.state).toBe("ok"));
    await act(async () => release());
    // Only the other workspace's own first page is on screen; the first workspace's older page was never added to it.
    expect(result.current.feed.state === "ok" && result.current.feed.value.map((p) => p.id)).toEqual(["u2"]);
    expect(result.current.feedMore).toBe("idle");
  });

  it(`holds at most ${FEED_HOLD_MAX} posts and offers no more past them`, async () => {
    const first = Array.from({ length: FEED_HOLD_MAX - 1 }, (_, i) => post(1000 - i));
    const { result } = feedReads(feedRoute({ "": { posts: first, next: "c" }, c: { posts: [post(1), post(2), post(3)], next: "d" } }), OWNER);
    await waitFor(() => expect(result.current.feedNext).toBe("c"));
    await act(async () => result.current.readEarlierFeed());
    expect(result.current.feed.state === "ok" && result.current.feed.value).toHaveLength(FEED_HOLD_MAX);
    expect(result.current.feedNext).toBeNull();
  });

  it("keeps Show earlier updates when the page held no post but the API has a cursor", () => {
    render(<FeedCard feed={{ state: "ok", value: [] }} words={WORDS} w={cloudReadsEn} s={phoneStrings()} now={Date.UTC(2026, 11, 5, 4)} retry={() => undefined} more={{ next: "u1", state: "idle", read: () => undefined }} />);
    expect(screen.getByTestId("feed-more")).toBeTruthy();
    expect(screen.queryByText(WORDS["mfeed.empty"])).toBeNull();
  });

  it("shows more of what is held first, and reads a page only when all of it is shown", () => {
    const posts = feedOf({ posts: Array.from({ length: 7 }, (_, i) => post(i + 1)), next: "u1" })!.posts;
    let reads = 0;
    render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={phoneStrings()} now={Date.UTC(2026, 11, 5, 4)} retry={() => undefined} more={{ next: "u1", state: "idle", read: () => void (reads += 1) }} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByTestId("feed-more"));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(reads).toBe(0);
    fireEvent.click(screen.getByTestId("feed-more"));
    expect(reads).toBe(1);
  });
});
