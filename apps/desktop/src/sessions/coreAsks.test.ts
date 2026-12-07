// Item 216 in the sessions store: an ask of a chat the app's own process runs is answered in the core (`core_answer`), where it is
// an approval-core record decided once and only then delivered (`session_core/agent_asks.rs`, whose own tests run the real store
// against a stand-in agent). A stand-in core here decides as that one does, so these pin the page's half: every surface's answer
// goes there through respond.ts with who decided, none through `chat_input`, and each receipt reads as the card's words. A lane the
// terminal helper keeps is still answered under the page's own record of its asks.
import { beforeEach, expect, test, vi } from "vitest";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "./sessions";
import { MockHost, type ChatEvent, type ChatInput, type CoreAnswer, type CoreReceipt, type SessionHost } from "./host";
import type { SavedSession } from "../app/resume";
import { setLang, t as tr } from "../i18n";
import { settleApprovalOutcome } from "../chat/cards/respond";
import { answerInCore, receiptError } from "./coreAnswer";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const SESSION = "11111111-2222-4333-8444-555555555555";
const ask = (rid: string): ChatEvent => ({ event: "approval.request", request_id: rid, title: "Allow Write?", command: "", choices: ["deny", "once", "session"] });
const question = (rid: string): ChatEvent => ({ event: "clarify.request", request_id: rid, question: "Which file?" });
const saved: SavedSession = { id: "s1", agent: "claude", cwd: "/w/project", startedAt: 1, running: true, view: "chat", agentSession: SESSION };
const card = (rid: string) => ({ id: `approval-${rid}`, request_id: rid });

beforeEach(() => {
  setLang("en");
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});

/** A shell that runs chat 7 of the app's own process for session s1, which this page takes up after a reload, with a stand-in core
 *  that settles each ask once. */
async function rig(options: { replay?: ChatEvent[]; undelivered?: boolean } = {}) {
  const g: ConstructorParameters<typeof MockHost>[0] = { __manutMockAgents: ["claude", "codex"] };
  const host: SessionHost = new MockHost(g);
  host.reset = async () => {};
  host.chatList = async () => [{ id: 7, session: "s1", agent: "claude", exited: false }];
  let sink: (e: ChatEvent) => void = () => {};
  host.chatAdopt = async (id: number, _session: string, on: (e: ChatEvent) => void) => {
    sink = on;
    on({ event: "session.kept", history_missing: false, idle: false, adopted: true, local: true });
    for (const [n, e] of (options.replay ?? []).entries()) on({ ...e, replay: true, daemon_event: `chat-7:${n + 1}` });
    on({ event: "session.live" });
    return id;
  };
  const written: ChatInput[] = [];
  host.chatInput = async (_id: number, input: ChatInput) => { written.push(input); };
  // the core: the first valid answer settles an ask, every other hears who decided; a delivery that fails stays decided
  const decided = new Map<string, string>();
  const answers: CoreAnswer[] = [];
  host.coreAnswer = async (_id: number, command: CoreAnswer): Promise<CoreReceipt> => {
    answers.push(command);
    await new Promise<void>((done) => setTimeout(done, 0));
    const by = decided.get(command.request_id);
    if (by) return { status: "refused", code: "already_decided", decided_by: by };
    decided.set(command.request_id, command.by);
    if (options.undelivered) {
      sink({ event: "prompt.expired", request_id: command.request_id, reason: "cancelled", undelivered: true });
      return { status: "undelivered", why: "the agent is not reading its input" };
    }
    return { status: "accepted" };
  };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  sessions.restore([saved]);
  for (let i = 0; i < 8; i++) await new Promise<void>((done) => setTimeout(done, 0));
  return { store, sessions, written, answers, live: (e: ChatEvent) => sink(e) };
}

test("an ask answered from the card, the phone and a window at once settles once in the core, with who decided", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }, ask("r1")] });
  const outcomes = await Promise.all([
    settleApprovalOutcome(t.store, "agent:s1", card("r1"), "once", undefined, { from: "card" }),
    settleApprovalOutcome(t.store, "agent:s1", card("r1"), "deny", "phone:dev-7", { from: "phone" }),
    settleApprovalOutcome(t.store, "agent:s1", card("r1"), "once", undefined, { from: "window" }),
  ]);
  expect(outcomes.filter((o) => o.kind === "accepted")).toHaveLength(1);
  // the card's press went first and was the one the core took; the others heard it was decided, and sent nothing of their own
  expect(t.answers).toHaveLength(1);
  expect(t.answers[0]).toMatchObject({ request_id: "r1", option: "once", seen_revision: 1, by: "local:owner" });
  expect(t.written).toEqual([]);
  const item = t.store.getState().chats["agent:s1"]!.items.find((i) => i.kind === "approval");
  expect(item).toMatchObject({ resolved: "once" });
});

test("a paired phone's answer reaches the core with its device id", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }, ask("r1")] });
  const outcome = await settleApprovalOutcome(t.store, "agent:s1", card("r1"), "deny", "phone:dev-7", { from: "phone" });
  expect(outcome).toEqual({ kind: "accepted", choice: "deny" });
  expect(t.answers.map((a) => [a.option, a.by])).toEqual([["deny", "phone:dev-7"]]);
});

test("an ask asked live after the chat was taken up, and a question, are answered in the core and never through chat_input", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }] });
  t.live(ask("r2"));
  t.live(question("q1"));
  expect(await settleApprovalOutcome(t.store, "agent:s1", card("r2"), "session", undefined, { from: "home" })).toEqual({ kind: "accepted", choice: "session" });
  await t.store.actions.respondClarify("q1", "a.txt", "agent:s1");
  expect(t.answers.map((a) => [a.request_id, a.option, a.answer])).toEqual([["r2", "session", undefined], ["q1", "answer", "a.txt"]]);
  expect(t.written).toEqual([]);
});

test("an answer the core decided and could not deliver closes the card in its words, and is never sent again", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }, ask("r1")], undelivered: true });
  const first = await settleApprovalOutcome(t.store, "agent:s1", card("r1"), "once", undefined, { from: "card" });
  expect(first).toEqual({ kind: "unknown", words: tr("card.notDelivered") });
  const item = t.store.getState().chats["agent:s1"]!.items.find((i) => i.kind === "approval");
  expect(item).toMatchObject({ expired: "cancelled", expiredNote: tr("card.notDelivered") });
  // a second press finds the card over and sends nothing
  const again = await settleApprovalOutcome(t.store, "agent:s1", card("r1"), "once", undefined, { from: "card" });
  expect(again.kind).toBe("elsewhere");
  expect(t.answers).toHaveLength(1);
});

test("a lane the terminal helper keeps is answered under the page's own record of its asks, as before", async () => {
  // the mock's kept lane, as `daemonLanes.test.tsx` plays it: the helper hands the lane back, replaying its ask
  const g: ConstructorParameters<typeof MockHost>[0] = {
    __manutMockAgents: ["claude", "codex"], __manutMockDaemonOn: true,
    __manutMockKeptChats: { s1: { events: [{ event: "turn.start" }, ask("r1")] } },
  };
  const host: SessionHost = new MockHost(g);
  const answers: CoreAnswer[] = [];
  host.coreAnswer = async (_id: number, c: CoreAnswer): Promise<CoreReceipt> => { answers.push(c); return { status: "accepted" }; };
  const store = createStore(bridge);
  const sessions = createSessions(host, () => store);
  sessions.restore([{ ...saved, daemonKept: true }]);
  await vi.waitFor(() => expect(store.getState().chats["agent:s1"]?.items.some((i) => i.kind === "approval")).toBe(true));
  const results = await Promise.all([store.actions.respondApproval("r1", "once", "agent:s1"), store.actions.respondApproval("r1", "once", "agent:s1")]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(answers).toEqual([]);
  expect((g.__manutSessionCalls ?? []).filter((c) => c.op === "chat.input").map((c) => c.input)).toEqual([{ kind: "approve", request_id: "r1", choice: "once" }]);
});

test("each receipt reads as the runtime's word and the card's words", async () => {
  expect(receiptError({ status: "refused", code: "already_decided", decided_by: "phone:dev-7" })).toMatchObject({ code: "already_decided", message: tr("card.answeredElsewhere") });
  expect(receiptError({ status: "refused", code: "changed" })).toMatchObject({ code: "changed", message: tr("rt.ask.changed") });
  expect(receiptError({ status: "refused", code: "not_offered" })).toMatchObject({ code: "not_offered", message: tr("rt.ask.notOffered") });
  for (const code of ["not_found", "superseded", "expired"]) expect(receiptError({ status: "refused", code })).toMatchObject({ code, message: tr("rt.ask.gone") });
  expect(receiptError({ status: "refused", code: "invalid" })).toMatchObject({ code: "invalid", message: tr("card.notTaken") });
  expect(receiptError({ status: "undelivered", why: "x" })).toMatchObject({ code: "undelivered", message: tr("card.notDelivered") });
  // a call that failed on its way may have been decided: unknown, never refused; a chat the shell no longer runs has no ask
  const failing = (why: string) => ({ coreAnswer: async () => Promise.reject(why) });
  await expect(answerInCore(failing("ipc closed"), 7, { kind: "approve", request_id: "r", choice: "once" })).rejects.toMatchObject({ code: "unknown" });
  await expect(answerInCore(failing("no such session"), 7, { kind: "approve", request_id: "r", choice: "once" })).rejects.toMatchObject({ code: "not_found" });
  // each press is its own command
  const seen: CoreAnswer[] = [];
  const host = { coreAnswer: async (_id: number, c: CoreAnswer): Promise<CoreReceipt> => { seen.push(c); return { status: "accepted" }; } };
  await answerInCore(host, 7, { kind: "approve", request_id: "r", choice: "once" });
  await answerInCore(host, 7, { kind: "approve", request_id: "r", choice: "once" });
  expect(new Set(seen.map((c) => c.command_id)).size).toBe(2);
});

test("a press carries the stamp of the ask its surface showed, a question's too", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }] });
  t.live({ ...ask("r2"), ask_gen: 41 });
  t.live({ ...question("q1"), ask_gen: 42 });
  await settleApprovalOutcome(t.store, "agent:s1", { ...card("r2"), ask_gen: 41 }, "once", undefined, { from: "card" });
  await t.store.actions.respondClarify("q1", "a.txt", "agent:s1", 42);
  expect(t.answers.map((a) => [a.request_id, a.ask_gen])).toEqual([["r2", 41], ["q1", 42]]);
});

test("a press whose surface showed an older ask keeps that stamp, and one that showed none is sent with none", async () => {
  const t = await rig({ replay: [{ event: "turn.start" }] });
  // the page's store holds the replacement ask (stamp 51); a window that still showed the first (stamp 50) presses
  t.live({ ...ask("r3"), ask_gen: 51 });
  await settleApprovalOutcome(t.store, "agent:s1", { ...card("r3"), ask_gen: 50 }, "once", undefined, { from: "window" });
  t.live({ ...question("q2"), ask_gen: 61 });
  await t.store.actions.respondClarify("q2", "a.txt", "agent:s1");
  expect(t.answers.map((a) => [a.request_id, a.ask_gen])).toEqual([["r3", 50], ["q2", undefined]]);
});
