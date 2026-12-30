// Buddy in Practice answers through the person's own coding agent (buddy.ts), on the in-process runtime (host.ts): the
// real answer and its streaming, the asks that settle once through approval-core, Stop, the honest words when no agent
// can answer, the demo's own commands, and the model line. The shell's side is a stand-in (buddyKit.ts) that sends what
// the shell's Claude adapter sends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Fact, MemoryState } from "@manut/shop-memory";
import { setLang, t } from "../../i18n";
import type { BridgeEvent } from "../../lib/protocol";
import { createStore, initialState, reduce, selectAsks } from "../../state/store";
import { onChatMessageForComputer, setComputerRunHost } from "../../computer/computerRun";
import { AgentBuddy, buddyFolder, LIVE, noneSaid, parsePicks, PICKS_KEY, PICKS_MAX, SERVERS_MAX, whySaid, withBefore } from "./buddy";
import { skipConfirmations } from "../../sessions/skipAsk";
import { buddySkips, mayPick } from "../../chat/box/buddySkip";
import { StandInBuddyHost } from "./buddyKit";
import { lastsAcrossRuns } from "./host";
import { MockHost, MockRuntime } from "./index";

const T0 = 1_800_000_000;
/** The shell's own words for a Claude Code that is not signed in (`CLAUDE_SIGNED_OUT` in src-tauri/src/agent_chat.rs). */
const CLAUDE_SIGNED_OUT = "Claude Code is not signed in. Sign in from Settings › Accounts (or open Terminal and run /login), then Restart.";

type Raw = (op: string, p: Record<string, unknown>) => Promise<Record<string, unknown>>;

async function open(agent = new StandInBuddyHost()) {
  const host = new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) });
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  const raw = rt.request.bind(rt) as unknown as Raw;
  const of = (name: string, bot = "buddy") => events.filter((e) => e.event === name && e.bot === bot);
  const said = () => of("message").map((e) => (e.event === "message" ? e.text : ""));
  return { rt, host, agent, events, raw, of, said };
}

beforeEach(() => {
  vi.useFakeTimers();
  setLang("en");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Manut, with Claude Code installed and signed in", () => {
  it("names the agent as what answers, from the first read of the team", async () => {
    const { rt } = await open();
    const buddy = (await rt.request("bots.list", {})).bots.find((b) => b.name === "buddy");
    expect(buddy).toMatchObject({ model: "Claude Code", provider: "claude" });
    expect(await rt.request("chat.open", { bot: "buddy" })).toMatchObject({ model: "Claude Code", provider: "claude", reasoning: "" });
    // the picker offers what answers and nothing of the demo's
    const opts = await rt.request("models.options", { bot: "buddy" });
    expect(opts.providers).toEqual([{ slug: "claude", name: "Claude Code", models: ["Claude Code"] }]);
    expect(opts.reasoning_levels).toEqual([]);
    await expect(rt.request("chat.set_model", { bot: "buddy", model: "claude-sonnet-5-5", provider: "anthropic" })).rejects.toMatchObject({ code: "bad_request" });
    // the members are still the demo team
    expect((await rt.request("chat.open", { bot: "nam" })).model).toBe("claude-sonnet-5-5");
  });

  it("sends a message to the agent with Manut's instructions, and streams its answer back as Manut's", async () => {
    const { rt, agent, events, said } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.starts).toHaveLength(1);
    expect(agent.starts[0].agent).toBe("claude");
    const prompt = agent.starts[0].prompt;
    expect(prompt).toContain("You are Manut, the assistant in Manut AI");
    expect(prompt).toMatch(/This is Practice mode: the sample workspace is only a sample/);
    expect(prompt).toContain("Nam (customer messages), Pim (content), Ton (invoices), Kit (engineer)");
    expect(prompt).toContain("Rush work costs 25% more");
    // a customer's fact the owner has not confirmed is not handed to the agent
    expect(prompt).not.toContain("Closed on Mondays");
    // nor is a fact in doubt (item 237w): either side of two that disagree, or one whose source changed
    for (const doubted of ["Open until 6 pm", "Open until 8 pm", "A website takes about 3 weeks"]) expect(prompt).not.toContain(doubted);
    expect(agent.sent()).toEqual(["hi"]);
    const turn = events.filter((e) => e.bot === "buddy").map((e) => e.event);
    expect(turn).toEqual(["bot.status", "turn.start", "delta", "delta", "message", "turn.end", "bot.status"]);
    expect(said()).toEqual(["Answered: hi"]);
    expect(events.find((e) => e.event === "turn.end")).toMatchObject({ outcome: "done" });
    const { messages } = await rt.request("chat.open", { bot: "buddy" });
    expect(messages.slice(-2).map((m) => [m.role, m.text])).toEqual([
      ["user", "hi"],
      ["assistant", "Answered: hi"],
    ]);
    expect(JSON.stringify(messages)).not.toMatch(/sample answer/i);
  });

  it("keeps one agent for each conversation: the next message in it goes to the same one, a thread has its own", async () => {
    const { rt, agent, raw, events } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "first" });
    await vi.advanceTimersByTimeAsync(1_500);
    await rt.request("chat.send", { bot: "buddy", text: "second" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.starts).toHaveLength(1);
    expect(agent.sent(1)).toEqual(["first", "second"]);
    const { thread } = await raw("thread.create", { bot: "buddy", key: "k1" });
    await rt.request("chat.send", { bot: "buddy", session: thread as string, text: "in a thread" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.starts).toHaveLength(2);
    expect(agent.sent(2)).toEqual(["in a thread"]);
    expect(events.filter((e) => e.event === "message" && e.session === thread).map((e) => (e.event === "message" ? e.text : ""))).toEqual(["Answered: in a thread"]);
    const opened = await raw("thread.open", { bot: "buddy", thread });
    expect(opened).toMatchObject({ model: "Claude Code" });
    // removing the thread stops its agent
    await raw("thread.remove", { bot: "buddy", thread });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.closed).toEqual([2]);
  });

  it(`keeps at most ${LIVE} agents, closes the idle one used longest ago, and hands a new one what was said`, async () => {
    const { rt, agent, raw } = await open();
    const threads: string[] = [];
    for (const k of ["a", "b", "c"]) {
      const { thread } = await raw("thread.create", { bot: "buddy", key: k });
      threads.push(thread as string);
      await rt.request("chat.send", { bot: "buddy", session: thread as string, text: `hello ${k}` });
      await vi.advanceTimersByTimeAsync(1_500);
    }
    expect(agent.starts).toHaveLength(3);
    expect(agent.closed).toEqual([1]);
    // thread a again: a new agent, which hears the conversation so far before the new message
    await rt.request("chat.send", { bot: "buddy", session: threads[0], text: "and now?" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.starts).toHaveLength(4);
    const first = agent.sent(4)[0];
    expect(first).toContain("Owner: hello a");
    expect(first).toContain("Manut: Answered: hello a");
    expect(first.endsWith("The owner's new message:\nand now?")).toBe(true);
  });

  it("Stop stops the agent's answer and ends the turn; what the agent says after it is dropped", async () => {
    const { rt, agent, of, said } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "write me a long story" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "turn.start" });
    agent.emit(1, { event: "delta", text: "Once upon" });
    await rt.request("chat.interrupt", { bot: "buddy" });
    await vi.advanceTimersByTimeAsync(10);
    expect(agent.inputs.at(-1)?.input).toEqual({ kind: "interrupt" });
    agent.emit(1, { event: "message", id: "m1", text: "Once upon a time" });
    agent.emit(1, { event: "turn.end", outcome: "interrupted" });
    expect(of("turn.end").map((e) => (e.event === "turn.end" ? e.outcome : ""))).toEqual(["interrupted"]);
    expect(said()).toEqual([]);
  });

  it("keeps the usage the agent reports for a turn the person stopped, as its own event, and never its words (review of #382)", async () => {
    const { rt, agent, of, said } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "write me a long story" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "turn.start" });
    await rt.request("chat.interrupt", { bot: "buddy" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "message", id: "m1", text: "Once upon a time" });
    agent.emit(1, { event: "turn.end", outcome: "interrupted", usage: { cost_satang: 6 } });
    expect(of("turn.usage").map((e) => (e.event === "turn.usage" ? e.usage : null))).toEqual([{ cost_satang: 6 }]);
    expect(said()).toEqual([]);
    // it is given once: a repeat, or a report with no figures, says nothing more
    agent.emit(1, { event: "turn.end", outcome: "interrupted", usage: { cost_satang: 6 } });
    expect(of("turn.usage")).toHaveLength(1);
  });

  it("says what the agent's turn used on Buddy's turn.end, read strictly, and nothing when the agent said nothing (item 247)", async () => {
    const { rt, agent, of } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "turn.start" });
    agent.emit(1, { event: "message", id: "m1", text: "Hi." });
    agent.emit(1, { event: "turn.end", outcome: "done", usage: { input_tokens: 43392, output_tokens: 13, cost_satang: 1.5 } });
    await rt.request("chat.send", { bot: "buddy", text: "again" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "turn.start" });
    agent.emit(1, { event: "turn.end", outcome: "done" });
    const ends = of("turn.end").map((e) => (e.event === "turn.end" ? e.usage : null));
    expect(ends).toEqual([{ input_tokens: 43392, output_tokens: 13 }, undefined]);
  });

  it("refuses a steer while the agent answers, so the app sends that message next instead of losing it", async () => {
    const { rt, agent } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "first" });
    expect(await rt.request("chat.steer", { bot: "buddy", text: "and this" })).toEqual({ status: "rejected" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.sent()).toEqual(["first"]);
  });

  it("an agent's ask is Manut's card: yes once or no, settled once through approval-core, and only then sent to the agent", async () => {
    const { rt, agent, of, said } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "list my Mobbin collections" });
    await vi.advanceTimersByTimeAsync(10);
    const tool = { kind: "other", name: "mcp__mobbin__list_collections", server: "mobbin", cwd: "/home/you/.manut/buddy/chat" };
    agent.emit(1, { event: "turn.start" });
    agent.emit(1, { event: "approval.request", request_id: "agent-r1", title: "Allow List Collections from mobbin?", command: "task_intent: list them", whole: true, choices: ["deny", "once", "session"], tool });
    const [ask] = of("approval.request");
    if (ask?.event !== "approval.request") throw new Error("no card");
    expect(ask).toMatchObject({ title: "Allow List Collections from mobbin?", command: "task_intent: list them", whole: true, choices: ["once", "deny"], tool });
    expect(ask.request_id).not.toBe("agent-r1");
    // nothing reaches the agent while it waits, and a standing yes is not offered
    expect(agent.inputs.filter((x) => x.input.kind === "approve")).toEqual([]);
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: ask.request_id, choice: "session" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    await rt.request("approval.respond", { bot: "buddy", request_id: ask.request_id, choice: "once" });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.inputs.filter((x) => x.input.kind === "approve").map((x) => x.input)).toEqual([{ kind: "approve", request_id: "agent-r1", choice: "once" }]);
    // a second answer, from a second window say, finds nothing to settle and sends the agent nothing
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: ask.request_id, choice: "deny" })).rejects.toMatchObject({ code: "not_found" });
    expect(agent.inputs.filter((x) => x.input.kind === "approve")).toHaveLength(1);
    agent.emit(1, { event: "message", id: "m1", text: "You have 3 collections." });
    agent.emit(1, { event: "turn.end", outcome: "done" });
    expect(said()).toEqual(["You have 3 collections."]);
  });

  it("an ask the agent takes back, or one left when its turn ends, leaves the card and can no longer be answered", async () => {
    const { rt, agent, of } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "do two things" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "approval.request", request_id: "a1", title: "Run this command?", command: "ls", choices: ["deny", "once", "session"] });
    agent.emit(1, { event: "approval.request", request_id: "a2", title: "Allow Write to change notes.txt?", command: "", choices: ["deny", "once", "session"] });
    const [one, two] = of("approval.request").map((e) => (e.event === "approval.request" ? e.request_id : ""));
    agent.emit(1, { event: "prompt.expired", request_id: "a1", reason: "cancelled" });
    expect(of("prompt.expired")).toEqual([expect.objectContaining({ request_id: one, reason: "cancelled" })]);
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: one, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    agent.emit(1, { event: "turn.end", outcome: "done" });
    expect(of("prompt.expired").map((e) => (e.event === "prompt.expired" ? e.request_id : ""))).toEqual([one, two]);
    await expect(rt.request("approval.respond", { bot: "buddy", request_id: two, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    expect(agent.inputs.filter((x) => x.input.kind === "approve")).toEqual([]);
  });

  it("a question the agent asks is answered once and goes back to it", async () => {
    const { rt, agent, of } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "plan a sale" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "clarify.request", request_id: "q-agent", question: "Which day?", choices: ["Saturday", "Sunday"] });
    const [q] = of("clarify.request");
    if (q?.event !== "clarify.request") throw new Error("no question");
    expect(q).toMatchObject({ question: "Which day?", choices: ["Saturday", "Sunday"] });
    await rt.request("clarify.respond", { bot: "buddy", request_id: q.request_id, answer: "Saturday" });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.inputs.at(-1)?.input).toEqual({ kind: "clarify", request_id: "q-agent", answer: "Saturday" });
    await expect(rt.request("clarify.respond", { bot: "buddy", request_id: q.request_id, answer: "Sunday" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("in the app's store, the agent's ask is in Needs you and its card's Allow once reaches the agent", async () => {
    const agent = new StandInBuddyHost();
    agent.answer = null;
    const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) }));
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    await store.actions.send("send the restock order to the supplier");
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "approval.request", request_id: "r9", title: "Allow Send Email from gmail?", command: "to: supplier@example.com\nbody: 40 jasmine candles", whole: true, choices: ["deny", "once", "session"], tool: { kind: "other", name: "mcp__gmail__send_email", server: "gmail" } });
    await vi.advanceTimersByTimeAsync(0);
    const [ask] = selectAsks(store.getState());
    expect(ask).toMatchObject({ bot: "buddy" });
    if (ask.item.kind !== "approval") throw new Error("not an approval");
    expect(ask.item.command).toContain("40 jasmine candles");
    await store.actions.respondApproval(ask.item.request_id, "once");
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.inputs.at(-1)?.input).toEqual({ kind: "approve", request_id: "r9", choice: "once" });
    expect(selectAsks(store.getState())).toEqual([]);
  });

  it("keeps the demo's own commands for the sample workspace, and sends any other slash command (a skill) to the agent", async () => {
    const { rt, agent, of } = await open();
    await rt.request("chat.send", { bot: "buddy", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    expect(of("approval.request")[0]).toMatchObject({ command: expect.stringContaining("Mali") });
    expect(agent.starts).toEqual([]);
    await rt.request("chat.interrupt", { bot: "buddy" });
    await rt.request("chat.send", { bot: "buddy", text: "/approvals-report" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.sent()).toEqual(["/approvals-report"]);
  });
});

describe("Manut's chat box (item 80)", () => {
  /** What Claude Code lists at its start, as the shell's Claude adapter sends it. */
  const listed = (agent: StandInBuddyHost, id?: number) => {
    agent.emit(id, { event: "session.models", options: [
      { id: "default", label: "Default (recommended)", detail: "Fable 5.2 · Most capable" },
      { id: "opus", label: "Opus", detail: "Opus 5.5" },
      { id: "haiku", label: "Haiku", detail: "Haiku 5.5 · Fastest" },
    ] });
    agent.emit(id, { event: "session.efforts", levels: ["low", "medium", "high", "xhigh", "max"] });
    agent.emit(id, { event: "session.info", model: "Fable 5.2", effort: "high", mode: "default" });
  };
  const box = async (rt: MockRuntime, session?: string) => (await rt.request("agent.box", session ? { bot: "buddy", session } : { bot: "buddy" })).box!;
  const kinds = (agent: StandInBuddyHost, id: number) => agent.inputs.filter((x) => x.id === id).map((x) => (x.input.kind === "send" ? `send ${x.input.text}` : JSON.stringify(x.input)));

  it("starts at the most careful level, with no model of ours before the agent has listed its own", async () => {
    const { rt } = await open();
    expect(await box(rt)).toEqual({ agent: "claude", label: "Claude Code", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default", "plan", "auto", "bypassPermissions"], approval: "default", servers: null });
    // a member's chat answers from the demo, so it has no box of its own
    expect((await rt.request("agent.box", { bot: "nam" })).box).toBeNull();
    await expect(rt.request("agent.set", { bot: "nam", approval: "plan" })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("offers the models and efforts the agent listed, and says what it runs", async () => {
    const { rt, agent, events } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    const b = await box(rt);
    expect(b.models.map((m) => [m.id, m.label])).toEqual([["default", "Default (recommended)"], ["opus", "Opus"], ["haiku", "Haiku"]]);
    expect(b).toMatchObject({ running: "Fable 5.2", efforts: ["low", "medium", "high", "xhigh", "max"], effort: "high", approval: "default", model: "" });
    // the app hears that the box changed, and reads it again
    expect(events).toContainEqual({ event: "agent.box", bot: "buddy" });
  });

  it("sends a choice to the running agent at once, and keeps it for that conversation alone", async () => {
    const { rt, agent, raw } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    // the level the agent runs at of its own accord is nobody's pick
    expect(await box(rt)).toMatchObject({ effort: "high" });
    expect((await box(rt)).effortPicked).toBeUndefined();
    await rt.request("agent.set", { bot: "buddy", model: "haiku" });
    expect((await box(rt)).effortPicked).toBeUndefined();
    await rt.request("agent.set", { bot: "buddy", effort: "low" });
    await rt.request("agent.set", { bot: "buddy", approval: "plan" });
    await vi.advanceTimersByTimeAsync(0);
    const sent = agent.inputs.slice(1).map((x) => x.input);
    expect(sent).toHaveLength(3);
    expect(sent).toEqual(expect.arrayContaining([{ kind: "model", model: "haiku" }, { kind: "effort", effort: "low" }, { kind: "mode", mode: "plan" }]));
    // until the agent says it took the level, the box shows the choice; then what the agent says
    expect(await box(rt)).toMatchObject({ model: "haiku", effort: "low", effortPicked: true, approval: "plan" });
    agent.emit(1, { event: "session.info", mode: "plan" });
    expect((await box(rt)).approval).toBe("plan");
    // a thread is a conversation of its own: it goes on with the AI picked for Manut (item 383c4b, below) and asks first
    const { thread } = await raw("thread.create", { bot: "buddy", key: "t1" });
    expect(await box(rt, thread as string)).toMatchObject({ model: "haiku", effort: "low", effortPicked: true, approval: "default" });
  });

  // Home starts a chat for each thing asked of Manut, so the AI a person picked for him must go on in each of them. How much he asks before
  // he acts must not: that is a yes to one chat.
  describe("a chat of its own starts with the AI picked for Manut (item 383c4b)", () => {
    /** Manut's main chat, answered once and free, with what the agent offers listed. */
    const answered = async () => {
      const run = await open();
      await run.rt.request("chat.send", { bot: "buddy", text: "hi" });
      await vi.advanceTimersByTimeAsync(1_500);
      listed(run.agent);
      run.agent.answer = null;
      const start = async (key: string) => (await run.raw("thread.create", { bot: "buddy", key })).thread as string;
      return { ...run, start };
    };

    it("asks first in it, at whatever level the main chat is", async () => {
      const { rt, start } = await answered();
      await rt.request("agent.set", { bot: "buddy", model: "haiku", effort: "low" });
      for (const approval of ["plan", "auto", "bypassPermissions"]) {
        await rt.request("agent.set", { bot: "buddy", approval });
        expect((await box(rt)).approval).toBe(approval);
        expect(await box(rt, await start(approval)), approval).toMatchObject({ model: "haiku", effort: "low", effortPicked: true, approval: "default", running: "" });
      }
    });

    it("sets the chat's own agent to them before its first message, and to no level", async () => {
      const { rt, agent, start } = await answered();
      await rt.request("agent.set", { bot: "buddy", model: "haiku", effort: "low", approval: "plan" });
      const session = await start("k1");
      await rt.request("chat.send", { bot: "buddy", session, text: "in a chat of its own" });
      await vi.advanceTimersByTimeAsync(10);
      expect(agent.starts).toHaveLength(2);
      expect(agent.starts[1].mode).toBeUndefined();
      listed(agent, 2);
      await vi.advanceTimersByTimeAsync(0);
      expect(kinds(agent, 2)).toEqual(['{"kind":"effort","effort":"low"}', '{"kind":"model","model":"haiku"}', "send in a chat of its own"]);
    });

    it("starts with the agent's own where nothing was picked, and with the one thing that was", async () => {
      const { rt, start } = await answered();
      // what the main chat runs of its own accord is nobody's pick
      expect(await box(rt)).toMatchObject({ running: "Fable 5.2", effort: "high" });
      const plain = await box(rt, await start("k1"));
      expect(plain).toMatchObject({ model: "", running: "", effort: "", approval: "default" });
      expect(plain.effortPicked).toBeUndefined();
      await rt.request("agent.set", { bot: "buddy", effort: "low" });
      expect(await box(rt, await start("k2"))).toMatchObject({ model: "", effort: "low", effortPicked: true });
    });

    it("leaves the main chat, and the chats there are, as they stand when one of them is changed later", async () => {
      const { rt, start } = await answered();
      await rt.request("agent.set", { bot: "buddy", model: "haiku" });
      const [one, two] = [await start("k1"), await start("k2")];
      await rt.request("agent.set", { bot: "buddy", session: one, model: "opus", effort: "max" });
      expect((await box(rt)).model).toBe("haiku");
      expect((await box(rt)).effortPicked).toBeUndefined();
      expect(await box(rt, two)).toMatchObject({ model: "haiku", effort: "" });
      await rt.request("agent.set", { bot: "buddy", model: "default" });
      expect((await box(rt, one)).model).toBe("opus");
      expect((await box(rt, two)).model).toBe("haiku");
      // one asked for again by its own key is the same chat, not a new one
      expect(await start("k1")).toBe(one);
      expect(await box(rt, one)).toMatchObject({ model: "opus", effort: "max" });
    });

    it("is Manut's alone: another member's chat takes nothing from his", async () => {
      const began = vi.spyOn(AgentBuddy.prototype, "begin");
      const { start, raw } = await answered();
      await raw("thread.create", { bot: "nam", key: "k1" });
      expect(began).not.toHaveBeenCalled();
      const session = await start("k1");
      expect(began.mock.calls).toEqual([[`buddy\u0000${session}`, "buddy"]]);
      began.mockRestore();
    });
  });

  it("refuses a level Buddy does not offer, and anything the agent did not list, and sends the agent nothing", async () => {
    const { rt, agent } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    for (const approval of ["acceptEdits", "dontAsk", "Auto", "full-access", "bypassPermissions ", "--dangerously-skip-permissions"])
      await expect(rt.request("agent.set", { bot: "buddy", approval })).rejects.toMatchObject({ code: "bad_request" });
    await expect(rt.request("agent.set", { bot: "buddy", model: "opus-9" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(rt.request("agent.set", { bot: "buddy", effort: "ultra" })).rejects.toMatchObject({ code: "bad_request" });
    await vi.advanceTimersByTimeAsync(0);
    expect(agent.inputs.map((x) => x.input.kind)).toEqual(["send"]);
    expect(await box(rt)).toMatchObject({ model: "", effort: "high", approval: "default" });
  });

  it("sets a new agent to the conversation's choices before its first message, the model once it has listed it", async () => {
    const { rt, agent, raw } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    const { thread } = await raw("thread.create", { bot: "buddy", key: "t2" });
    const session = thread as string;
    await rt.request("agent.set", { bot: "buddy", session, model: "opus", effort: "max", approval: "plan" });
    expect(agent.starts).toHaveLength(1);
    await rt.request("chat.send", { bot: "buddy", session, text: "plan my sale" });
    await vi.advanceTimersByTimeAsync(10);
    expect(agent.starts).toHaveLength(2);
    // the level and the effort go at once; the model waits until this agent has listed its models
    expect(kinds(agent, 2)).toEqual(['{"kind":"mode","mode":"plan"}', '{"kind":"effort","effort":"max"}']);
    listed(agent, 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds(agent, 2)).toEqual(['{"kind":"mode","mode":"plan"}', '{"kind":"effort","effort":"max"}', '{"kind":"model","model":"opus"}', "send plan my sale"]);
  });

  it("follows the agent back to asking first once the person says yes to its plan", async () => {
    const { rt, agent, of } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    await rt.request("agent.set", { bot: "buddy", approval: "plan" });
    agent.emit(1, { event: "session.info", mode: "plan" });
    // the plan's own card carries the plan whole
    agent.emit(1, { event: "approval.request", request_id: "p1", title: "Start working on this plan?", command: "", plan: "# Plan\n\n1. Draft the post", choices: ["deny", "once"] });
    expect(of("approval.request")[0]).toMatchObject({ title: "Start working on this plan?", plan: "# Plan\n\n1. Draft the post", choices: ["once", "deny"] });
    // yes to the plan: Claude Code goes back to asking first by itself, and the conversation keeps that
    agent.emit(1, { event: "session.info", mode: "default" });
    expect((await box(rt)).approval).toBe("default");
    agent.emit(1, { event: "turn.end", outcome: "done" });
    await rt.request("chat.send", { bot: "buddy", text: "next" });
    await vi.advanceTimersByTimeAsync(10);
    expect(agent.inputs.filter((x) => x.input.kind === "mode").map((x) => x.input)).toEqual([{ kind: "mode", mode: "plan" }]);
  });

  it("keeps a copy of an attached file through the shell and names it in the message, so the agent asks before it reads it", async () => {
    const { rt, agent } = await open();
    const r = await rt.request("chat.attach", { bot: "buddy", kind: "image", name: "receipt.png", data_base64: "aGVsbG8=" });
    expect(agent.files).toEqual([{ name: "receipt.png", size: 5, path: "/home/you/.manut/buddy/files/1-receipt.png" }]);
    expect(r).toEqual({ kind: "image", name: "receipt.png", text: "", ref_text: "Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/1-receipt.png" });
    // in the app's store the line goes first, then what the person typed
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    await store.actions.sendWithFiles("what is the total?", [{ name: "receipt.png", size: 5, kind: "image", attach: "image", url: null, read: async () => "aGVsbG8=" }]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.sent()).toEqual(["Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/2-receipt.png\n\nwhat is the total?"]);
  });

  it("refuses seller spreadsheets and neutrally named buyer-PII CSVs on chat.attach before saving, while allowing plain CSVs", async () => {
    const { rt, agent } = await open();
    const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "data.csv",
        data_base64: b64("Order ID,Buyer Name,Phone Number\n1,CANARY,089-555-0199\n"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "data.csv",
        data_base64: b64("รหัส,ชื่อผู้ซื้อ,เบอร์โทร\n1,สมชาย,089-555-0199\n"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "sheet.csv",
        data_base64: b64("orderNumber,paidPrice,status\n1,290,shipped\n"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "export.csv",
        data_base64: b64("a,b\n1,2\n"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "nam",
        kind: "file",
        name: "data.csv",
        data_base64: b64("Ref,Email Address\n1,alice@example.invalid\n"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "income.xlsx",
        data_base64: b64("PK"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("payout.chatRedirect") });

    await expect(
      rt.request("chat.attach", {
        bot: "buddy",
        kind: "file",
        name: "data.csv",
        data_base64: btoa("\xff\xfe\xfd"),
      }),
    ).rejects.toMatchObject({ code: "not_text", message: t("rt.chat.fileNotText", { name: "data.csv" }) });

    expect(agent.files).toEqual([]);

    const ok = await rt.request("chat.attach", {
      bot: "buddy",
      kind: "file",
      name: "prices.csv",
      data_base64: b64("SKU,Price\nMUG-1,199\n"),
    });
    expect(agent.files).toEqual([{ name: "prices.csv", size: 20, path: "/home/you/.manut/buddy/files/1-prices.csv" }]);
    expect(ok).toEqual({
      kind: "file",
      name: "prices.csv",
      text: "",
      ref_text: "Attached file (a copy Manut AI saved; open it with your tools): /home/you/.manut/buddy/files/1-prices.csv",
    });

    const memberOk = await rt.request("chat.attach", {
      bot: "nam",
      kind: "file",
      name: "prices.csv",
      data_base64: b64("SKU,Price\nMUG-1,199\n"),
    });
    expect(memberOk).toEqual({ kind: "file", name: "prices.csv", text: "", ref_text: "@file:attachments/prices.csv" });
  });

  it("holds nothing for a later message when a Home send fails after attaching some of its files: a file goes only in the message that names it", async () => {
    // CodeRabbit on #291 (item 248): no op takes an attached file back. None is needed here, since the attach keeps a copy
    // and answers the line that names it, and only the message that carries the line hands the file on
    const { rt, agent } = await open();
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    const receipt = { name: "receipt.png", size: 5, kind: "image" as const, attach: "image" as const, url: null, read: async () => "aGVsbG8=" };
    const moved = { ...receipt, name: "moved.png", read: () => Promise.reject(new Error("the file is not there any more")) };
    await expect(store.actions.sendTo("buddy", "what is the total?", [receipt, moved])).rejects.toThrow("Couldn't attach moved.png");
    // the first file was attached, so its copy was kept, and nothing was sent
    expect(agent.files.map((f) => f.name)).toEqual(["receipt.png"]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.sent()).toEqual([]);
    // the next message, from Home or from the chat, goes with its own words and nothing of the failed one
    await store.actions.sendTo("buddy", "and the tax?");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.sent()).toEqual(["and the tax?"]);
  });

  it("in the app's store, a box read once follows what the agent lists, and a refused choice says why and changes nothing", async () => {
    const agent = new StandInBuddyHost();
    agent.answer = null;
    const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) }));
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    await store.actions.loadAgentBox("buddy");
    expect(store.getState().agentBox.buddy).toMatchObject({ models: [], approval: "default" });
    await store.actions.send("hi");
    await vi.advanceTimersByTimeAsync(10);
    listed(agent);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().agentBox.buddy?.models.map((m) => m.id)).toEqual(["default", "opus", "haiku"]);
    expect(await store.actions.setAgentBox({ approval: "acceptEdits" }, "buddy")).toMatch(/not an approval level Manut offers/);
    expect(store.getState().agentBox.buddy?.approval).toBe("default");
    // Bypass, before its card was confirmed for this chat (item 356), is refused before it reaches the runtime
    expect(await store.actions.setAgentBox({ approval: "bypassPermissions" }, "buddy")).toBe("Bypass is turned on only from this chat's own approval menu, after its card.");
    expect(store.getState().agentBox.buddy?.approval).toBe("default");
    expect(agent.starts).toHaveLength(1);
    expect(await store.actions.setAgentBox({ model: "opus" }, "buddy")).toBeNull();
    expect(store.getState().agentBox.buddy?.model).toBe("opus");
    // a member's chat has none
    await store.actions.loadAgentBox("nam");
    expect(store.getState().agentBox.nam).toBeNull();
  });

  describe("a thread made with the picks of Home's box (item 248, `newThreadWith`)", () => {
    /** The app's store over Buddy's stand-in agent, after one message in the main chat so that the agent has listed its models. */
    async function started() {
      const { rt, agent } = await open();
      agent.answer = null;
      // watched before the store is made, so that every request it sends goes through the spy
      const request = vi.spyOn(rt, "request");
      const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
      await store.actions.init();
      await store.actions.send("hi");
      await vi.advanceTimersByTimeAsync(10);
      listed(agent);
      await vi.advanceTimersByTimeAsync(0);
      /** How many times the app asked the runtime to set a chat's box. */
      const sets = () => request.mock.calls.filter((call) => call[0] === "agent.set").length;
      return { store, agent, sets };
    }

    it("is set to them before its first message goes, the model once its agent has listed it, and the main chat keeps its own", async () => {
      const { store, agent } = await started();
      // away: made without opening it, as Cmd+Enter does
      const made = await store.actions.newThreadWith("buddy", "plan my sale", true, { choice: { model: "opus", effort: "max", approval: "plan" } });
      expect(made).toMatchObject({ refused: null });
      await vi.advanceTimersByTimeAsync(10);
      expect(agent.starts).toHaveLength(2);
      listed(agent, 2);
      await vi.advanceTimersByTimeAsync(0);
      expect(kinds(agent, 2)).toEqual(['{"kind":"mode","mode":"plan"}', '{"kind":"effort","effort":"max"}', '{"kind":"model","model":"opus"}', "send plan my sale"]);
      // Buddy's main chat was not the one picked for
      expect(kinds(agent, 1)).toEqual(["send hi"]);
      expect(store.getState().agentBox.buddy).not.toMatchObject({ approval: "plan" });
    });

    it("says in the thread that a pick was refused, and its first message still goes at the agent's own settings", async () => {
      const { store, agent } = await started();
      const made = await store.actions.newThreadWith("buddy", "plan my sale", true, { choice: { approval: "bypassPermissions" } });
      expect(made).toMatchObject({ refused: null });
      await vi.advanceTimersByTimeAsync(10);
      expect(kinds(agent, 2)).toEqual(["send plan my sale"]);
      const items = store.getState().chats[`fold:buddy:${made!.thread}`].items;
      expect(items.some((i) => i.kind === "system" && /^Not changed: .*only from this chat's own approval menu/.test(i.text))).toBe(true);
      // a new chat starts in Ask (item 356): its agent was started without Bypass
      expect(agent.starts[1]).not.toHaveProperty("mode");
    });

    it("asks the runtime to set nothing when nothing was picked, so no empty request can come back refused and be said in the thread", async () => {
      const { store, agent, sets } = await started();
      const made = await store.actions.newThreadWith("buddy", "plan my sale", true, { choice: {} });
      await vi.advanceTimersByTimeAsync(10);
      expect(sets()).toBe(0);
      expect(kinds(agent, 2)).toEqual(["send plan my sale"]);
      expect(store.getState().chats[`fold:buddy:${made!.thread}`].items.some((i) => i.kind === "system")).toBe(false);
    });
  });

  it("lists the agent's own commands and skills after the demo's in the / menu", async () => {
    const { rt, agent } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "session.commands", commands: [{ name: "price-check", description: "Check a price (user)", hint: "", kind: "skill", prefix: "/" }, { name: "approve", description: "not the demo's", hint: "", kind: "command", prefix: "/" }] });
    const names = (await rt.request("commands.list", { bot: "buddy" })).commands.map((c) => c.name);
    expect(names).toEqual(["approve", "clarify", "interview", "delegate", "shops", "price-check"]);
    expect((await rt.request("commands.list", { bot: "nam" })).commands.map((c) => c.name)).not.toContain("price-check");
  });

  it("shows the demo's commands as plain rows: no \"Demo:\" lead and no [fail] hint (item 306)", async () => {
    const { rt } = await open();
    const rows = (await rt.request("commands.list", { bot: "buddy" })).commands;
    expect(rows.length).toBeGreaterThan(0);
    for (const c of rows) {
      expect(c.description).not.toMatch(/^Demo:/);
      expect(c.hint).not.toContain("[fail]");
    }
  });

  // Buddy's choices past a restart (item 248). What the box chose for a chat is kept in this page's storage, and a Buddy made
  // over the same storage, as the app is when it starts anew, puts it back. "Buddy's choices" here are the box's model,
  // effort and approval level (row 80), not the cards Buddy shows, which are never kept (so none can be answered twice).
  describe("kept past a restart (item 248)", () => {
    /** A page storage that outlives the Buddy made over it, as the page's own does when the app restarts. */
    const pageStorage = (seed?: unknown) => {
      const data = new Map<string, string>(seed === undefined ? [] : [[PICKS_KEY, typeof seed === "string" ? seed : JSON.stringify(seed)]]);
      return {
        data,
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      };
    };
    type PageStore = ReturnType<typeof pageStorage>;
    /** The app started over `storage` with a new agent, as the shell starts one: nothing running, nothing listed yet. */
    async function start(storage: PageStore, agent = new StandInBuddyHost()) {
      agent.answer = null;
      const host = new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent, { store: storage, lasts: lastsAcrossRuns }) });
      const rt = new MockRuntime(host);
      await rt.connect();
      return { rt, agent, raw: rt.request.bind(rt) as unknown as Raw };
    }
    /** What the storage holds now, as the choices of each chat that is kept, oldest chosen first. */
    const kept = (storage: PageStore) => (JSON.parse(storage.data.get(PICKS_KEY) ?? "null") as { v: number; picks: [string, Record<string, string>][] } | null);
    /** The first message in a new app: it starts the agent, which lists what it offers. */
    async function started(run: Awaited<ReturnType<typeof start>>, text = "hi") {
      await run.rt.request("chat.send", { bot: "buddy", text });
      await vi.advanceTimersByTimeAsync(10);
      listed(run.agent);
    }

    it("puts the main chat's model, effort and approval level back after a restart, and sets the new agent to them before its first message", async () => {
      const storage = pageStorage();
      const first = await start(storage);
      await started(first, "the invoice for Somchai is 4471");
      await first.rt.request("agent.set", { bot: "buddy", model: "haiku", effort: "low", approval: "plan" });
      // what is kept is those three choices of that chat, and nothing of what was said in it
      expect(kept(storage)).toEqual({ v: 1, picks: [["buddy", { approval: "plan", effort: "low", model: "haiku" }]] });
      expect(storage.data.get(PICKS_KEY)).not.toMatch(/Somchai|4471/);
      // the app starts anew: a new Buddy over the same storage, and an agent that has listed nothing
      const again = await start(storage);
      expect(await box(again.rt)).toMatchObject({ models: [], model: "haiku", effort: "low", effortPicked: true, approval: "plan", running: "" });
      await again.rt.request("chat.send", { bot: "buddy", text: "next" });
      await vi.advanceTimersByTimeAsync(10);
      expect(kinds(again.agent, 1)).toEqual(['{"kind":"mode","mode":"plan"}', '{"kind":"effort","effort":"low"}']);
      listed(again.agent, 1);
      await vi.advanceTimersByTimeAsync(0);
      expect(kinds(again.agent, 1)).toEqual(['{"kind":"mode","mode":"plan"}', '{"kind":"effort","effort":"low"}', '{"kind":"model","model":"haiku"}', "send next"]);
    });

    it("lets go of a kept model or effort the agent no longer lists once it lists, keeps the rest, and never sends the model", async () => {
      const storage = pageStorage({ v: 1, picks: [["buddy", { model: "opus-retired", effort: "turbo", approval: "plan" }]] });
      const run = await start(storage);
      // before the agent has listed there is nothing to check a name against: the choices show as kept
      expect(await box(run.rt)).toMatchObject({ model: "opus-retired", effort: "turbo", approval: "plan" });
      await run.rt.request("chat.send", { bot: "buddy", text: "hi" });
      await vi.advanceTimersByTimeAsync(10);
      listed(run.agent, 1);
      await vi.advanceTimersByTimeAsync(0);
      // the box shows what the agent runs, not a name it does not offer; the level that was kept stays
      expect(await box(run.rt)).toMatchObject({ model: "", effort: "high", approval: "plan" });
      expect((await box(run.rt)).effortPicked).toBeUndefined();
      expect(kept(storage)).toEqual({ v: 1, picks: [["buddy", { approval: "plan" }]] });
      expect(run.agent.inputs.filter((x) => x.input.kind === "model")).toEqual([]);
    });

    it("never brings back Bypass or a level Manut does not offer, whatever the storage holds", async () => {
      for (const approval of ["acceptEdits", "bypassPermissions", "dontAsk", "full-access", "--dangerously-skip-permissions"]) {
        const run = await start(pageStorage({ v: 1, picks: [["buddy", { approval, effort: "low" }]] }));
        expect((await box(run.rt)).approval).toBe("default");
        await run.rt.request("chat.send", { bot: "buddy", text: "hi" });
        await vi.advanceTimersByTimeAsync(10);
        // the effort that read as a choice goes; no level goes at all, so the agent stays in asking first
        expect(kinds(run.agent, 1)).toEqual(['{"kind":"effort","effort":"low"}', "send hi"]);
      }
    });

    it("keeps what the agent took the level back to, not the plan it left", async () => {
      const storage = pageStorage();
      const first = await start(storage);
      await started(first);
      await first.rt.request("agent.set", { bot: "buddy", approval: "plan" });
      first.agent.emit(1, { event: "session.info", mode: "plan" });
      expect(kept(storage)?.picks[0][1].approval).toBe("plan");
      // the person says yes to the plan: Claude Code goes back to asking first by itself, and that is what is kept
      first.agent.emit(1, { event: "session.info", mode: "default" });
      expect(kept(storage)?.picks[0][1].approval).toBe("default");
      expect((await box((await start(storage)).rt)).approval).toBe("default");
    });

    it("does not keep a choice the shell refused", async () => {
      const storage = pageStorage();
      const first = await start(storage);
      await started(first);
      // the shell checks again what the page's list let through (buddy_chat::check), and here refuses the effort
      const real = first.agent.buddyInput.bind(first.agent);
      first.agent.buddyInput = async (id, input) => {
        if (input.kind === "effort") throw new Error("not an effort level Claude Code has");
        return real(id, input);
      };
      await first.rt.request("agent.set", { bot: "buddy", effort: "low", approval: "plan" });
      await vi.advanceTimersByTimeAsync(0);
      expect(kept(storage)).toEqual({ v: 1, picks: [["buddy", { approval: "plan" }]] });
      expect(await box((await start(storage)).rt)).toMatchObject({ effort: "", approval: "plan" });
    });

    it("keeps nothing of a thread: a thread made after a restart, given the same id, starts empty", async () => {
      const storage = pageStorage();
      const first = await start(storage);
      const made = (await first.raw("thread.create", { bot: "buddy", key: "t1" })).thread as string;
      await started(first);
      await first.rt.request("agent.set", { bot: "buddy", session: made, model: "opus", approval: "plan" });
      await first.rt.request("agent.set", { bot: "buddy", approval: "plan" });
      expect(await box(first.rt, made)).toMatchObject({ model: "opus", approval: "plan" });
      expect(kept(storage)?.picks.map(([key]) => key)).toEqual(["buddy"]);
      // the app starts anew, and the first thread it makes is given that id again
      const again = await start(storage);
      const next = (await again.raw("thread.create", { bot: "buddy", key: "t1" })).thread as string;
      expect(next).toBe(made);
      expect(await box(again.rt, next)).toMatchObject({ model: "", effort: "", approval: "default" });
      // the main chat's own came back
      expect((await box(again.rt)).approval).toBe("plan");
    });

    it("starts a chat of its own with the AI kept for the main chat, keeps nothing of that chat, and drops what the agent no longer lists (item 383c4b)", async () => {
      const seed = { v: 1, picks: [["buddy", { model: "haiku", effort: "low", approval: "plan" }]] };
      const storage = pageStorage(seed);
      const run = await start(storage);
      const made = (await run.raw("thread.create", { bot: "buddy", key: "t1" })).thread as string;
      expect(await box(run.rt, made)).toMatchObject({ model: "haiku", effort: "low", effortPicked: true, approval: "default" });
      expect(kept(storage)).toEqual(seed);
      // a kept name the agent has dropped since goes from both chats once it lists, and is never sent
      const old = await start(pageStorage({ v: 1, picks: [["buddy", { model: "opus-retired", effort: "low" }]] }));
      const other = (await old.raw("thread.create", { bot: "buddy", key: "t1" })).thread as string;
      await old.rt.request("chat.send", { bot: "buddy", session: other, text: "hi" });
      await vi.advanceTimersByTimeAsync(10);
      listed(old.agent, 1);
      await vi.advanceTimersByTimeAsync(0);
      expect(await box(old.rt, other)).toMatchObject({ model: "", effort: "low" });
      expect((await box(old.rt)).model).toBe("");
      expect(kinds(old.agent, 1)).toEqual(['{"kind":"effort","effort":"low"}', "send hi"]);
    });

    it("keeps only the chats that exist again at the next start: a bot's main chat, not a thread or a folder chat", () => {
      expect(lastsAcrossRuns("buddy")).toBe(true);
      expect(lastsAcrossRuns("buddy\u0000thread-1")).toBe(false);
      expect(lastsAcrossRuns("buddy\u0000f-2")).toBe(false);
    });

    it("goes on with its choices for this run when the page's storage cannot be read or written", async () => {
      const blocked = () => {
        throw new Error("blocked");
      };
      const agent = new StandInBuddyHost();
      const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent, { store: { getItem: blocked, setItem: blocked, removeItem: blocked }, lasts: lastsAcrossRuns }) }));
      await rt.connect();
      await rt.request("agent.set", { bot: "buddy", approval: "plan" });
      expect((await box(rt)).approval).toBe("plan");
    });

    it("keeps at most PICKS_MAX chats, the one chosen in longest ago going first", () => {
      const storage = pageStorage();
      const mind = new AgentBuddy(() => new StandInBuddyHost(), { store: storage, lasts: () => true });
      for (let k = 0; k < PICKS_MAX + 10; k++) mind.set(`c${k}`, { approval: "plan" });
      expect(kept(storage)?.picks).toHaveLength(PICKS_MAX);
      expect(kept(storage)?.picks[0][0]).toBe("c10");
      // a chat chosen in again moves to the newest place, so the next one in lets go of the one after it
      mind.set("c10", { approval: "default" });
      mind.set(`c${PICKS_MAX + 10}`, { approval: "plan" });
      const keys = kept(storage)?.picks.map(([key]) => key) ?? [];
      expect(keys).toHaveLength(PICKS_MAX);
      expect(keys).toContain("c10");
      expect(keys).not.toContain("c11");
    });

    describe("reading what was kept", () => {
      const main = (key: string) => !key.includes("\u0000");
      it("reads nothing from text that is not the kept form", () => {
        for (const raw of [null, "", "not json", "[]", "7", '{"v":2,"picks":[["buddy",{"approval":"plan"}]]}', '{"v":1}', '{"v":1,"picks":{"buddy":{"approval":"plan"}}}'])
          expect([...parsePicks(raw, main)]).toEqual([]);
      });

      it("takes only the fields that read as a choice, and only for chats that last", () => {
        const raw = JSON.stringify({
          v: 1,
          picks: [
            ["buddy", { model: "opus", effort: "low", approval: "plan", text: "what was said" }],
            ["buddy\u0000thread-1", { approval: "plan" }],
            ["nam", { approval: "acceptEdits", model: 7, effort: "x".repeat(101) }],
            [7, { approval: "plan" }],
            ["kami", "plan"],
          ],
        });
        expect([...parsePicks(raw, main)]).toEqual([["buddy", { model: "opus", effort: "low", approval: "plan" }]]);
      });

      it("never reads more than PICKS_MAX chats, the newest chosen kept, and a chat named twice keeps its later entry", () => {
        const many = Array.from({ length: PICKS_MAX + 10 }, (_, k) => [`c${k}`, { approval: "plan" }]);
        const read = parsePicks(JSON.stringify({ v: 1, picks: [...many, ["c0", { approval: "default" }]] }), main);
        expect(read.size).toBe(PICKS_MAX);
        expect([...read.keys()].at(-1)).toBe("c0");
        expect(read.get("c0")).toEqual({ approval: "default" });
        expect(read.has("c10")).toBe(false);
      });
    });
  });
});

describe("Manut, when no agent can answer", () => {
  it("with no coding agent installed, says so and what to do, and never answers as if it could", async () => {
    const { rt, agent, of, said } = await open(new StandInBuddyHost([]));
    expect((await rt.request("bots.list", {})).bots.find((b) => b.name === "buddy")).toMatchObject({ model: "No coding agent", provider: "" });
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(100);
    expect(agent.starts).toEqual([]);
    expect(said()).toEqual([t("buddy.none", { cmd: "claude auth login" })]);
    expect(said()[0]).toMatch(/Claude Code works: its install line is in the Code page's \+ menu, under More agents/);
    expect(of("turn.end")).toEqual([expect.objectContaining({ outcome: "error" })]);
    expect(said().join(" ")).not.toMatch(/sample answer|You said/i);
  });

  it("with only Codex, says Codex is there but cannot answer as Manut yet", async () => {
    const { rt, said } = await open(new StandInBuddyHost(["codex"]));
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(100);
    expect(said()[0]).toContain("Codex is on this computer, but I cannot answer through it yet.");
  });

  it("with Claude Code signed out, says to sign in with its own command", async () => {
    const { rt, agent, of, said } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "turn.start" });
    agent.emit(1, { event: "turn.end", outcome: "error", error: CLAUDE_SIGNED_OUT });
    expect(said()).toEqual(["Claude Code is not signed in, so I cannot answer yet. Run claude auth login in a terminal and sign in, then send your message again."]);
    expect(of("turn.end")).toEqual([expect.objectContaining({ outcome: "error" })]);
  });

  it("with a Claude Code too old for Manut's start, says to update it", async () => {
    const { rt, agent, said } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    agent.emit(1, { event: "exit", code: 1, error: "error: unknown option '--append-system-prompt-file'" });
    expect(said()).toEqual(["Claude Code on this computer is too old to answer as Manut. Update it with npm i -g @anthropic-ai/claude-code, then send your message again."]);
    // the next message starts a new agent
    agent.answer = (text) => `Answered: ${text}`;
    await rt.request("chat.send", { bot: "buddy", text: "again" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(agent.starts).toHaveLength(2);
  });

  it("says in the person's language, and in the agent's own words, why it could not answer", () => {
    setLang("ko");
    expect(whySaid("claude", CLAUDE_SIGNED_OUT)).toBe(t("buddy.signedOut", { agent: "Claude Code", cmd: "claude auth login" }));
    expect(noneSaid([])).toBe(t("buddy.none", { cmd: "claude auth login" }));
    setLang("en");
    expect(whySaid("claude", "You've hit your limit · resets 5pm")).toBe("Claude Code could not answer this time. It said: You've hit your limit · resets 5pm\n\nSend your message again to try once more.");
    expect(whySaid("claude", "")).toBe("Claude Code stopped before it answered. Send your message again to try once more.");
    expect(withBefore([{ role: "assistant", text: "Hi, I'm Manut." }], "hi")).toBe("hi");
  });

  it("names Claude Code once it is installed, and tells the app to read the team again", async () => {
    const agent = new StandInBuddyHost([]);
    const { rt, events } = await open(agent);
    agent.installed = ["claude"];
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(events).toContainEqual({ event: "bots.update", bot: "buddy" });
    expect((await rt.request("bots.list", {})).bots.find((b) => b.name === "buddy")).toMatchObject({ model: "Claude Code" });
    expect(agent.sent()).toEqual(["hi"]);
  });
});

describe("Manut's welcome", () => {
  it("is in the person's language and says how Manut answers, with no sample answer on offer", () => {
    setLang("ja");
    const host = new MockHost({ now: () => T0 });
    const welcome = (host.handle("chat.open", { bot: "buddy" }) as { messages: { text: string }[] }).messages[0].text;
    expect(welcome).toBe(t("buddy.hello"));
    setLang("en");
    host.reset();
    const en = (host.handle("chat.open", { bot: "buddy" }) as { messages: { text: string }[] }).messages[0].text;
    expect(en).toMatch(/I answer through a coding agent you already have on this computer, such as Claude Code/);
    expect(en).not.toMatch(/sample answer/i);
  });
});

// Item 356: Auto and Bypass for Buddy, on item 355's rules. Auto is a level like Plan, set on the running process and kept past a
// restart; Bypass is a start of its own, never kept, and goes with the process it started.
describe("Auto and Bypass in Manut's chat (item 356)", () => {
  const box = async (rt: MockRuntime, session?: string) => (await rt.request("agent.box", session ? { bot: "buddy", session } : { bot: "buddy" })).box!;
  const modes = (agent: StandInBuddyHost) => agent.inputs.filter((x) => x.input.kind === "mode").map((x) => (x.input.kind === "mode" ? x.input.mode : ""));
  /** One answered message, so a process runs and sits idle between answers. */
  async function answered(rt: MockRuntime, text = "hi") {
    await rt.request("chat.send", { bot: "buddy", text });
    await vi.advanceTimersByTimeAsync(1_500);
  }

  it("sets Auto on the running process, as Plan is, and never sends Bypass to one", async () => {
    const { rt, agent } = await open();
    await answered(rt);
    await rt.request("agent.set", { bot: "buddy", approval: "auto" });
    await vi.advanceTimersByTimeAsync(0);
    expect(modes(agent)).toEqual(["auto"]);
    expect(agent.starts).toHaveLength(1);
  });

  it("starts the conversation again in Bypass on its next message, handed what was said, and the box says Bypass", async () => {
    const { rt, agent } = await open();
    await answered(rt, "the invoice is 4471");
    await rt.request("agent.set", { bot: "buddy", approval: "bypassPermissions" });
    // the idle process went, and nothing new started yet
    expect(agent.closed).toEqual([1]);
    expect(agent.starts).toHaveLength(1);
    expect((await box(rt)).approval).toBe("bypassPermissions");
    await answered(rt, "go on");
    expect(agent.starts.map((s) => s.mode)).toEqual([undefined, "bypassPermissions"]);
    // its first message carries the conversation, and no level goes to it as an input
    expect(agent.sent(2)[0]).toMatch(/Earlier in this conversation[\s\S]*the invoice is 4471[\s\S]*go on$/);
    expect(modes(agent)).toEqual([]);
    agent.emit(2, { event: "session.info", mode: "bypassPermissions" });
    expect((await box(rt)).approval).toBe("bypassPermissions");
  });

  it("is turned on between answers only: while one runs it is refused and nothing is closed", async () => {
    const { rt, agent } = await open();
    agent.answer = null;
    await rt.request("chat.send", { bot: "buddy", text: "hi" });
    await vi.advanceTimersByTimeAsync(10);
    await expect(rt.request("agent.set", { bot: "buddy", approval: "bypassPermissions" })).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(/wait for the answer to finish/) });
    expect(agent.closed).toEqual([]);
    expect((await box(rt)).approval).toBe("default");
  });

  it("goes back to the level it was at, with the reason, when the shell refuses the Bypass start, and answers there", async () => {
    const agent = new StandInBuddyHost();
    const { rt, said } = await open(agent);
    await answered(rt);
    await rt.request("agent.set", { bot: "buddy", approval: "auto" });
    agent.emit(1, { event: "session.info", mode: "auto" });
    await rt.request("agent.set", { bot: "buddy", approval: "bypassPermissions" });
    agent.refuseBypass = "Bypass is turned on only from this chat's own approval menu in the main window";
    await answered(rt, "go on");
    expect(said().some((x) => x.includes("Bypass was not turned on. You can try again. Reason: Bypass is turned on only from this chat's own approval menu in the main window"))).toBe(true);
    // one refused Bypass start, then one in Ask, set back to Auto before the message went
    expect(agent.starts.map((s) => s.mode)).toEqual([undefined, undefined]);
    expect((await box(rt)).approval).toBe("auto");
    expect(modes(agent)).toEqual(["auto", "auto"]);
    expect(agent.sent(2)).toHaveLength(1);
  });

  it("goes with the process it started: one that ends or is closed leaves the conversation in Ask", async () => {
    const { rt, agent } = await open();
    await answered(rt);
    await rt.request("agent.set", { bot: "buddy", approval: "bypassPermissions" });
    await answered(rt, "go on");
    agent.emit(2, { event: "exit", code: 0 });
    expect((await box(rt)).approval).toBe("default");
    await answered(rt, "again");
    expect(agent.starts.map((s) => s.mode)).toEqual([undefined, "bypassPermissions", undefined]);
  });

  it("is left with the level the person picks next, sent to the process as any level is", async () => {
    const { rt, agent } = await open();
    await answered(rt);
    await rt.request("agent.set", { bot: "buddy", approval: "bypassPermissions" });
    await answered(rt, "go on");
    await rt.request("agent.set", { bot: "buddy", approval: "default" });
    await vi.advanceTimersByTimeAsync(0);
    expect(modes(agent)).toEqual(["default"]);
    expect(agent.starts).toHaveLength(2);
  });

  it("names the MCP servers the agent connected, not Manut's computer use or one that did not connect, up to its limit", async () => {
    const { rt, agent } = await open();
    await answered(rt);
    agent.emit(1, { event: "session.info", mcp: [{ name: "github", status: "connected" }, { name: "manut-computer", status: "connected" }, { name: "slack", status: "needs_auth" }, { name: "github", status: "connected" }, { name: "", status: "connected" }] });
    expect((await box(rt)).servers).toEqual({ names: ["github"], more: false });
    const many = Array.from({ length: SERVERS_MAX + 1 }, (_, i) => ({ name: `s${i}`, status: "connected" }));
    agent.emit(1, { event: "session.info", mcp: many });
    const b = await box(rt);
    expect(b.servers?.names).toHaveLength(SERVERS_MAX);
    expect(b.servers?.more).toBe(true);
    agent.emit(1, { event: "session.info", mcp: many.slice(0, SERVERS_MAX) });
    expect((await box(rt)).servers?.more).toBe(false);
  });

  it("keeps Auto past a restart but never Bypass (item 248)", async () => {
    // an effort kept by an earlier run, so the test can see what else is kept beside the level
    const data = new Map<string, string>([[PICKS_KEY, JSON.stringify({ v: 1, picks: [["buddy", { effort: "low" }]] })]]);
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const agent = new StandInBuddyHost();
    const kept = new AgentBuddy(() => agent, { store: storage, lasts: lastsAcrossRuns });
    kept.set("buddy", { approval: "auto" });
    expect(JSON.parse(data.get(PICKS_KEY)!).picks).toEqual([["buddy", { approval: "auto", effort: "low" }]]);
    kept.set("buddy", { approval: "bypassPermissions" });
    // the chat keeps Bypass for this run, but what is kept for the next is the rest of its choices
    expect(kept.box("buddy").approval).toBe("bypassPermissions");
    expect(JSON.parse(data.get(PICKS_KEY)!).picks).toEqual([["buddy", { effort: "low" }]]);
    expect(new AgentBuddy(() => agent, { store: storage, lasts: lastsAcrossRuns }).box("buddy").approval).toBe("default");
    expect(parsePicks(JSON.stringify({ v: 1, picks: [["buddy", { approval: "auto" }]] }), lastsAcrossRuns).get("buddy")).toEqual({ approval: "auto" });
    expect(parsePicks(JSON.stringify({ v: 1, picks: [["buddy", { approval: "bypassPermissions" }]] }), lastsAcrossRuns).size).toBe(0);
  });

  it("puts the folder in the home's own separator", () => {
    expect(buddyFolder("/Users/you")).toBe("/Users/you/.manut/buddy/chat");
    expect(buddyFolder("/Users/you/")).toBe("/Users/you/.manut/buddy/chat");
    expect(buddyFolder("C:\\Users\\you")).toBe("C:\\Users\\you\\.manut\\buddy\\chat");
  });
});

// Item 356, call 3: the card is asked once per chat, keyed by the workspace and the chat, and every road to the runtime passes it.
describe("Bypass's card, once per chat and workspace (item 356)", () => {
  it("is asked again in another chat and in another workspace, and forgets its oldest past the limit", () => {
    const skips = skipConfirmations(3);
    expect(mayPick("ws1", "buddy", "bypassPermissions", skips)).toBe(false);
    skips.add("ws1", "buddy");
    expect(mayPick("ws1", "buddy", "bypassPermissions", skips)).toBe(true);
    expect(mayPick("ws1", "fold:buddy:t1", "bypassPermissions", skips)).toBe(false);
    expect(mayPick("ws2", "buddy", "bypassPermissions", skips)).toBe(false);
    expect(mayPick(null, "buddy", "bypassPermissions", skips)).toBe(false);
    // every other level goes as before, confirmed or not
    for (const level of ["default", "plan", "auto", undefined]) expect(mayPick("ws2", "x", level, skips)).toBe(true);
    for (const chat of ["a", "b", "c"]) skips.add("ws1", chat);
    expect(mayPick("ws1", "buddy", "bypassPermissions", skips)).toBe(false);
  });

  it("lets the app's store set Bypass only once the card was confirmed for that chat, and the level stays exactly as it was until then", async () => {
    const agent = new StandInBuddyHost();
    const rt = new MockRuntime(new MockHost({ now: () => T0, buddy: new AgentBuddy(() => agent) }));
    const store = createStore(rt, { now: () => T0 * 1000, firstRoster: "all" });
    await store.actions.init();
    await store.actions.send("hi");
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await store.actions.setAgentBox({ approval: "auto" }, "buddy")).toBeNull();
    // Cancel on the card sends nothing; a caller that skipped it is refused, and Auto stays
    expect(await store.actions.setAgentBox({ approval: "bypassPermissions" }, "buddy")).toMatch(/after its card/);
    expect(store.getState().agentBox.buddy?.approval).toBe("auto");
    expect(agent.closed).toEqual([]);
    buddySkips.add(store.getState().shops?.current ?? null, "buddy");
    try {
      expect(await store.actions.setAgentBox({ approval: "bypassPermissions" }, "buddy")).toBeNull();
      expect(store.getState().agentBox.buddy?.approval).toBe("bypassPermissions");
      // the same chat again needs no card, and a thread of it does
      expect(mayPick(store.getState().shops?.current ?? null, "buddy", "bypassPermissions")).toBe(true);
      expect(mayPick(store.getState().shops?.current ?? null, "fold:buddy:t1", "bypassPermissions")).toBe(false);
    } finally {
      buddySkips.clear();
    }
  });
});

describe("Manut's facts in Practice, once the owner settles a doubt (item 237w)", () => {
  it("uses only the side the owner picked, and a fact to check once they say Still true", async () => {
    const { rt, agent } = await open();
    const facts = (await rt.request("memory.list", {})).facts;
    const eight = facts.find((f) => f.text === "Open until 8 pm on weekdays")!;
    const website = facts.find((f) => f.text === "A website takes about 3 weeks")!;
    const shop = (await rt.request("memory.list", {})).shop;
    await rt.request("memory.pick", { shop, fact: eight.id });
    await rt.request("memory.confirm", { shop, fact: website.id });
    await rt.request("chat.send", { bot: "buddy", text: "When do we close?" });
    await vi.advanceTimersByTimeAsync(1_500);
    const prompt = agent.starts[0].prompt;
    expect(prompt).toContain("Open until 8 pm on weekdays");
    expect(prompt).toContain("A website takes about 3 weeks");
    expect(prompt).not.toContain("Open until 6 pm");
  });
});

describe("Manut's facts in Practice, kept before item 364 with words that look private (item 378)", () => {
  /** Puts facts in Practice's memory as a build from before item 364 left them (every way in refuses such words today). */
  function keepFromBefore(host: MockHost, staged: Pick<Fact, "text" | "status">[]): void {
    const h = host as unknown as { memory: MemoryState };
    const at = (T0 - 86_400) * 1000;
    const facts = staged.map((one, i): Fact => ({ id: `f${h.memory.nextId + i}`, text: one.text, status: one.status, createdAt: at, updatedAt: at, source: { kind: "owner" } }));
    h.memory = { ...h.memory, facts: [...h.memory.facts, ...facts], nextId: h.memory.nextId + staged.length };
  }

  it("never hands the agent such a fact, confirmed or not, and still hands it the rest of what the team knows", async () => {
    const { rt, host, agent } = await open();
    keepFromBefore(host, [
      { text: "Wifi password: qz8a-Candle2026", status: "confirmed" },
      { text: "Deposits go to card 4111 1111 1111 1111 (qz8b)", status: "confirmed" },
      { text: "Owner's ID 1-2345-67890-12-1 qz8c", status: "confirmed" },
    ]);
    await rt.request("chat.send", { bot: "buddy", text: "What do you know about us?" });
    await vi.advanceTimersByTimeAsync(1_500);
    const prompt = agent.starts[0].prompt;
    expect(prompt).toContain("Rush work costs 25% more");
    expect(prompt).not.toMatch(/qz8[a-c]|Candle2026|4111 1111|1-2345/);
  });
});

describe("AgentBuddy computer-use registration lifecycle", () => {
  it("clears registration on unexpected exit and never lets a late start rejection wipe a newer chat", async () => {
    const redirect = vi.fn(async (_scope: string) => {});
    setComputerRunHost({
      listen: async () => () => {},
      stop: vi.fn(async () => {}),
      redirect,
    });
    try {
      // 1. Unexpected exit clears the computer-use chat registration.
      const agent = new StandInBuddyHost();
      const { rt } = await open(agent);
      await rt.request("chat.send", { bot: "buddy", text: "hi" });
      await vi.advanceTimersByTimeAsync(1_500);

      const busyBuddy = reduce(initialState(), { type: "event", ev: { event: "turn.start", bot: "buddy" }, now: 1000 });
      onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "u1", text: "steer", now: 1001, held: true }, busyBuddy);
      expect(redirect).toHaveBeenCalledWith("buddy:1");
      redirect.mockClear();

      agent.emit(1, { event: "exit", error: "crashed" });
      onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "u2", text: "after exit", now: 1002, held: true }, busyBuddy);
      expect(redirect).not.toHaveBeenCalled();

      // 2. A late rejection from a closed start must never clear a newer active chat registration for the same key.
      let rejectFirst!: (err: Error) => void;
      const firstStart = new Promise<number>((_res, rej) => {
        rejectFirst = rej;
      });
      let markFirstCalled!: () => void;
      const firstCalled = new Promise<void>((res) => {
        markFirstCalled = res;
      });
      let markSecondResolved!: () => void;
      const secondResolved = new Promise<void>((res) => {
        markSecondResolved = res;
      });
      let startCalls = 0;
      const racyHost = new StandInBuddyHost();
      const origStart = racyHost.buddyStart.bind(racyHost);
      racyHost.buddyStart = (ag, prompt, onEvent, mode, disallowed) => {
        startCalls += 1;
        if (startCalls === 1) {
          markFirstCalled();
          return firstStart;
        }
        const p = origStart(ag, prompt, onEvent, mode, disallowed);
        void p.then(() => markSecondResolved());
        return p;
      };

      const mind = new AgentBuddy(() => racyHost);
      const noopOut = {
        step: () => {},
        say: () => {},
        ask: () => {},
        question: () => {},
        withdrawn: () => {},
        end: () => {},
      };
      mind.send({ key: "buddy", text: "first", before: [], prompt: "p" }, noopOut);
      await firstCalled;
      // Close the hanging start and launch a fresh active chat for the same key.
      mind.close("buddy");
      mind.send({ key: "buddy", text: "second", before: [], prompt: "p" }, noopOut);
      await secondResolved;
      await Promise.resolve();

      // Now the stale first start finally rejects: it must NOT wipe chat 1's active registration.
      rejectFirst(new Error("late start failure"));
      await Promise.resolve();
      await Promise.resolve();

      onChatMessageForComputer({ type: "local.user", bot: "buddy", id: "u3", text: "redirect live", now: 1003, held: true }, busyBuddy);
      expect(redirect).toHaveBeenCalledWith("buddy:1");
    } finally {
      setComputerRunHost(null);
    }
  });
});
