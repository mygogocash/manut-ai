// Item 341g: the phone reads the workspace, the rest. Replying to a task chat (the request's exact shape, what each answer
// comes to, a refusal keeping the words, an answer that never came said as unknown, a late answer dropped), what a feed post
// opens (read by kind alone, a place the host lacks is no tap) and older pages of the feed (merged by id, one at a time,
// a late page dropped after a workspace change, a failure keeping what is held, a named limit).
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cloudClient, feedOf, type CloudReply, type CloudRequest, type CloudWorkspace, type FeedWords } from "../src";
import { CloudChatPage, FeedCard } from "../src/cloud/CloudPages";
import { offlineErasing, type OfflineStore } from "../src/offline/model";
import { destinationOf, replyToTask, type TaskReplyRefusal } from "../src/cloud/reads";
import { cloudReadsEn } from "../src/strings/cloudReads";
import { phoneStrings } from "./words";

const OWNER: CloudWorkspace = { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true };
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

  const refusalCases: readonly [number, string, TaskReplyRefusal][] = [
    [404, "thread_not_found", "thread_gone"],
    [409, "thread_full", "thread_full"],
    [409, "chats_full", "chats_full"],
    [409, "chat_files_full", "chat_files_full"],
    [409, "another", "unavailable"],
    [403, "owner_only", "owner_only"],
    [403, "feature_disabled", "switched_off"],
    [401, "signed_out", "signed_out"],
    [401, "unauthorized", "session_ended"],
    [400, "text_too_long", "too_long"],
    [503, "x", "unavailable"],
  ];

  it.each(refusalCases)("says a %i %s as %s, a refusal that wrote nothing", async (status, error, why) => {
    const { client } = stand(() => ({ status, body: { error } }));
    expect(await replyToTask(client, "t_1", "cht-1", "Hi")).toEqual({ ok: false, kind: "refused", why });
    expect(cloudReadsEn.sendFailed(why).trim()).not.toBe("");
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
    expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
  });

  it("keeps the words and says why when the server refused", async () => {
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : { status: 409, body: { error: "thread_full" } }));
    render(chat(client));
    await type("Second");
    expect((await screen.findByTestId("cloud-reply-error")).textContent).toBe(cloudReadsEn.sendFailed("thread_full"));
    expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("Second");
  });

  it("says it could not confirm, not that nothing was sent, when no answer came", async () => {
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : { error: "offline" }));
    render(chat(client));
    await type("Second");
    expect((await screen.findByTestId("cloud-reply-error")).textContent).toBe(cloudReadsEn.replyUnknown);
    expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("Second");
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
    const box = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    await waitFor(() => expect(gets).toBe(2));
    // A newer draft typed while the read is pending is kept, and the box is never unmounted.
    fireEvent.change(box, { target: { value: "Third" } });
    expect(screen.getByLabelText<HTMLButtonElement>(cloudReadsEn.send).disabled).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.getByLabelText<HTMLButtonElement>(cloudReadsEn.send).disabled).toBe(false));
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
    await waitFor(() => expect(screen.getByLabelText<HTMLButtonElement>(cloudReadsEn.send).disabled).toBe(false));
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
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(box.maxLength).toBe(8000);
    fireEvent.change(box, { target: { value: "Second" } });
    const send = screen.getByLabelText<HTMLButtonElement>(cloudReadsEn.send);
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

describe("showing more of the posts held", () => {
  it("shows five more of what is held at each press, and none when all are shown", () => {
    const posts = feedOf({ posts: Array.from({ length: 7 }, (_, i) => post(i + 1)), next: null })!.posts;
    render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={phoneStrings()} now={Date.UTC(2026, 11, 5, 4)} retry={() => undefined} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByTestId("feed-more"));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.queryByTestId("feed-more")).toBeNull();
  });
});

describe("focus when the posts are revealed (CodeRabbit on #705)", () => {
  const feedCard = (n: number) => {
    const posts = feedOf({ posts: Array.from({ length: n }, (_, i) => post(i + 1)), next: null })!.posts;
    render(<FeedCard feed={{ state: "ok", value: posts }} words={WORDS} w={cloudReadsEn} s={phoneStrings()} now={Date.UTC(2026, 11, 5, 4)} retry={() => undefined} />);
  };

  it("moves focus to the feed's heading when the last reveal removes the button", () => {
    feedCard(7);
    const more = screen.getByTestId("feed-more");
    more.focus();
    fireEvent.click(more);
    expect(screen.queryByTestId("feed-more")).toBeNull();
    expect(document.activeElement).toBe(document.getElementById("pf-feed-title"));
  });

  it("leaves focus on the button while more is still held", () => {
    feedCard(12);
    const more = screen.getByTestId("feed-more");
    more.focus();
    fireEvent.click(more);
    expect(screen.getByTestId("feed-more")).toBe(more);
    expect(document.activeElement).toBe(more);
  });
});

describe("a reply that lands while the copy is being erased (CodeRabbit on #705)", () => {
  it("is kept nowhere, since the erase began after the request did", async () => {
    const puts: unknown[] = [];
    const store: OfflineStore = {
      status: async () => ({ ok: true, value: { on: true, bytes: 0 } }),
      turnOn: async () => ({ ok: false, why: "off" }),
      turnOff: async () => ({ ok: false, why: "off" }),
      clear: async () => ({ ok: false, why: "off" }),
      put: async (...args: unknown[]) => (puts.push(args), { ok: true, value: { on: true, bytes: 1 } }),
      read: async () => ({ ok: true, value: null }),
    } as unknown as OfflineStore;
    let release: (r: CloudReply) => void = () => undefined;
    const { client } = stand((r) => (r.method === "GET" ? GOOD_THREAD(r) : new Promise<CloudReply>((resolve) => (release = resolve))));
    render(<CloudChatPage client={client} workspace={OWNER} thread="cht-1" title="Orders" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={Date.UTC(2026, 11, 5, 4)} offline={store} keepWords={{ you: "You", manut: "Manut" }} reason="r" ended={() => undefined} />);
    await type("Second");
    await waitFor(() => expect(puts).toHaveLength(1));
    offlineErasing(store);
    await act(async () => release(GOOD_THREAD({ method: "POST", path: "/v1/web/chat/messages" })));
    await waitFor(() => expect(screen.getByText("Reply")).toBeTruthy());
    expect(puts).toHaveLength(1);
  });
});
