// The in-process runtime answers the protocol the way the screens expect: staged team, scripted turns, asks that
// settle once. The last test runs the real store on it, which is the claim this whole seam exists for: the app
// starts and can be used with no bridge, no Hermes and no other process.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeEvent } from "../../lib/protocol";
import { createStore, selectAsks, selectSidebarBots } from "../../state/store";
import { MockHost, MockRuntime } from "./index";
import { BOT_SEED } from "./seed";
import { OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

/** A fresh runtime with its own clock, connected, and every event it sends. */
async function open(host = new MockHost({ now: () => T0 })) {
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  return { rt, host, events, names: () => events.map((e) => e.event) };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the in-process runtime", () => {
  it("opens without dialling anything and refuses requests while closed", async () => {
    const rt = new MockRuntime(new MockHost());
    const seen: string[] = [];
    rt.onStatus((s) => seen.push(s));
    await expect(rt.request("hello")).rejects.toMatchObject({ code: "disconnected" });
    await rt.connect();
    expect(rt.status).toBe("open");
    expect(seen).toEqual(["connecting", "open"]);
    expect(await rt.request("hello")).toMatchObject({ bridge: "mock" });
    rt.close();
    expect(rt.status).toBe("closed");
    await expect(rt.request("bots.list")).rejects.toMatchObject({ code: "disconnected" });
  });

  it("has none of the optional feature groups but the models it names and a chat with each member, and still answers their reads", async () => {
    const { rt } = await open();
    expect(rt.kind).toBe("mock");
    expect(rt.capabilities).toEqual({ elsewhere: false, automations: false, plugins: false, restart: false, accounts: false, models: true, rename: true, memberChats: true, chatJobs: false, threadFiles: true });
    // it names models for a member, which is what the chat box's model menu lists
    expect((await rt.request("models.options", { bot: "buddy" })).providers.length).toBeGreaterThan(0);
    // Automations lists the very routines Customize does (QA of 7 Dec), and pausing one there pauses it here.
    const routines = (await rt.request("routine.list", {})).routines;
    expect(routines.length).toBeGreaterThan(0);
    const listed = (await rt.request("automations.list", {})).automations;
    expect(listed.map((a) => a.name)).toEqual(routines.map((r) => r.name));
    await rt.request("automations.pause", { bot: "buddy", job: routines[0].id });
    expect((await rt.request("automations.list", {})).automations[0].paused).toBe(true);
    expect((await rt.request("routine.list", {})).routines[0].enabled).toBe(false);
    expect(await rt.request("elsewhere.list", { bot: "buddy" })).toEqual({ sessions: [] });
    expect(await rt.request("plugins.list", { bot: "buddy" })).toEqual({ plugins: [] });
    expect(await rt.request("accounts.list", {})).toEqual({ groups: [] });
    expect(await rt.request("usage.read", {})).toEqual({ providers: [] });
    await expect(rt.request("automations.add", { bot: "buddy", name: "n", schedule: "30m", prompt: "p" })).rejects.toMatchObject({ code: "unsupported" });
    await expect((rt.request.bind(rt) as unknown as (op: string) => Promise<unknown>)("no.such.op")).rejects.toMatchObject({ code: "unknown_op" });
  });

  it("lists Manut first as the default, then the team, each with a chat that opens", async () => {
    const { rt } = await open();
    const { bots } = await rt.request("bots.list", {});
    expect(bots.map((b) => b.name)).toEqual(BOT_SEED.map((b) => b.name));
    expect(bots[0]).toMatchObject({ name: "buddy", display_name: "Manut", is_default: true, status: "online", running: false });
    for (const b of bots) {
      const chat = await rt.request("chat.open", { bot: b.name });
      expect(chat).toMatchObject({ session_id: `main-${b.name}`, running: false, model: b.model, provider: b.provider });
    }
    await expect(rt.request("chat.open", { bot: "nobody" })).rejects.toMatchObject({ code: "unknown_bot" });
  });

  it("plays a whole turn for a member's message: status, tools, streamed text, the answer, the end", async () => {
    const { rt, names, events } = await open();
    await rt.request("chat.send", { bot: "nam", text: "what needs me today?" });
    expect(names()).toEqual(["bot.status", "turn.start"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(names()).toEqual([
      "bot.status", "turn.start", "status", "thinking", "tool.start", "tool.end", "tool.start", "tool.end", "thinking",
      "delta", "delta", "delta", "message", "turn.end", "bot.status",
    ]);
    const answer = events.find((e) => e.event === "message");
    const streamed = events.filter((e) => e.event === "delta").map((e) => (e.event === "delta" ? e.text : "")).join("");
    expect(answer?.event === "message" && answer.text).toBe(streamed);
    expect(events.at(-2)).toMatchObject({ event: "turn.end", outcome: "done" });
    // the chat now holds both sides
    const { messages } = await rt.request("chat.open", { bot: "nam" });
    expect(messages.slice(-2).map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("an approval names the exact action, waits, and settles once", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const ask = events.find((e) => e.event === "approval.request");
    if (ask?.event !== "approval.request") throw new Error("no approval was asked");
    expect(ask.command).toContain("Mali");
    expect(ask.choices).toEqual(["once", "session", "always", "deny"]);
    // nothing happens while it waits
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events.some((e) => e.event === "turn.end")).toBe(false);
    // the wrong chat cannot answer it, and a bad choice is refused
    await expect(rt.request("approval.respond", { bot: "pim", request_id: ask.request_id, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    await expect(rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "maybe" as "once" })).rejects.toMatchObject({ code: "bad_request" });
    await rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" });
    // a second answer, from a second window say, finds nothing to settle
    await expect(rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "deny" })).rejects.toMatchObject({ code: "not_found" });
    await vi.advanceTimersByTimeAsync(1_000);
    const messages = events.filter((e) => e.event === "message").map((e) => (e.event === "message" ? e.text : ""));
    expect(messages).toEqual(['Practice: simulated approval (once) for "Your logo files will arrive tomorrow morning.". Nothing was sent.']);
    expect(messages[0]).not.toMatch(/sent the reply/i);
    expect(events.filter((e) => e.event === "turn.end")).toEqual([expect.objectContaining({ outcome: "done" })]);
  });

  it("says how the reply goes apart from its words, and says it again when Change puts it in other words (item 380b)", async () => {
    const { rt, events } = await open();
    const asks = () => events.flatMap((e) => (e.event === "approval.request" ? [{ how: e.how, words: e.words, command: e.command }] : []));
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const words = "Your logo files will arrive tomorrow morning.";
    expect(asks()).toEqual([{ how: "Reply to Mali by email", words, command: `Reply to Mali by email: "${words}"` }]);
    const id = events.flatMap((e) => (e.event === "approval.request" ? [e.request_id] : []))[0];
    await rt.request("approval.revise", { bot: "nam", request_id: id, revision: 1, words: "They arrive on Friday." });
    expect(asks().slice(1)).toEqual([{ how: "Reply to Mali by email", words: "They arrive on Friday.", command: 'Reply to Mali by email: "They arrive on Friday."' }]);
  });

  it("an ask made in a thread offers neither Change nor Ask again, since the store refuses both there (CodeRabbit on #846)", async () => {
    const { rt, events } = await open();
    const req = rt.request.bind(rt) as unknown as (op: string, p: Record<string, unknown>) => Promise<Record<string, unknown>>;
    const thread = (await req("thread.create", { bot: "nam", key: "k1" })).thread as string;
    await rt.request("chat.send", { bot: "nam", session: thread, text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const ask = events.find((e) => e.event === "approval.request");
    if (ask?.event !== "approval.request") throw new Error("no approval was asked");
    expect(ask.revision).toBeUndefined();
    expect(ask.words).toBeUndefined();
    expect(ask.how).toBeUndefined();
    expect(ask.ask_again).toBeUndefined();
  });

  it("Ask again whose new ask was never made, because its turn was stopped first, makes it on the next press", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const first = events.find((e) => e.event === "approval.request");
    if (first?.event !== "approval.request") throw new Error("no approval was asked");
    // the ask times out (its lifetime passes), then Ask again begins a new turn whose ask is made 300 ms later
    await vi.advanceTimersByTimeAsync(24 * 3600 * 1000);
    expect(events.some((e) => e.event === "prompt.expired")).toBe(true);
    const one = await rt.request("approval.ask_again", { bot: "nam", request_id: first.request_id });
    // stopped before the new ask exists: no card carries that id
    await rt.request("chat.interrupt", { bot: "nam" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.filter((e) => e.event === "approval.request")).toHaveLength(1);
    const two = await rt.request("approval.ask_again", { bot: "nam", request_id: first.request_id });
    expect(two.request_id).not.toBe(one.request_id);
    await vi.advanceTimersByTimeAsync(400);
    expect(events.filter((e) => e.event === "approval.request").map((e) => (e.event === "approval.request" ? e.request_id : ""))).toEqual([first.request_id, two.request_id]);
    // once it exists, a press again gives the same one
    expect((await rt.request("approval.ask_again", { bot: "nam", request_id: first.request_id })).request_id).toBe(two.request_id);
  });

  it("a denied approval ends the turn with nothing sent", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const ask = events.find((e) => e.event === "approval.request");
    if (ask?.event !== "approval.request") throw new Error("no approval was asked");
    await rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "deny" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.some((e) => e.event === "message")).toBe(false);
    expect(events.some((e) => e.event === "tool.start")).toBe(false);
    expect(events.filter((e) => e.event === "turn.end")).toEqual([expect.objectContaining({ outcome: "interrupted" })]);
  });

  it("a waiting ask is sent again when its chat is opened again", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "pim", text: "/clarify" });
    await vi.advanceTimersByTimeAsync(400);
    expect(events.filter((e) => e.event === "clarify.request")).toHaveLength(1);
    await rt.request("chat.open", { bot: "pim" });
    await vi.advanceTimersByTimeAsync(0);
    expect(events.filter((e) => e.event === "clarify.request")).toHaveLength(2);
    const ask = events.find((e) => e.event === "clarify.request");
    if (ask?.event !== "clarify.request") throw new Error("no question was asked");
    await rt.request("clarify.respond", { bot: "pim", request_id: ask.request_id, answer: "Facebook" });
    await vi.advanceTimersByTimeAsync(500);
    expect(events.filter((e) => e.event === "message").at(-1)).toMatchObject({ text: "Got it, using Facebook." });
  });

  it("an interview asks its questions at once and counts the answers given", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "/interview" });
    await vi.advanceTimersByTimeAsync(200);
    const ask = events.find((e) => e.event === "clarify.request");
    if (ask?.event !== "clarify.request") throw new Error("no interview was asked");
    expect(ask.questions?.map((q) => q.qid)).toEqual(["q1", "q2", "q3"]);
    expect(ask.questions?.[1].multi_select).toBe(true);
    await rt.request("clarify.respond", { bot: "buddy", request_id: ask.request_id, answers: { q1: "Both", q2: '["LINE"]', q3: null } });
    await vi.advanceTimersByTimeAsync(500);
    expect(events.filter((e) => e.event === "message").at(-1)).toMatchObject({ text: "Got it, using 2 of 3 answers." });
  });

  it("Stop ends the turn and drops what was queued behind it; a message sent meanwhile waits its turn", async () => {
    const { rt, names } = await open();
    await rt.request("chat.send", { bot: "pim", text: "first" });
    expect(await rt.request("chat.steer", { bot: "pim", text: "also this" })).toEqual({ status: "queued" });
    await rt.request("chat.send", { bot: "pim", text: "second" });
    await vi.advanceTimersByTimeAsync(2_000);
    // the queued message started its own turn after the first one ended
    expect(names().filter((n) => n === "turn.start")).toHaveLength(2);
    await rt.request("chat.send", { bot: "pim", text: "third" });
    await rt.request("chat.interrupt", { bot: "pim" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(names().filter((n) => n === "turn.start")).toHaveLength(2);
    expect(names().filter((n) => n === "turn.end")).toHaveLength(2);
    // with no turn running a steer is refused, never sent another way
    expect(await rt.request("chat.steer", { bot: "pim", text: "late" })).toEqual({ status: "rejected" });
  });

  it("two helpers outlive the turn that started them and report back on their own", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "kit", text: "/delegate fail" });
    await vi.advanceTimersByTimeAsync(700);
    expect(events.at(-2)).toMatchObject({ event: "turn.end", outcome: "done" });
    await vi.advanceTimersByTimeAsync(3_000);
    const last = events.filter((e) => e.event === "subagent").slice(-2);
    expect(last.map((e) => (e.event === "subagent" ? e.state : ""))).toEqual(["done", "failed"]);
  });

  it("threads live under a member: made, named by their first message, answered, listed, removed", async () => {
    const { rt, events } = await open();
    // the thread ops live beside the protocol's op map (src/threads/types.ts), so they are asked by name
    const req = rt.request.bind(rt) as unknown as (op: string, p: Record<string, unknown>) => Promise<Record<string, unknown>>;
    const made = await req("thread.create", { bot: "pim", key: "k1" });
    const again = await req("thread.create", { bot: "pim", key: "k1" });
    expect(again.thread).toBe(made.thread);
    const thread = made.thread as string;
    await rt.request("chat.send", { bot: "pim", session: thread, text: "write the caption for Saturday" });
    await vi.advanceTimersByTimeAsync(600);
    expect(events).toContainEqual({ event: "session.title", bot: "pim", session: thread, title: "write the caption for Saturday" });
    expect(events.filter((e) => e.event === "message" && e.session === thread)).toHaveLength(1);
    // a thread's turn never moves the member's own status
    expect(events.filter((e) => e.event === "bot.status")).toEqual([]);
    const { threads } = (await req("thread.list", { bot: "pim" })) as { threads: { thread: string; message_count: number; preview: string }[] };
    expect(threads).toEqual([expect.objectContaining({ thread, message_count: 2, preview: "write the caption for Saturday" })]);
    await req("thread.remove", { bot: "pim", thread });
    await vi.advanceTimersByTimeAsync(0);
    expect((events as { event: string }[]).map((e) => e.event)).toContain("thread.removed");
    expect(await req("thread.list", { bot: "pim" })).toEqual({ threads: [] });
    await expect(req("thread.open", { bot: "pim", thread })).rejects.toMatchObject({ code: "not_found" });
  });

  it("renames a member, keeps its picture, and changes its model", async () => {
    const { rt, names } = await open();
    expect(await rt.request("bots.rename", { bot: "ton", name: "  Khun   Ton " })).toEqual({ display_name: "Khun Ton" });
    expect(await rt.request("bots.rename", { bot: "ton", name: "" })).toEqual({ display_name: "Ton" });
    expect(names()).toEqual(["bots.update", "bots.update"]);
    await expect(rt.request("bots.set_avatar", { bot: "ton", data: "not a picture" })).rejects.toMatchObject({ code: "bad_request" });
    const { avatar_rev } = await rt.request("bots.set_avatar", { bot: "ton", data: "data:image/png;base64,AAAA" });
    expect(await rt.request("bots.avatar", { bot: "ton" })).toEqual({ rev: avatar_rev, data: "data:image/png;base64,AAAA" });
    const opts = await rt.request("models.options", { bot: "ton" });
    expect(opts.providers).toHaveLength(1);
    expect(await rt.request("chat.set_model", { bot: "ton", model: "claude-sonnet-5-5", reasoning: "low" })).toEqual({ model: "claude-sonnet-5-5", provider: "anthropic", reasoning: "low" });
    await expect(rt.request("chat.set_model", { bot: "ton", provider: "nope" })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("guards team and rename ops against a stale workspace shop id", async () => {
    const cases: {
      op: "bots.rename" | "team.state" | "team.pause" | "team.resume" | "team.pauseMember" | "team.resumeMember";
      prepare?: (rt: MockRuntime) => Promise<void>;
      params: (shop?: string) => Record<string, unknown>;
      assertUnchanged: (rt: MockRuntime) => Promise<void>;
      assertSucceeded: (rt: MockRuntime, res: unknown) => Promise<void>;
    }[] = [
      {
        op: "bots.rename",
        params: (shop) => (shop ? { bot: "ton", name: "New Ton", shop } : { bot: "ton", name: "New Ton" }),
        assertUnchanged: async (rt) => {
          const { bots } = await rt.request("bots.list", {});
          expect(bots.find((b) => b.name === "ton")?.display_name).toBe("Ton");
        },
        assertSucceeded: async (rt) => {
          const { bots } = await rt.request("bots.list", {});
          expect(bots.find((b) => b.name === "ton")?.display_name).toBe("New Ton");
        },
      },
      {
        op: "team.state",
        params: (shop) => (shop ? { shop } : {}),
        assertUnchanged: async (rt) => {
          expect(await rt.request("team.state", {})).toMatchObject({ paused: false, since: null, pausedMembers: {} });
        },
        assertSucceeded: async (_rt, res) => {
          expect(res).toMatchObject({ paused: false, since: null, pausedMembers: {} });
          expect((res as { members: string[] }).members.length).toBeGreaterThan(0);
        },
      },
      {
        op: "team.pause",
        params: (shop) => (shop ? { shop } : {}),
        assertUnchanged: async (rt) => {
          expect(await rt.request("team.state", {})).toMatchObject({ paused: false, since: null });
        },
        assertSucceeded: async (rt) => {
          expect(await rt.request("team.state", {})).toMatchObject({ paused: true, since: T0 });
        },
      },
      {
        op: "team.resume",
        prepare: async (rt) => {
          await rt.request("team.pause", { shop: OWN_SHOP });
        },
        params: (shop) => (shop ? { shop } : {}),
        assertUnchanged: async (rt) => {
          expect(await rt.request("team.state", {})).toMatchObject({ paused: true, since: T0 });
        },
        assertSucceeded: async (rt) => {
          expect(await rt.request("team.state", {})).toMatchObject({ paused: false, since: null });
        },
      },
      {
        op: "team.pauseMember",
        params: (shop) => (shop ? { member: "ton", shop } : { member: "ton" }),
        assertUnchanged: async (rt) => {
          expect((await rt.request("team.state", {})).pausedMembers).toEqual({});
        },
        assertSucceeded: async (rt) => {
          expect((await rt.request("team.state", {})).pausedMembers).toEqual({ ton: T0 });
        },
      },
      {
        op: "team.resumeMember",
        prepare: async (rt) => {
          await rt.request("team.pauseMember", { member: "ton", shop: OWN_SHOP });
        },
        params: (shop) => (shop ? { member: "ton", shop } : { member: "ton" }),
        assertUnchanged: async (rt) => {
          expect((await rt.request("team.state", {})).pausedMembers).toEqual({ ton: T0 });
        },
        assertSucceeded: async (rt) => {
          expect((await rt.request("team.state", {})).pausedMembers).toEqual({});
        },
      },
    ];

    for (const c of cases) {
      const mismatched = await open();
      if (c.prepare) await c.prepare(mismatched.rt);
      const eventsBefore = mismatched.events.length;
      const reqBad = mismatched.rt.request.bind(mismatched.rt) as unknown as (op: string, p: Record<string, unknown>) => Promise<unknown>;
      await expect(reqBad(c.op, c.params("other-shop")), `${c.op} mismatch`).rejects.toMatchObject({ code: "shop_moved" });
      expect(mismatched.events, `${c.op} mismatch events`).toHaveLength(eventsBefore);
      await c.assertUnchanged(mismatched.rt);

      for (const shop of [OWN_SHOP, undefined]) {
        const ok = await open();
        if (c.prepare) await c.prepare(ok.rt);
        const reqOk = ok.rt.request.bind(ok.rt) as unknown as (op: string, p: Record<string, unknown>) => Promise<unknown>;
        const res = await reqOk(c.op, c.params(shop));
        await c.assertSucceeded(ok.rt, res);
      }
    }
  });

  it("every client of one runtime sees the same events, each with its own copy", async () => {
    const host = new MockHost({ now: () => T0 });
    const a = await open(host);
    const b = await open(host);
    await a.rt.request("chat.send", { bot: "buddy", text: "hello" });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(b.names()).toEqual(a.names());
    expect(b.events[0]).toEqual(a.events[0]);
    expect(b.events[0]).not.toBe(a.events[0]);
    // one client closing leaves the other connected
    a.rt.close();
    expect(await b.rt.request("hello")).toMatchObject({ bridge: "mock" });
  });
});

describe("the app's store on the in-process runtime", () => {
  it("starts, lists the whole team, shows a chat, and carries an approval from the ask to its answer", async () => {
    const rt = new MockRuntime(new MockHost({ now: () => T0 }));
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    const s = store.getState();
    expect(s.conn).toBe("open");
    expect(s.hello).toMatchObject({ bridge: "mock" });
    expect(selectSidebarBots(s).map((b) => b.display_name)).toEqual(["Manut", "Nam", "Pim", "Ton", "Kit"]);
    expect(s.selectedBot).toBe("buddy");
    expect(s.chats.buddy.items.some((i) => i.kind === "assistant")).toBe(true);
    expect(s.lastError).toBeNull();

    await store.actions.send("/approve");
    await vi.advanceTimersByTimeAsync(400);
    const [ask] = selectAsks(store.getState());
    expect(ask).toMatchObject({ bot: "buddy" });
    expect(ask.item.kind).toBe("approval");
    await store.actions.respondApproval(ask.item.request_id, "once");
    await vi.advanceTimersByTimeAsync(1_000);
    const after = store.getState();
    expect(selectAsks(after)).toEqual([]);
    expect(after.chats.buddy.turn).toBeNull();
    expect(after.chats.buddy.items.at(-1)).toMatchObject({
      kind: "assistant",
      text: 'Practice: simulated approval (once) for "Your logo files will arrive tomorrow morning.". Nothing was sent.',
    });
  });
});
