import { describe, expect, it, vi } from "vitest";
import { teamKey } from "../runtime";
import { MADE_SHOP } from "../runtime/mock/shops";
import { answerSlot, answerSoFar, activityText, chatRoute, createStore, FACES_KEY, folderKey, parseFaces, setChatRoute, initialState, MENU_PAGES, reduce, replyChipFor, selectTimeline, type Actions, type AppState, type BridgeLike, type MessageItem } from "./store";
import type { Away, BridgeEvent, ChatOpenResult } from "../lib/protocol";
import type { BridgeStatus } from "../lib/bridge";
import type { ResumeSnap } from "../app/resume";
import { durableThreadId, resetDurableThreads } from "../app/durableThreads";
import { replayTarget } from "../chat/parts/turnEnd";
import { AddUnsure } from "./teamAdd";
import { TEAM_WRITE_WAIT_MS } from "./createStore";

// The recorded Hermes turn (real-turn-events.json), already converted to protocol events.
const T0 = 1_800_000_000_000;
const realTurn = (bot: string): BridgeEvent[] => [
  { event: "turn.start", bot },
  { event: "status", bot, text: "OMH — recalled 6 memories" },
  { event: "thinking", bot },
  { event: "tool.start", bot, tool_id: "toolu_1", name: "terminal", detail: "echo manut-probe" },
  { event: "tool.end", bot, tool_id: "toolu_1", name: "terminal", ok: true, ms: 420 },
  { event: "delta", bot, text: "`echo manut" },
  { event: "delta", bot, text: "-probe` 결과 `manut-probe`가 출력됐고 exit code는 0입니다." },
  { event: "message", bot, id: "m-1", text: "`echo manut-probe` 결과 `manut-probe`가 출력됐고 exit code는 0입니다." },
  { event: "turn.end", bot, outcome: "done" },
];

function run(state: AppState, evs: BridgeEvent[], t = T0, step = 500): AppState {
  let s = state;
  evs.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev, now: t + i * step });
  });
  return s;
}

const opened = (over: Partial<ChatOpenResult> = {}): ChatOpenResult => ({
  session_id: "s1",
  messages: [{ id: "h1", role: "user", text: "hi", ts: T0 / 1000 - 100 }],
  running: false,
  model: "Opus 5.5",
  provider: "claude-proxy",
  reasoning: "high",
  ...over,
});

const away = (id: string, last_active: number, over: Partial<Away> = {}): Away => ({
  id,
  source: "slack",
  label: id,
  title: id,
  started_at: last_active - 60,
  last_active,
  message_count: 3,
  running: false,
  ...over,
});

describe("activityText", () => {
  it("maps tool names to verbs", () => {
    expect(activityText("terminal", "ls")).toBe("Running ls");
    expect(activityText("read_file", "a.ts")).toBe("Reading a.ts");
    expect(activityText("search_files", "foo")).toBe("Searching foo");
    expect(activityText("web_search", "x")).toBe("Searching the web x");
    expect(activityText("web_extract", "u")).toBe("Reading u");
    expect(activityText("write_file", "f")).toBe("Editing f");
    expect(activityText("patch", "f")).toBe("Editing f");
    expect(activityText("delegate_task", "t")).toBe("Asking t");
    expect(activityText("skill_view", "plan")).toBe("Using skill plan");
    expect(activityText("custom_tool", "x")).toBe("custom_tool x");
    expect(activityText("terminal", "")).toBe("Running");
  });

  it("has words for the steps of Practice's own samples, which people read in the side menu and on Home (item 382c)", () => {
    expect(activityText("read_notes", "this chat")).toBe("Reading this chat");
    expect(activityText("read_invoices", "today's invoices")).toBe("Reading today's invoices");
    expect(activityText("search_messages", "delivery")).toBe("Searching delivery");
  });
});

describe("reducer: a full turn", () => {
  it("builds one activity with steps and the answer after it", () => {
    let s = reduce(initialState(), { type: "chat.opened", bot: "kami", res: opened(), now: T0 - 1000 });
    s = reduce(s, { type: "local.user", bot: "kami", id: "local-1", text: "run it", now: T0 - 500 });
    s = run(s, realTurn("kami"));
    const chat = s.chats.kami;
    const kinds = chat.items.map((i) => i.kind);
    expect(kinds).toEqual(["user", "user", "activity", "assistant"]);
    expect(chat.items.filter((i) => i.kind === "activity")).toHaveLength(1);
    expect(chat.turn).toBeNull();
    const t = chat.lastTurn!;
    expect(t.outcome).toBe("done");
    expect(t.steps).toHaveLength(1);
    expect(t.steps[0]).toMatchObject({ id: "toolu_1", name: "terminal", detail: "echo manut-probe", ok: true });
    expect(t.endedAt! - t.startedAt).toBe(8 * 500);
    expect(t.streaming).toBe("");
    expect(chat.messages.at(-1)).toMatchObject({ role: "assistant", id: "m-1" });
    expect(chat.messages.at(-1)!.text).toContain("manut-probe");
    const act = chat.items.find((i) => i.kind === "activity");
    expect(act && act.kind === "activity" && act.turn.outcome).toBe("done");
  });

  it("shows the latest tool text while running, then status text", () => {
    let s = run(initialState(), realTurn("kami").slice(0, 4));
    expect(s.chats.kami.turn!.status).toBe("Running echo manut-probe");
    s = run(s, [{ event: "status", bot: "kami", text: "Summarising" }]);
    expect(s.chats.kami.turn!.status).toBe("Summarising");
    s = run(s, [{ event: "delta", bot: "kami", text: "ab" }, { event: "delta", bot: "kami", text: "cd" }]);
    expect(s.chats.kami.turn!.streaming).toBe("abcd");
  });

  it("the answer being written shows a whole line at a time, never the commentary beside a tool call", () => {
    const d = (text: string) => ({ event: "delta" as const, bot: "kami", text });
    let s = run(initialState(), [{ event: "turn.start", bot: "kami" }, d("Now I'll run the tests.\n\n")]);
    // commentary, then the call it was about: none of it is the answer
    s = run(s, [{ event: "tool.start", bot: "kami", tool_id: "t1", name: "terminal", detail: "pnpm test" }]);
    expect(answerSoFar(s.chats.kami.turn!)).toBe("");
    s = run(s, [{ event: "tool.end", bot: "kami", tool_id: "t1", name: "terminal", ok: true, ms: 10 }, d("\n\nAll 35 tests pa")]);
    // a line still being typed does not show
    expect(answerSoFar(s.chats.kami.turn!)).toBe("");
    s = run(s, [d("ss.\n\n- typecheck: ok\n- e2e: 3")]);
    expect(answerSoFar(s.chats.kami.turn!)).toBe("All 35 tests pass.\n\n- typecheck: ok");
    // an open code block waits for its closing fence
    s = run(s, [d("5 passed\n\n```sh\npnpm test\n")]);
    expect(answerSoFar(s.chats.kami.turn!)).toBe("All 35 tests pass.\n\n- typecheck: ok\n- e2e: 35 passed");
    s = run(s, [d("```\n")]);
    expect(answerSoFar(s.chats.kami.turn!)).toBe("All 35 tests pass.\n\n- typecheck: ok\n- e2e: 35 passed\n\n```sh\npnpm test\n```");
    // the final message replaces it whole
    s = run(s, [{ event: "message", bot: "kami", id: "a1", text: "All 35 tests pass." }]);
    expect(s.chats.kami.turn!.streaming).toBe("");
    expect(answerSoFar(s.chats.kami.turn!)).toBe("");
  });

  it("a message sent while the answer is written stays under that answer, which lands where it was being written", () => {
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "l1", text: "first question", now: 1000 });
    s = run(s, [{ event: "turn.start", bot: "kami" }, { event: "delta", bot: "kami", text: "Line one.\nline tw" }]);
    s = reduce(s, { type: "local.user", bot: "kami", id: "l2", text: "sent mid-answer", now: 2000 });
    const kinds = (st: typeof s) => st.chats.kami.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? `${i.kind}:${i.text}` : i.kind));
    // the answer being written goes right before the message sent while it was written
    expect(s.chats.kami.items[answerSlot(s.chats.kami)]).toMatchObject({ kind: "user", id: "l2" });
    s = run(s, [{ event: "message", bot: "kami", id: "a1", text: "Line one.\nline two." }, { event: "turn.end", bot: "kami", outcome: "done" }]);
    expect(kinds(s)).toEqual(["user:first question", "activity", "assistant:Line one.\nline two.", "user:sent mid-answer"]);
    // a message sent before any of the answer showed (Hermes folds it into the running turn): the answer lands after it
    let t = reduce(initialState(), { type: "local.user", bot: "kami", id: "m1", text: "q", now: 1000 });
    t = run(t, [{ event: "turn.start", bot: "kami" }, { event: "tool.start", bot: "kami", tool_id: "x", name: "terminal", detail: "ls" }]);
    t = reduce(t, { type: "local.user", bot: "kami", id: "m2", text: "also this", now: 2000 });
    t = run(t, [{ event: "message", bot: "kami", id: "b1", text: "Both done." }, { event: "turn.end", bot: "kami", outcome: "done" }]);
    expect(kinds(t)).toEqual(["user:q", "activity", "user:also this", "assistant:Both done."]);
    // the next turn answers it, under it
    s = run(s, [{ event: "turn.start", bot: "kami" }, { event: "message", bot: "kami", id: "a2", text: "Second answer." }, { event: "turn.end", bot: "kami", outcome: "done" }]);
    expect(kinds(s).slice(-3)).toEqual(["user:sent mid-answer", "activity", "assistant:Second answer."]);
  });

  it("a status, thinking, step or text outside a turn starts none; a status just before turn.start opens it", () => {
    // Hermes says a goal or loop verdict after the turn's message.complete (prompt_turn._goal_followup_after_turn):
    // it must not start a turn nothing ends
    let s = run(initialState(), realTurn("kami"));
    s = run(s, [
      { event: "status", bot: "kami", text: "Goal reached" },
      { event: "thinking", bot: "kami" },
      { event: "tool.start", bot: "kami", tool_id: "x", name: "terminal", detail: "ls" },
      { event: "tool.end", bot: "kami", tool_id: "x", name: "terminal", ok: true, ms: 1 },
      { event: "skill", bot: "kami", name: "plan" },
      { event: "delta", bot: "kami", text: "late" },
    ], T0 + 10_000);
    expect(s.chats.kami.turn).toBeNull();
    expect(s.chats.kami.items.filter((i) => i.kind === "activity")).toHaveLength(1);
    // auto-continue: "Resuming interrupted turn…" comes right before message.start, so the turn opens with it
    s = run(s, [{ event: "status", bot: "kami", text: "Resuming interrupted turn…" }, { event: "turn.start", bot: "kami" }], T0 + 60_000);
    expect(s.chats.kami.turn!.status).toBe("Resuming interrupted turn…");
    s = run(s, [{ event: "turn.end", bot: "kami", outcome: "done" }], T0 + 61_000);
    // a status from long before does not
    s = run(s, [{ event: "status", bot: "kami", text: "old" }], T0 + 70_000);
    s = run(s, [{ event: "turn.start", bot: "kami" }], T0 + 90_000);
    expect(s.chats.kami.turn!.status).toBe("");
  });

  it("a session chat's turn.end after Stop stays ended when the agent's status comes later", () => {
    const key = "agent:s9";
    let s = run(initialState(), [{ event: "turn.start", bot: key }, { event: "status", bot: key, text: "Working on it" }]);
    s = run(s, [{ event: "turn.end", bot: key, outcome: "interrupted" }, { event: "status", bot: key, text: "(😺 OmO Native)" }], T0 + 5_000);
    expect(s.chats[key].turn).toBeNull();
    expect(s.chats[key].lastTurn!.outcome).toBe("interrupted");
  });

  it("an answered card puts the live line back to the turn's work, not \"Waiting for approval\"", () => {
    // audit O7 (claude-A): approve, then the command runs and the answer streams under the old waiting line
    let s = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "tool.start", bot: "kami", tool_id: "b1", name: "terminal", detail: "echo one > one.txt" },
      { event: "approval.request", bot: "kami", request_id: "r1", title: "Run this command?", command: "echo one > one.txt", choices: ["once", "deny"] },
    ]);
    expect(s.chats.kami.turn!.status).toBe("Needs you");
    s = reduce(s, { type: "approval.resolved", bot: "kami", request_id: "r1", choice: "once" });
    expect(s.chats.kami.turn!.status).toBe(activityText("terminal", "echo one > one.txt"));
    s = run(s, [{ event: "tool.end", bot: "kami", tool_id: "b1", name: "terminal", ok: true, ms: 5 }]);
    // a question with no step running goes back to the plain working line
    s = run(s, [{ event: "clarify.request", bot: "kami", request_id: "q1", question: "Red or blue?", choices: ["Red", "Blue"] }]);
    expect(s.chats.kami.turn!.status).toBe("Waiting for your answer");
    s = reduce(s, { type: "clarify.resolved", bot: "kami", request_id: "q1", answer: "Blue" });
    expect(s.chats.kami.turn!.status).toBe("");
    // two cards: answering one keeps waiting for the other
    s = run(s, [
      { event: "approval.request", bot: "kami", request_id: "r2", title: "Run?", command: "a", choices: ["once", "deny"] },
      { event: "approval.request", bot: "kami", request_id: "r3", title: "Run?", command: "b", choices: ["once", "deny"] },
    ]);
    s = reduce(s, { type: "approval.resolved", bot: "kami", request_id: "r2", choice: "once" });
    expect(s.chats.kami.turn!.status).toBe("Needs you");
    s = reduce(s, { type: "approval.resolved", bot: "kami", request_id: "r3", choice: "deny" });
    expect(s.chats.kami.turn!.status).toBe("");
    // the agent's own status is never rewritten
    s = run(s, [{ event: "status", bot: "kami", text: "Compacting" }]);
    s = reduce(s, { type: "approval.resolved", bot: "kami", request_id: "r3", choice: "deny" });
    expect(s.chats.kami.turn!.status).toBe("Compacting");
  });

  it("collects skill chips once", () => {
    const s = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "skill", bot: "kami", name: "plan" },
      { event: "skill", bot: "kami", name: "plan" },
      { event: "skill", bot: "kami", name: "docx" },
    ]);
    expect(s.chats.kami.turn!.skills).toEqual(["plan", "docx"]);
  });

  it("keeps streamed text when a done turn never sent a final message", () => {
    const s = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "partial answer" },
      { event: "turn.end", bot: "kami", outcome: "done" },
    ]);
    expect(s.chats.kami.messages.at(-1)).toMatchObject({ role: "assistant", text: "partial answer" });
    // a finished answer carries no partial mark
    expect(s.chats.kami.items.find((i) => i.kind === "assistant" && "partial" in i)).toBeUndefined();
  });

  it("a stopped turn keeps the whole lines the person watched being written, marked stopped (item 324)", () => {
    const s = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "First line of the reply.\nSecond line, still being ty" },
      { event: "turn.end", bot: "kami", outcome: "interrupted" },
    ]);
    // the line that was still being typed was never shown, so it is not kept as if it had been said
    const answer = s.chats.kami.items.find((i) => i.kind === "assistant");
    expect(answer).toMatchObject({ kind: "assistant", text: "First line of the reply.", partial: "stopped" });
    expect(s.chats.kami.lastTurn).toMatchObject({ outcome: "interrupted", streaming: "" });
    expect(s.chats.kami.turn).toBeNull();
  });

  it("a turn that failed halfway keeps what arrived, marked failed; one that only ended keeps nothing", () => {
    const failed = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "Here is the start.\nAnd then the connection" },
      { event: "turn.end", bot: "kami", outcome: "error", error: "the connection dropped" },
    ]);
    expect(failed.chats.kami.items.find((i) => i.kind === "assistant")).toMatchObject({ text: "Here is the start.", partial: "failed" });
    expect(failed.chats.kami.lastTurn).toMatchObject({ outcome: "error", error: "the connection dropped" });
    const ended = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "A whole line.\n" },
      { event: "turn.end", bot: "kami", outcome: "ended" },
    ]);
    expect(ended.chats.kami.items.some((i) => i.kind === "assistant")).toBe(false);
  });

  it("a turn cut short with a reason of its own is not marked as the person's stop, and a bridge that goes away keeps no words it did not show", () => {
    // the runtime says why it was cut short: that is a failure to read, not a stop
    const cut = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "Half an answer.\nAnd more" },
      { event: "turn.end", bot: "kami", outcome: "interrupted", error: "the helper was closed" },
    ]);
    expect(cut.chats.kami.items.find((i) => i.kind === "assistant")).toMatchObject({ text: "Half an answer.", partial: "failed" });
    // the bridge going away ends what ran as interrupted, with "Connection lost" for its reason (never "stopped by the person")
    const running = run(initialState(), [{ event: "turn.start", bot: "kami" }, { event: "delta", bot: "kami", text: "Writing.\n" }]);
    const gone = reduce(reduce(running, { type: "conn", status: "open" }), { type: "conn", status: "closed" });
    expect(gone.chats.kami.lastTurn).toMatchObject({ outcome: "interrupted", error: "Connection lost" });
    expect(gone.chats.kami.turn).toBeNull();
  });

  it("a stopped turn with nothing written yet, or only a code block left open, keeps no answer", () => {
    const nothing = run(initialState(), [{ event: "turn.start", bot: "kami" }, { event: "turn.end", bot: "kami", outcome: "interrupted" }]);
    expect(nothing.chats.kami.items.some((i) => i.kind === "assistant")).toBe(false);
    const open = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: "Run this:\n```\nrm -rf build\n" },
      { event: "turn.end", bot: "kami", outcome: "interrupted" },
    ]);
    // the block never closed, so it never showed: only the line before it is kept
    expect(open.chats.kami.items.find((i) => i.kind === "assistant")).toMatchObject({ text: "Run this:", partial: "stopped" });
  });

  it("a step still running when the turn is stopped reads as stopped, not finished (a bot's turn too)", () => {
    // audit O11: the bot chat shares this reducer; a step Stop cut short is not ok, and is marked stopped
    const s = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "tool.start", bot: "kami", tool_id: "a", name: "terminal", detail: "sleep 9" },
      { event: "tool.start", bot: "kami", tool_id: "b", name: "read_file", detail: "a.txt" },
      { event: "tool.end", bot: "kami", tool_id: "b", name: "", ok: true, ms: 10 },
      { event: "turn.end", bot: "kami", outcome: "interrupted" },
    ]);
    const t = s.chats.kami.lastTurn!;
    expect(t.outcome).toBe("interrupted");
    expect(t.steps[0]).toMatchObject({ ok: false, stopped: true });
    expect(t.steps[0].endedAt).toBeDefined();
    // a step that had ended before Stop keeps its own end
    expect(t.steps[1]).toMatchObject({ ok: true });
    expect(t.steps[1].stopped).toBeUndefined();
  });

  it("a stopped turn's time is from its start to the Stop, on the recorded stream's clock (codex-B: 6.1 s)", () => {
    // audit O11 follow-up: "Stopped after 0s" beside a step that ran on. codex-B.events.jsonl: turn.start at 8.684 s,
    // tool.start (sleep 40) at 11.712 s, turn.end interrupted at 14.784 s
    let s = run(initialState(), [{ event: "turn.start", bot: "agent:s1" }], 8_684);
    s = run(s, [{ event: "tool.start", bot: "agent:s1", tool_id: "a", name: "terminal", detail: "sleep 40; echo late" }], 11_712);
    s = run(s, [{ event: "turn.end", bot: "agent:s1", outcome: "interrupted" }], 14_784);
    const t = s.chats["agent:s1"].lastTurn!;
    expect(t.endedAt! - t.startedAt).toBe(6_100);
    expect(t.steps[0].endedAt! - t.steps[0].startedAt).toBe(3_072);
  });

  it("a turn that ends on its own leaves no step marked stopped", () => {
    for (const outcome of ["done", "ended", "error"] as const) {
      const s = run(initialState(), [
        { event: "turn.start", bot: "kami" },
        { event: "tool.start", bot: "kami", tool_id: "a", name: "terminal", detail: "sleep 9" },
        { event: "turn.end", bot: "kami", outcome },
      ]);
      expect(s.chats.kami.lastTurn!.steps[0].stopped, outcome).toBeUndefined();
      expect(s.chats.kami.lastTurn!.steps[0].ok, outcome).toBeUndefined();
    }
  });

  it("the end of a stopped step reported after its turn goes to that step; any other late end is dropped", () => {
    const s0 = run(initialState(), [
      { event: "turn.start", bot: "kami" },
      { event: "tool.start", bot: "kami", tool_id: "a", name: "terminal", detail: "sleep 40; echo late" },
      { event: "turn.end", bot: "kami", outcome: "interrupted" },
      { event: "turn.start", bot: "kami" },
      { event: "turn.end", bot: "kami", outcome: "done" },
    ]);
    const s = run(s0, [{ event: "tool.end", bot: "kami", tool_id: "a", name: "", ok: true, ms: 39_887 }], T0 + 60_000);
    const acts = s.chats.kami.items.filter((i) => i.kind === "activity");
    expect(acts).toHaveLength(2);
    const step = acts[0].kind === "activity" ? acts[0].turn.steps[0] : null;
    expect(step).toMatchObject({ ok: false, stopped: true, late: { ok: true, ms: 39_887, endedAt: T0 + 60_000 } });
    // nothing else moved: no new turn, the later turn untouched
    expect(s.chats.kami.turn).toBeNull();
    expect(acts[1].kind === "activity" && acts[1].turn.steps).toEqual([]);
    // an unknown step's end outside a turn changes nothing
    expect(run(s, [{ event: "tool.end", bot: "kami", tool_id: "zz", name: "", ok: true, ms: 1 }], T0 + 61_000).chats.kami).toBe(s.chats.kami);
  });

  it("the agent's own retry shows on the live line as which try it is", () => {
    const s = run(initialState(), [
      { event: "turn.start", bot: "agent:s1" },
      { event: "status", bot: "agent:s1", text: "Retrying 1 of 5", retry: { attempt: 1, max: 5 } },
    ]);
    expect(s.chats["agent:s1"].turn!.status).toBe("Retrying 1 of 5");
  });

  it("a second turn gets its own activity row", () => {
    let s = run(initialState(), realTurn("kami"));
    s = run(s, [{ event: "turn.start", bot: "kami" }, { event: "turn.end", bot: "kami", outcome: "done" }], T0 + 60_000);
    expect(s.chats.kami.items.filter((i) => i.kind === "activity")).toHaveLength(2);
  });
});

describe("reducer: approvals and clarifications", () => {
  const approval: BridgeEvent = {
    event: "approval.request",
    bot: "kami",
    request_id: "ap1",
    title: "Run command",
    command: "rm -rf build",
    choices: ["once", "session", "always", "deny"],
  };

  it("adds a card, then marks it resolved", () => {
    let s = run(initialState(), [{ event: "turn.start", bot: "kami" }, approval]);
    const card = s.chats.kami.items.find((i) => i.kind === "approval");
    expect(card).toMatchObject({ request_id: "ap1", command: "rm -rf build" });
    expect(s.chats.kami.turn!.status).toBe("Needs you");
    s = reduce(s, { type: "approval.resolved", bot: "kami", request_id: "ap1", choice: "deny" });
    expect(s.chats.kami.items.find((i) => i.kind === "approval")).toMatchObject({ resolved: "deny" });
  });

  it("clarify card records the answer", () => {
    let s = run(initialState(), [{ event: "clarify.request", bot: "kami", request_id: "c1", question: "Which?", choices: ["a", "b"] }]);
    expect(s.chats.kami.items.find((i) => i.kind === "clarify")).toMatchObject({ question: "Which?" });
    s = reduce(s, { type: "clarify.resolved", bot: "kami", request_id: "c1", answer: "a" });
    expect(s.chats.kami.items.find((i) => i.kind === "clarify")).toMatchObject({ answer: "a" });
  });
});

describe("read receipts and the steer reply", () => {
  const bot = "kami";
  /** kami's turn running with "A" (and "B" when asked) held, then steered in (Hermes queued each). */
  const steeredIn = (ids = ["A"]) => {
    let s = run(initialState(), [{ event: "turn.start", bot }, { event: "delta", bot, text: "Looking at the retry code.\n" }]);
    for (const id of ids) {
      s = reduce(s, { type: "local.user", bot, id, text: `steer ${id}`, now: T0 + 1000, held: true });
      s = reduce(s, { type: "queue.steered", bot, id, ok: true, now: T0 + 1500 });
    }
    return s;
  };
  const row = (s: AppState, id: string) => s.chats[bot].items.find((i) => i.kind === "user" && i.id === id) as MessageItem;

  it("a send is read once chat.send went through, or once its turn started; a failed send never is", () => {
    let s = reduce(initialState(), { type: "local.user", bot, id: "l1", text: "hi", now: T0 });
    expect(row(s, "l1").readAt).toBeUndefined();
    s = reduce(s, { type: "send.ok", bot, id: "l1", now: T0 + 200 });
    expect(row(s, "l1").readAt).toBe(T0 + 200);
    s = reduce(s, { type: "local.user", bot, id: "l2", text: "again", now: T0 + 300 });
    s = run(s, [{ event: "turn.start", bot }], T0 + 400);
    expect(row(s, "l2").readAt).toBe(T0 + 400);
    s = reduce(s, { type: "send.ok", bot, id: "l2", now: T0 + 900 });
    expect(row(s, "l2").readAt).toBe(T0 + 400); // the first mark keeps its time
    s = reduce(s, { type: "local.user", bot, id: "l3", text: "lost", now: T0 + 1000 });
    s = reduce(s, { type: "send.failed", bot, id: "l3", error: "bridge connection lost" });
    s = reduce(s, { type: "send.ok", bot, id: "l3", now: T0 + 1100 });
    expect(row(s, "l3").readAt).toBeUndefined();
  });

  it("a held message is not read until it goes out; a refused or uncertain steer is not read", () => {
    let s = run(initialState(), [{ event: "turn.start", bot }]);
    s = reduce(s, { type: "local.user", bot, id: "H", text: "later", now: T0 + 100, held: true });
    s = run(s, [{ event: "turn.start", bot }], T0 + 200);
    expect(row(s, "H").readAt).toBeUndefined();
    s = reduce(s, { type: "queue.steered", bot, id: "H", ok: false, now: T0 + 300 });
    expect(row(s, "H").readAt).toBeUndefined();
    s = reduce(s, { type: "queue.steered", bot, id: "H", ok: false, unknown: true, now: T0 + 400 });
    expect(row(s, "H").readAt).toBeUndefined();
    // a held one that goes out after the turn: read once its send went through
    s = reduce(s, { type: "local.user", bot, id: "H2", text: "after", now: T0 + 500, held: true });
    s = run(s, [{ event: "turn.end", bot, outcome: "done" }], T0 + 600);
    s = reduce(s, { type: "queue.take", bot, id: "H2", now: T0 + 700 });
    expect(row(s, "H2").readAt).toBeUndefined();
    s = reduce(s, { type: "send.ok", bot, id: "H2", now: T0 + 800 });
    expect(row(s, "H2").readAt).toBe(T0 + 800);
  });

  it("a steer is read as soon as Hermes queued it; the note before the next tool call is its reply", () => {
    let s = steeredIn();
    expect(row(s, "A").readAt).toBe(T0 + 1500);
    s = run(s, [{ event: "tool.start", bot, tool_id: "t1", name: "terminal", detail: "ls" }, { event: "tool.end", bot, tool_id: "t1", name: "terminal", ok: true, ms: 10 }], T0 + 2000);
    expect(row(s, "A").steerReply).toBeUndefined();
    s = run(s, [
      { event: "delta", bot, text: "  Got it, keeping the old timeout.\nThen I rerun the tests." },
      { event: "tool.start", bot, tool_id: "t2", name: "terminal", detail: "pnpm test" },
      { event: "tool.end", bot, tool_id: "t2", name: "terminal", ok: true, ms: 10 },
      { event: "delta", bot, text: "Later commentary." },
      { event: "tool.start", bot, tool_id: "t3", name: "terminal", detail: "git diff" },
    ], T0 + 4000);
    expect(row(s, "A").steerReply).toBe("Got it, keeping the old timeout.");
    // the rest stays commentary: never a bubble
    expect(s.chats[bot].items.filter((i) => i.kind === "assistant")).toHaveLength(0);
  });

  it("with no tool call after it, the answer's first line is the reply; a long one is clipped", () => {
    let s = steeredIn();
    s = run(s, [{ event: "tool.start", bot, tool_id: "t1", name: "read", detail: "a" }, { event: "tool.end", bot, tool_id: "t1", name: "read", ok: true, ms: 1 }], T0 + 2000);
    const long = "Done ".repeat(60).trim();
    s = run(s, [{ event: "message", bot, id: "m1", text: `${long}\nsecond line` }, { event: "turn.end", bot, outcome: "done" }], T0 + 5000);
    const reply = row(s, "A").steerReply!;
    expect(reply.length).toBe(140);
    expect(reply.endsWith("…")).toBe(true);
    expect(reply).not.toContain("second line");
  });

  it("a steer the answer itself consumed (no tool step): the answer is its reply", () => {
    let s = steeredIn();
    s = run(s, [{ event: "message", bot, id: "m1", text: "Sure, keeping it.\nMore." }], T0 + 6000);
    expect(row(s, "A")).toMatchObject({ readAt: T0 + 1500, steerReply: "Sure, keeping it." });
  });

  it("several steers consumed together: only the last gets the reply", () => {
    let s = steeredIn(["A", "B"]);
    s = run(s, [{ event: "tool.start", bot, tool_id: "t1", name: "read", detail: "a" }, { event: "tool.end", bot, tool_id: "t1", name: "read", ok: true, ms: 1 }], T0 + 2000);
    s = run(s, [{ event: "delta", bot, text: "Both noted.\n" }, { event: "tool.start", bot, tool_id: "t2", name: "read", detail: "b" }], T0 + 3000);
    expect([row(s, "A").steerReply, row(s, "B").steerReply]).toEqual([undefined, "Both noted."]);
  });

  it("an interrupt before the turn consumed it: Hermes dropped it, so no read mark and no reply", () => {
    let s = steeredIn();
    expect(row(s, "A").readAt).toBe(T0 + 1500);
    s = run(s, [{ event: "delta", bot, text: "half a thought\n" }, { event: "turn.end", bot, outcome: "interrupted" }], T0 + 2000);
    expect(row(s, "A").readAt).toBeUndefined();
    expect(row(s, "A").steerReply).toBeUndefined();
    expect(row(s, "A")).toMatchObject({ steerUnused: true });
  });
});

describe("elsewhere ordering", () => {
  it("keeps the bot's sessions elsewhere out of the chat timeline; the list itself is newest first", () => {
    const base = T0 / 1000;
    let s = reduce(initialState(), {
      type: "chat.opened",
      bot: "kami",
      res: opened({
        messages: [
          { id: "a", role: "user", text: "one", ts: base - 1000 },
          { id: "b", role: "assistant", text: "two", ts: base - 500 },
          { id: "c", role: "user", text: "three", ts: base - 100 },
        ],
      }),
      now: T0,
    });
    s = reduce(s, {
      type: "elsewhere",
      bot: "kami",
      sessions: [away("old", base - 2000), away("mid", base - 300), away("new", base - 50), away("mid2", base - 700)],
    });
    expect(s.elsewhere.kami.map((a) => a.id)).toEqual(["new", "mid", "mid2", "old"]); // newest first
    // the chat keeps other places out: the header count and the side panel show them
    expect(selectTimeline(s, "kami").map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});

describe("unread", () => {
  it("counts assistant messages and routine lines for unselected bots only", () => {
    let s = reduce(initialState(), { type: "select", bot: "kami" });
    s = run(s, [{ event: "message", bot: "friren", id: "x1", text: "hello" }]);
    s = run(s, [{ event: "routine.ran", bot: "friren", routine_id: "r1", name: "Repo watch", status: "error", ts: T0 / 1000 }]);
    s = run(s, [{ event: "message", bot: "kami", id: "k1", text: "mine" }]);
    expect(s.unread.friren).toBe(2);
    expect(s.unread.kami ?? 0).toBe(0);
    expect(s.chats.friren.items.some((i) => i.kind === "routine")).toBe(true);
    s = reduce(s, { type: "select", bot: "friren" });
    expect(s.unread.friren).toBe(0);
  });

  it("a routine run that went fine draws no line and no unread; a failed one does", () => {
    let s = reduce(initialState(), { type: "select", bot: "kami" });
    for (const status of ["ok", "success", "done", "completed", "", "silent"])
      s = run(s, [{ event: "routine.ran", bot: "friren", routine_id: "r1", name: "sso refresh", status, ts: T0 / 1000 }]);
    expect(s.chats.friren?.items.some((i) => i.kind === "routine") ?? false).toBe(false);
    expect(s.unread.friren ?? 0).toBe(0);
    ["error", "Failed", "delivery_failed"].forEach((status, n) => {
      s = run(s, [{ event: "routine.ran", bot: "friren", routine_id: "r1", name: "sso refresh", status, ts: T0 / 1000 + 1 + n }]);
    });
    // three failures of the same routine in a row: one line counting them, one unread
    expect(s.chats.friren.items.filter((i) => i.kind === "routine")).toMatchObject([{ count: 3 }]);
    expect(s.unread.friren).toBe(1);
  });

  it("the same routine failing again folds into one line that counts the runs; anything between starts a new line", () => {
    let s = reduce(initialState(), { type: "select", bot: "kami" });
    const fail = (ts: number, id = "r1") => ({ event: "routine.ran" as const, bot: "friren", routine_id: id, name: "sso refresh", status: "delivery_failed", ts });
    for (let n = 0; n < 12; n++) s = run(s, [fail(T0 / 1000 + n * 1860)]);
    let lines = s.chats.friren.items.filter((i) => i.kind === "routine");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ count: 12, since: T0 / 1000, ts: T0 / 1000 + 11 * 1860 });
    expect(s.unread.friren).toBe(1); // only the first failure is new
    s = run(s, [fail(T0 / 1000 + 11 * 1860)]); // the same run again changes nothing
    expect(s.chats.friren.items.filter((i) => i.kind === "routine")[0]).toMatchObject({ count: 12 });
    s = run(s, [fail(T0 / 1000 + 30000, "r2")]); // another routine: its own line
    s = run(s, [fail(T0 / 1000 + 40000)]); // r1 again, but r2 came between: a new line
    lines = s.chats.friren.items.filter((i) => i.kind === "routine");
    expect(lines.map((i) => [i.kind === "routine" && i.routine_id, i.kind === "routine" && (i.count ?? 1)])).toEqual([["r1", 12], ["r2", 1], ["r1", 1]]);
    expect(s.unread.friren).toBe(3);
  });

  it("does not double count a message re-delivered with the same id", () => {
    let s = reduce(initialState(), { type: "select", bot: "kami" });
    const ev: BridgeEvent = { event: "message", bot: "friren", id: "x1", text: "hello" };
    s = run(s, [ev, ev]);
    expect(s.unread.friren).toBe(1);
    expect(s.chats.friren.messages).toHaveLength(1);
  });
});

describe("chat.opened merging", () => {
  it("a reopened row with a bot row after it is read at that row's time; a steered one at its reply's time", () => {
    const s = reduce(initialState(), {
      type: "chat.opened",
      bot: "kami",
      res: opened({
        messages: [
          { id: "srv-1", role: "user", text: "fix the terminal", ts: T0 / 1000 },
          { id: "srv-2", role: "user", text: "keep the old timeout", ts: T0 / 1000 + 5, steered: true, steer_read: T0 / 1000 + 9, steer_reply: "Keeping it." },
          { id: "srv-3", role: "assistant", text: "Done.", ts: T0 / 1000 + 12 },
          { id: "srv-4", role: "user", text: "also the logs", ts: T0 / 1000 + 20 },
        ],
      }),
      now: T0 + 30_000,
    });
    const rows = s.chats.kami.items.flatMap((i) => (i.kind === "user" ? [i] : []));
    expect(rows.map((i) => [i.readAt, i.steerReply])).toEqual([
      [T0 + 12_000, undefined],
      [T0 + 9000, "Keeping it."],
      [undefined, undefined],
    ]);
  });

  it("drops a local user row once the server history has it", () => {
    let s = reduce(initialState(), { type: "local.user", bot: "kami", id: "local-1", text: "ping", now: T0 });
    s = reduce(s, {
      type: "chat.opened",
      bot: "kami",
      res: opened({ messages: [{ id: "srv-1", role: "user", text: "ping", ts: T0 / 1000 + 1 }] }),
      now: T0 + 2000,
    });
    expect(s.chats.kami.messages.map((m) => m.id)).toEqual(["srv-1"]);
  });

  it("a reopened chat keeps a steered row's Sent-to line (the bridge marks it; the text is what was typed)", () => {
    const s = reduce(initialState(), {
      type: "chat.opened",
      bot: "kami",
      res: opened({
        messages: [
          { id: "srv-1", role: "user", text: "fix the terminal", ts: T0 / 1000 },
          { id: "srv-2", role: "user", text: "it looks cut off", ts: T0 / 1000 + 5, steered: true },
        ],
      }),
      now: T0 + 2000,
    });
    const rows = s.chats.kami.items.flatMap((i) => (i.kind === "user" ? [i] : []));
    expect(rows.map((i) => [i.text, i.steered])).toEqual([
      ["fix the terminal", undefined],
      ["it looks cut off", true],
    ]);
  });

  it("running chat starts a turn; idle chat closes a stale one", () => {
    let s = reduce(initialState(), { type: "chat.opened", bot: "kami", res: opened({ running: true }), now: T0 });
    expect(s.chats.kami.turn).not.toBeNull();
    s = reduce(s, { type: "chat.opened", bot: "kami", res: opened({ running: false }), now: T0 + 1000 });
    expect(s.chats.kami.turn).toBeNull();
    expect(s.chats.kami.lastTurn).not.toBeNull();
  });

  it("a chat.open reply older than a live turn changes nothing about it (runs.spec flake: the reply ended a turn that started after it was asked)", () => {
    const ev = (e: Record<string, unknown>, now: number) => ({ type: "event" as const, ev: { bot: "kami", ...e } as never, now });
    // asked at T0; the turn starts at T0+50 and its step comes in; the reply (running:false, read at T0) lands at T0+300
    let s = reduce(initialState(), ev({ event: "turn.start" }, T0 + 50));
    s = reduce(s, ev({ event: "tool.start", tool_id: "d1", name: "delegate_task", detail: "x" }, T0 + 60));
    s = reduce(s, { type: "chat.opened", bot: "kami", res: opened({ running: false }), now: T0 + 300, since: T0 });
    expect(s.chats.kami.turn?.steps.map((x) => x.endedAt)).toEqual([undefined]);
    // and a reply that said running about a turn that ended after the ask does not start a ghost turn
    s = reduce(s, ev({ event: "turn.end", outcome: "done" }, T0 + 400));
    s = reduce(s, { type: "chat.opened", bot: "kami", res: opened({ running: true }), now: T0 + 500, since: T0 + 350 });
    expect(s.chats.kami.turn).toBeNull();
  });
});

// ---- store (reducer + a fake bridge) ----------------------------------------------------------

function fakeBridge() {
  let anyH: ((ev: BridgeEvent) => void) | null = null;
  let statusH: ((s: BridgeStatus) => void) | null = null;
  const calls: { op: string; params: Record<string, unknown> }[] = [];
  let history = [{ id: "h1", role: "user" as const, text: "hi", ts: T0 / 1000 - 10 }];
  const offline = new Set<string>();
  // bots.list status per bot (default online); the real bridge reads "offline" for any profile not yet attached
  const listed = new Map<string, string>();
  let running = false;
  const bridge: BridgeLike = {
    connect: async () => {
      statusH?.("open");
    },
    onAny: (h) => ((anyH = h), () => {}),
    onStatus: (h) => ((statusH = h), () => {}),
    request: (async (op: string, params: Record<string, unknown>) => {
      calls.push({ op, params });
      switch (op) {
        case "hello":
          return { bridge: "mock", version: "0.1.0", hermes: { home: "/h" } };
        case "bots.list":
          return {
            bots: ["kami", "friren"].map((name) => ({
              name, display_name: name, is_default: false, model: "m", provider: "p", description: "", status: listed.get(name) ?? "online", running: false,
            })),
          };
        case "chat.open":
          if (offline.has(String(params.bot))) throw { code: "bot_offline", message: "gateway could not start" };
          return { session_id: `s-${params.bot}`, messages: history, running, model: "Opus 5.5", provider: "claude-proxy", reasoning: "high" };
        case "elsewhere.list":
          return { sessions: [away("e1", T0 / 1000 - 5)] };
        case "routines.list":
          return { routines: [] };
        case "models.options":
          return { providers: [], current: { model: "Opus 5.5", provider: "claude-proxy", reasoning: "high" }, reasoning_levels: ["low"] };
        case "chat.send":
          return { input_id: "i1" };
        case "skills.list":
          if (params.bot === "friren") throw { code: "unknown_op", message: "no such op: skills.list" };
          return { skills: [{ name: "plan", description: "Plan it" }, { name: "review", description: "" }] };
        case "commands.list":
          if (params.bot === "friren") throw { code: "unknown_op", message: "no such op: commands.list" };
          return { commands: [{ name: "model", description: "Pick the model", hint: "[model|reset]", kind: "command", prefix: "/" }, { name: "help", description: "Show help" }] };
        default:
          return {};
      }
    }) as BridgeLike["request"],
  };
  return {
    bridge,
    calls,
    emit: (ev: BridgeEvent) => anyH!(ev),
    status: (s: BridgeStatus) => statusH!(s),
    setHistory: (h: typeof history) => (history = h),
    setOffline: (bot: string) => offline.add(bot),
    setListedStatus: (bot: string, status: string) => listed.set(bot, status),
    setRunning: (r: boolean) => (running = r),
  };
}

describe("store", () => {
  it("init loads bots, lists one (the first, no default here), selects it and loads only its chat", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const s = store.getState();
    expect(s.bots.map((b) => b.name)).toEqual(["kami", "friren"]);
    expect(s.ui.roster).toEqual(["kami"]);
    expect(s.selectedBot).toBe("kami");
    expect(s.chats.kami.loaded).toBe(true);
    // a profile outside the list is not opened as a chat (that would make its Bot Chat); it is only asked for the
    // prompts its existing Bot Chat holds
    expect(s.chats.friren).toBeUndefined();
    const opens = f.calls.filter((c) => c.op === "chat.open");
    expect(opens.filter((c) => c.params.existing_only !== true).map((c) => c.params.bot)).toEqual(["kami"]);
    expect(opens.filter((c) => c.params.existing_only === true).map((c) => c.params.bot)).toEqual(["friren"]);
    expect(s.elsewhere.kami).toHaveLength(1);
    expect(s.models.kami.current.model).toBe("Opus 5.5");
  });

  it("a bot outside the list that bots.list reads offline (not attached yet) is still asked for its waiting prompts", async () => {
    const f = fakeBridge();
    f.setListedStatus("friren", "offline");
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    expect(store.getState().ui.roster).toEqual(["kami"]);
    const peeks = f.calls.filter((c) => c.op === "chat.open" && c.params.existing_only === true).map((c) => c.params.bot);
    expect(peeks).toEqual(["friren"]);
    expect(store.getState().chats.friren).toBeUndefined();
  });

  it("roster: the bot saved for resume starts alone; list, open, remove; the last one stays", async () => {
    const f = fakeBridge();
    const resume = { v: 1 as const, at: T0, bot: "friren", view: "chat" as const, session: null, panelOpen: false, panelTab: "details" as const, runsFull: false, runId: null, drafts: {}, sessions: [] };
    const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
    await store.actions.init();
    expect(store.getState().ui.roster).toEqual(["friren"]);
    expect(store.getState().selectedBot).toBe("friren");
    // the last listed bot cannot be removed
    store.actions.listBot("friren", false);
    expect(store.getState().ui.roster).toEqual(["friren"]);
    // opening a bot outside the list (Needs you, an @mention) brings it in
    await store.actions.selectBot("kami");
    expect(store.getState().ui.roster).toEqual(["friren", "kami"]);
    // removing the open bot opens the first one left; its pin goes with it
    store.actions.pinBot("kami", true);
    store.actions.listBot("kami", false);
    const s = store.getState();
    expect(s.ui.roster).toEqual(["friren"]);
    expect(s.ui.pinned).toEqual([]);
    expect(s.selectedBot).toBe("friren");
  });

  it("keeps a member's look for the team being viewed and saves every team's: a shop's Nam never wears Practice's (item 322)", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
    try {
      const store = createStore(fakeBridge().bridge, { now: () => T0 });
      const cap = { colour: "aqua", accessory: "cap" } as const;
      const bow = { colour: "rose", accessory: "bowtie" } as const;
      store.actions.setFaceLook("nam", cap);
      store.dispatch({ type: "shops", list: [], current: "s1", left: [] });
      store.actions.setFaceLook("nam", bow);
      const both = { [teamKey(null)]: { nam: cap }, [teamKey("s1")]: { nam: bow } };
      expect(store.getState().ui.faces).toEqual(both);
      expect(parseFaces(saved.get(FACES_KEY) ?? null)).toEqual(both);
      // the shop's Nam back to its own look: that team has none left, and Practice's is kept
      store.actions.setFaceLook("nam", null);
      expect(store.getState().ui.faces).toEqual({ [teamKey(null)]: { nam: cap } });
      expect(parseFaces(saved.get(FACES_KEY) ?? null)).toEqual({ [teamKey(null)]: { nam: cap } });
      // a team named by the caller (the look editor names the one it opened on) is kept for, whatever shop is shown
      store.actions.setFaceLook("nam", bow, teamKey(null));
      expect(store.getState().ui.faces).toEqual({ [teamKey(null)]: { nam: bow } });
      expect(store.getState().shops.current).toBe("s1");
      // a shop made in Practice lasts this run only: its looks are drawn, and never saved for the shop made next in its place
      store.dispatch({ type: "shops", list: [], current: `${MADE_SHOP}1`, left: [] });
      store.actions.setFaceLook("nam", cap);
      expect(store.getState().ui.faces[teamKey(`${MADE_SHOP}1`)]).toEqual({ nam: cap });
      expect(parseFaces(saved.get(FACES_KEY) ?? null)).toEqual({ [teamKey(null)]: { nam: bow } });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("roster: a member the owner adds from a template is listed at once, not left to a later bots event", async () => {
    const f = fakeBridge();
    const resume = { v: 1 as const, at: T0, bot: "friren", view: "chat" as const, session: null, panelOpen: false, panelTab: "details" as const, runsFull: false, runId: null, drafts: {}, sessions: [] };
    const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
    await store.actions.init();
    expect(store.getState().ui.roster).toEqual(["friren"]);
    await store.actions.teamAdd("kami");
    expect(f.calls.some((c) => c.op === "team.add" && c.params.member === "kami")).toBe(true);
    expect(store.getState().ui.roster).toEqual(["friren", "kami"]);
  });

  describe("teamAdd when the runtime's reply does not come (CodeRabbit, 5 Dec 2026)", () => {
    const resume = { v: 1 as const, at: T0, bot: "friren", view: "chat" as const, session: null, panelOpen: false, panelTab: "details" as const, runsFull: false, runId: null, drafts: {}, sessions: [] };
    const roster = (members: string[]) => ({ paused: false, since: null, members, routines: 0, running: [], holds: "team" as const, templates: [] });
    /** A store whose `team.add` is refused with `code` and whose `team.state` answers `read` (or is refused as well). */
    async function refusedAdd(code: string, read: (() => unknown) | "refused") {
      const f = fakeBridge();
      const inner = f.bridge.request as unknown as (op: string, params: Record<string, unknown>) => Promise<unknown>;
      f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
        if (op === "team.add") {
          f.calls.push({ op, params });
          throw { code, message: "No reply from the API. Checking whether it changed." };
        }
        if (op === "team.state") {
          f.calls.push({ op, params });
          if (read === "refused") throw { code: "unavailable", message: "No reply from the API." };
          return read();
        }
        return inner(op, params);
      }) as unknown as typeof f.bridge.request;
      const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
      await store.actions.init();
      return { f, store };
    }

    it("takes the member the team lists for one the add made, and lists it at once, as an add that was answered is", async () => {
      const { f, store } = await refusedAdd("unavailable", () => roster(["kami"]));
      await expect(store.actions.teamAdd("kami")).resolves.toEqual(roster(["kami"]));
      expect(f.calls.filter((c) => c.op === "team.add")).toHaveLength(1);
      expect(f.calls.filter((c) => c.op === "team.state")).toHaveLength(1);
      expect(store.getState().ui.roster).toEqual(["friren", "kami"]);
    });

    it("refuses as before when the team does not list the member, and lists nothing", async () => {
      const { store } = await refusedAdd("unavailable", () => roster([]));
      await expect(store.actions.teamAdd("kami")).rejects.toMatchObject({ code: "unavailable" });
      expect(store.getState().ui.roster).toEqual(["friren"]);
    });

    it("says it is not known when the team cannot be read either, and lists nothing", async () => {
      const { store } = await refusedAdd("unavailable", "refused");
      await expect(store.actions.teamAdd("kami")).rejects.toBeInstanceOf(AddUnsure);
      expect(store.getState().ui.roster).toEqual(["friren"]);
    });

    it("reads nothing again for a refusal that made nothing", async () => {
      const { f, store } = await refusedAdd("internal", () => roster(["kami"]));
      await expect(store.actions.teamAdd("kami")).rejects.toMatchObject({ code: "internal" });
      expect(f.calls.some((c) => c.op === "team.state")).toBe(false);
      expect(store.getState().ui.roster).toEqual(["friren"]);
    });

    // CodeRabbit on #546: a member's Pause whose reply is lost may have been made, and under Pause everyone nothing else shows it.
    describe("a member's pause or resume whose reply does not come", () => {
      const team = (held: Record<string, number>) => ({ paused: true, since: T0, members: ["friren", "nam"], routines: 0, running: [],
        holds: "team" as const, templates: [], pausedMembers: held });
      async function lost(op: "team.pauseMember" | "team.resumeMember", code: string, read: (() => unknown) | "refused") {
        const f = fakeBridge();
        const inner = f.bridge.request as unknown as (name: string, params: Record<string, unknown>) => Promise<unknown>;
        f.bridge.request = (async (name: string, params: Record<string, unknown>) => {
          if (name === op) {
            f.calls.push({ op: name, params });
            throw { code, message: "No reply from the API." };
          }
          if (name === "team.state") {
            f.calls.push({ op: name, params });
            if (read === "refused") throw { code: "unavailable", message: "No reply from the API." };
            return read();
          }
          return inner(name, params);
        }) as unknown as typeof f.bridge.request;
        const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
        await store.actions.init();
        return { f, store };
      }
      it("answers the team the read shows when the member holds as asked, and sends nothing twice", async () => {
        const { f, store } = await lost("team.pauseMember", "unavailable", () => team({ nam: T0 }));
        await expect(store.actions.teamPauseMember("nam")).resolves.toEqual(team({ nam: T0 }));
        expect(f.calls.filter((c) => c.op === "team.pauseMember")).toHaveLength(1);
        expect(f.calls.filter((c) => c.op === "team.state")).toHaveLength(1);
        const resumed = await lost("team.resumeMember", "offline", () => team({}));
        await expect(resumed.store.actions.teamResumeMember("nam")).resolves.toEqual(team({}));
      });
      it("is the refusal when the member does not hold as asked, the read fails, or the refusal made nothing", async () => {
        const unchanged = await lost("team.pauseMember", "unavailable", () => team({}));
        await expect(unchanged.store.actions.teamPauseMember("nam")).rejects.toMatchObject({ code: "unavailable" });
        const unread = await lost("team.pauseMember", "unavailable", "refused");
        await expect(unread.store.actions.teamPauseMember("nam")).rejects.toMatchObject({ code: "unavailable" });
        const refused = await lost("team.pauseMember", "internal", () => team({ nam: T0 }));
        await expect(refused.store.actions.teamPauseMember("nam")).rejects.toMatchObject({ code: "internal" });
        expect(refused.f.calls.some((c) => c.op === "team.state")).toBe(false);
      });
    });

    // The runtime's team ops name no shop: they act on the one it shows, so after a switch a team it reads, or an add it answers, is another
    // shop's than the one the add was made in. A switch pressed while the add is out waits for it, the read after a lost reply included, and
    // only one that gave up waiting (`TEAM_WRITE_WAIT_MS`) moves the shop under it (CodeRabbit, 5 Dec 2026).
    describe("when the switcher is pressed meanwhile", () => {
      const tick = () => new Promise((r) => setTimeout(r, 0));
      const held = () => {
        let open!: () => void;
        const wait = new Promise<void>((r) => (open = r));
        return { wait, open };
      };
      const switched = (f: { calls: { op: string }[] }) => f.calls.some((c) => c.op === "shops.switch");
      /** Two shops with `a` in view; `team.add` and `team.state` each wait for a gate the test opens, so a switch can be pressed at either point. */
      async function twoShops(add: "answers" | "refused") {
        const f = fakeBridge();
        const inner = f.bridge.request as unknown as (op: string, params: Record<string, unknown>) => Promise<unknown>;
        const gates = { add: held(), read: held() };
        let shop = "a";
        f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
          if (op === "team.add") {
            f.calls.push({ op, params });
            await gates.add.wait;
            if (add === "refused") throw { code: "unavailable", message: "No reply from the API. Checking whether it changed." };
            return roster(["kami"]);
          }
          if (op === "team.state") {
            f.calls.push({ op, params });
            await gates.read.wait;
            return roster(["kami"]);
          }
          if (op === "shops.list") return { shops: [{ id: "a", name: "A", owner: "Fon", role: "owner" }, { id: "b", name: "B", owner: "Fon", role: "owner" }], current: shop, left: [] };
          if (op === "shops.switch") {
            f.calls.push({ op, params });
            shop = String(params.shop);
            return {};
          }
          return inner(op, params);
        }) as unknown as typeof f.bridge.request;
        const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
        await store.actions.init();
        expect(store.getState().shops.current).toBe("a");
        return { f, store, gates };
      }
      /** Runs `body` on fake timers, so a switch's wait can run out without the test waiting for it. */
      async function onFakeTimers(body: () => Promise<void>) {
        vi.useFakeTimers();
        try {
          await body();
        } finally {
          vi.useRealTimers();
        }
      }

      it("waits for an add on its way: it answers for the shop it was made in and lists its member there, and the switch goes on after", async () => {
        const { f, store, gates } = await twoShops("answers");
        const adding = store.actions.teamAdd("kami");
        await tick();
        const switching = store.actions.switchShop("b");
        await tick();
        expect(switched(f)).toBe(false);
        expect(store.getState().shops.switching).toBe("b");
        gates.add.open();
        await expect(adding).resolves.toEqual(roster(["kami"]));
        expect(store.getState().ui.roster).toContain("kami");
        await switching;
        expect(switched(f)).toBe(true);
        expect(store.getState().shops).toMatchObject({ current: "b", switching: null });
      });

      it("waits for the read after a lost reply as well, so a member the read lists is the add's shop's", async () => {
        const { f, store, gates } = await twoShops("refused");
        const adding = store.actions.teamAdd("kami");
        gates.add.open();
        await tick(); // the reply was lost and the team is being read
        expect(f.calls.filter((c) => c.op === "team.state")).toHaveLength(1);
        const switching = store.actions.switchShop("b");
        await tick();
        expect(switched(f)).toBe(false);
        gates.read.open();
        await expect(adding).resolves.toEqual(roster(["kami"]));
        await switching;
        expect(store.getState().shops.current).toBe("b");
      });

      it("goes on after TEAM_WRITE_WAIT_MS with an add that does not answer, and the add then answered is not known for any shop, as the shop moved under it, away and back", async () => {
        const { f, store, gates } = await twoShops("answers");
        await onFakeTimers(async () => {
          const outcome = store.actions.teamAdd("kami").then(() => "taken", (e: unknown) => e);
          const away = store.actions.switchShop("b");
          await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS - 1);
          expect(switched(f)).toBe(false);
          await vi.advanceTimersByTimeAsync(1);
          await away;
          expect(store.getState().shops.current).toBe("b");
          // a count of moves and not a comparison of shops: back in the shop the add was made in, the runtime may have answered for the other
          const back = store.actions.switchShop("a");
          await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS);
          await back;
          expect(store.getState().shops.current).toBe("a");
          gates.add.open();
          expect(await outcome).toBeInstanceOf(AddUnsure);
          expect(store.getState().ui.roster).not.toContain("kami");
        });
      });

      it("lets go of a write a switch gave up waiting for, so the next switch does not wait for it again (CodeRabbit, 5 Dec 2026)", async () => {
        const { f, store, gates } = await twoShops("answers");
        await onFakeTimers(async () => {
          const outcome = store.actions.teamAdd("kami").then(() => "taken", (e: unknown) => e);
          const away = store.actions.switchShop("b");
          await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS);
          await away;
          expect(store.getState().shops.current).toBe("b");
          // the add still has no answer, and the switch back goes out at once: nothing is on its way in this shop
          const back = store.actions.switchShop("a");
          await vi.advanceTimersByTimeAsync(0);
          await back;
          expect(f.calls.filter((c) => c.op === "shops.switch")).toHaveLength(2);
          expect(store.getState().shops.current).toBe("a");
          // its late answer is still refused, as the shop moved under it
          gates.add.open();
          expect(await outcome).toBeInstanceOf(AddUnsure);
          expect(store.getState().ui.roster).not.toContain("kami");
        });
      });

      it("reads nothing when the lost reply comes after a switch that gave up waiting, and says it is not known", async () => {
        const { f, store, gates } = await twoShops("refused");
        await onFakeTimers(async () => {
          const outcome = store.actions.teamAdd("kami").then(() => "taken", (e: unknown) => e);
          const switching = store.actions.switchShop("b");
          await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS);
          await switching;
          gates.add.open();
          expect(await outcome).toBeInstanceOf(AddUnsure);
          expect(f.calls.some((c) => c.op === "team.state")).toBe(false);
        });
      });

      it("does not take a read that answers after a switch that gave up waiting for the add's own: the other shop's member says nothing of this one", async () => {
        const { f, store, gates } = await twoShops("refused");
        await onFakeTimers(async () => {
          const outcome = store.actions.teamAdd("kami").then(() => "taken", (e: unknown) => e);
          gates.add.open();
          await vi.advanceTimersByTimeAsync(0); // the reply was lost and the team is being read
          expect(f.calls.filter((c) => c.op === "team.state")).toHaveLength(1);
          const switching = store.actions.switchShop("b");
          await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS);
          await switching;
          gates.read.open();
          expect(await outcome).toBeInstanceOf(AddUnsure);
          expect(store.getState().ui.roster).not.toContain("kami");
        });
      });

      it("lists the member as before when nobody pressed the switcher", async () => {
        const { store, gates } = await twoShops("answers");
        const adding = store.actions.teamAdd("kami");
        gates.add.open();
        await expect(adding).resolves.toEqual(roster(["kami"]));
        expect(store.getState().ui.roster).toContain("kami");
      });
    });
  });

  // The runtime shows the new shop as soon as it takes `shops.switch`, and the app shows it only once `shops.list` has said so; the team ops
  // name no shop, so a write pressed in the shop still on the screen would act on the other one (CodeRabbit, 5 Dec 2026).
  describe("the team while a shop switch is on its way (CodeRabbit, 5 Dec 2026)", () => {
    const resume = { v: 1 as const, at: T0, bot: "friren", view: "chat" as const, session: null, panelOpen: false, panelTab: "details" as const, runsFull: false, runId: null, drafts: {}, sessions: [] };
    /** The team as the runtime shows it for `shop`: its one member names the shop, so an answer says which shop it was read in. */
    const teamOf = (shop: string) => ({ paused: false, since: null, members: [`of-${shop}`], routines: 0, running: [], holds: "team" as const, templates: [] });
    const approval = { id: "ap1", revision: 1 };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const gate = () => {
      let open!: () => void;
      const wait = new Promise<void>((r) => (open = r));
      return { wait, open };
    };
    const SHOPS = ["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase(), owner: "Fon", role: "owner" }));
    /** Three shops with `a` in view, each team op answering as the contract has it: the team for the writes and the read, the approval for
     *  `team.removal`, nothing for its decision, the name for a rename. Each `shops.switch` waits for a gate of its own when `holdSwitches`
     *  or `io.holdSwitch` is set (`switches`, in the order they were sent); one for a shop in `io.refuse` is refused, and `shops.list` fails
     *  while `io.listFails` is set. The next `shops.list` after `io.listGate` is set answers with the shop shown as it was asked, once that gate
     *  opens (`io.listWaiting` while it waits): a slow list. `io.shop` is the shop the runtime shows. The ops named in `slow` wait for
     *  `slowGate`. */
    async function shops(o: { holdSwitches?: boolean; slow?: string[] } = {}) {
      const f = fakeBridge();
      const inner = f.bridge.request as unknown as (op: string, params: Record<string, unknown>) => Promise<unknown>;
      const io = { listFails: false, refuse: new Set<string>(), shop: "a", holdSwitch: false, listGate: null as ReturnType<typeof gate> | null, listWaiting: false };
      const switches: ReturnType<typeof gate>[] = [];
      const slowGate = gate();
      f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
        if (op.startsWith("team.") || op === "bots.rename") {
          f.calls.push({ op, params });
          if (o.slow?.includes(op)) await slowGate.wait;
          if (op === "team.removal") return approval;
          if (op === "team.removalDecision") return {};
          if (op === "bots.rename") return { display_name: String(params.name) };
          return teamOf(io.shop);
        }
        if (op === "shops.list") {
          f.calls.push({ op, params });
          if (io.listFails) throw { code: "unavailable", message: "No reply from the API." };
          const answer = { shops: SHOPS, current: io.shop, left: [] };
          const slowList = io.listGate;
          if (slowList) {
            io.listGate = null;
            io.listWaiting = true;
            await slowList.wait;
            io.listWaiting = false;
          }
          return answer;
        }
        if (op === "shops.switch") {
          f.calls.push({ op, params });
          if (o.holdSwitches || io.holdSwitch) {
            const g = gate();
            switches.push(g);
            await g.wait;
          }
          if (io.refuse.has(String(params.shop))) throw { code: "not_found", message: "Could not switch" };
          io.shop = String(params.shop);
          return {};
        }
        return inner(op, params);
      }) as unknown as typeof f.bridge.request;
      const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
      await store.actions.init();
      expect(store.getState().shops).toMatchObject({ current: "a", switching: null });
      return { f, store, io, switches, slowGate };
    }
    /** Every team op, with the request it sends: the six writes, the rename of a member just added, and the read. */
    const ops = (a: Actions) =>
      [
        ["team.pause", () => a.teamPause(), {}],
        ["team.resume", () => a.teamResume(), {}],
        ["team.add", () => a.teamAdd("kami"), { member: "kami" }],
        ["team.removal", () => a.teamRemoval("kami"), { member: "kami" }],
        ["team.removalDecision", () => a.teamRemovalDecision(approval, true), { approval, approve: true }],
        ["team.remove", () => a.teamRemove("kami", "ap1"), { member: "kami", approval: "ap1" }],
        ["bots.rename", () => a.teamRename("kami", "Nok"), { bot: "kami", name: "Nok" }],
        ["team.state", () => a.teamState(), {}],
      ] as const;
    const teamCalls = (f: { calls: { op: string; params: Record<string, unknown> }[] }) => f.calls.filter((c) => c.op.startsWith("team.") || c.op === "bots.rename");
    const allRefused = async (a: Actions) => {
      for (const [, run] of ops(a)) await expect(run()).rejects.toMatchObject({ code: "shop_switching", message: "Switching workspaces. Try again in a moment." });
    };

    it("refuses every team op, the read too, in words and without asking the runtime, until the switch is answered and the shop shown; then each goes out as asked and answers as the contract says", async () => {
      const { f, store, switches } = await shops({ holdSwitches: true });
      const switching = store.actions.switchShop("b");
      await tick();
      expect(store.getState().shops.switching).toBe("b");
      await allRefused(store.actions);
      expect(teamCalls(f)).toEqual([]);
      switches[0].open();
      await switching;
      expect(store.getState().shops).toMatchObject({ current: "b", switching: null });
      const answers: unknown[] = [];
      for (const [, run] of ops(store.actions)) answers.push(await run());
      expect(answers).toEqual([teamOf("b"), teamOf("b"), teamOf("b"), approval, {}, teamOf("b"), undefined, teamOf("b")]);
      expect(teamCalls(f)).toEqual(ops(store.actions).map(([op, , params]) => ({ op, params: { ...params, shop: "b" } })));
    });

    it("keeps every team op held when the list fails after the switch: the shop on the screen may be one the runtime has left", async () => {
      const { f, store, io } = await shops();
      io.listFails = true;
      await store.actions.switchShop("b");
      expect(store.getState().shops).toMatchObject({ current: "a", switching: "b" });
      await allRefused(store.actions);
      expect(teamCalls(f)).toEqual([]);
    });

    it("asks for the list again when a press is refused for it, and once it says where the runtime is, shows that shop and lets the team ops go", async () => {
      const { f, store, io } = await shops();
      io.listFails = true;
      await store.actions.switchShop("b");
      io.listFails = false;
      const lists = () => f.calls.filter((c) => c.op === "shops.list").length;
      const before = lists();
      await expect(store.actions.teamPause()).rejects.toMatchObject({ code: "shop_switching" });
      await tick();
      await tick();
      expect(lists()).toBe(before + 1);
      expect(store.getState().shops).toMatchObject({ current: "b", switching: null });
      await expect(store.actions.teamPause()).resolves.toEqual(teamOf("b"));
    });

    it("lets the shop on the screen be pressed again while a switch's end is unseen, which puts the runtime there and ends the hold", async () => {
      const { f, store, io } = await shops();
      io.listFails = true;
      await store.actions.switchShop("b");
      expect(store.getState().shops).toMatchObject({ current: "a", switching: "b" });
      io.listFails = false;
      await store.actions.switchShop("a");
      expect(f.calls.filter((c) => c.op === "shops.switch").map((c) => c.params)).toEqual([{ shop: "b" }, { shop: "a" }]);
      expect(store.getState().shops).toMatchObject({ current: "a", switching: null });
      await expect(store.actions.teamPause()).resolves.toEqual(teamOf("a"));
    });

    it("ends the hold when the runtime refuses the switch and the list says it kept the shop on the screen", async () => {
      const { store, io, switches } = await shops({ holdSwitches: true });
      io.refuse.add("b");
      const switching = store.actions.switchShop("b");
      await tick();
      await expect(store.actions.teamPause()).rejects.toMatchObject({ code: "shop_switching" });
      switches[0].open();
      await switching;
      expect(store.getState().shops).toMatchObject({ current: "a", switching: null });
      await expect(store.actions.teamPause()).resolves.toEqual(teamOf("a"));
    });

    it("keeps the hold after a refused switch whose list failed: a switch whose reply was lost may have moved the runtime all the same", async () => {
      const { store, io } = await shops();
      io.refuse.add("b");
      io.listFails = true;
      await store.actions.switchShop("b");
      expect(store.getState().shops).toMatchObject({ current: "a", switching: "b" });
      await expect(store.actions.teamPause()).rejects.toMatchObject({ code: "shop_switching" });
    });

    it("does not let an older switch that ends lift the hold of a newer one", async () => {
      const { store, io, switches } = await shops({ holdSwitches: true });
      const first = store.actions.switchShop("b");
      await tick();
      const second = store.actions.switchShop("c");
      await tick();
      expect(store.getState().shops.switching).toBe("c");
      io.refuse.add("b");
      switches[0].open();
      await first;
      // the older switch was refused and its list read, and the newer one is still on its way
      expect(store.getState().shops).toMatchObject({ current: "a", switching: "c" });
      await expect(store.actions.teamPause()).rejects.toMatchObject({ code: "shop_switching" });
      switches[1].open();
      await second;
      expect(store.getState().shops).toMatchObject({ current: "c", switching: null });
    });

    it("waits for a Resume on its way before it switches, so the Resume answers for the shop it was pressed in", async () => {
      const { f, store, slowGate } = await shops({ slow: ["team.resume"] });
      const resuming = store.actions.teamResume();
      await tick();
      const switching = store.actions.switchShop("b");
      await tick();
      expect(f.calls.some((c) => c.op === "shops.switch")).toBe(false);
      // a write pressed meanwhile is refused: the switch has begun
      await expect(store.actions.teamPause()).rejects.toMatchObject({ code: "shop_switching" });
      slowGate.open();
      await expect(resuming).resolves.toEqual(teamOf("a"));
      await switching;
      expect(store.getState().shops.current).toBe("b");
      const order = f.calls.map((c) => c.op);
      expect(order.indexOf("team.resume")).toBeLessThan(order.indexOf("shops.switch"));
    });

    it("goes on after TEAM_WRITE_WAIT_MS with a Resume that does not answer, and refuses the Resume's late answer instead of handing over the other shop's team", async () => {
      const { f, store, slowGate } = await shops({ slow: ["team.resume"] });
      vi.useFakeTimers();
      try {
        const outcome = store.actions.teamResume().then((team) => team, (e: unknown) => e);
        const switching = store.actions.switchShop("b");
        await vi.advanceTimersByTimeAsync(TEAM_WRITE_WAIT_MS - 1);
        expect(f.calls.some((c) => c.op === "shops.switch")).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await switching;
        expect(store.getState().shops.current).toBe("b");
        slowGate.open();
        expect(await outcome).toMatchObject({ code: "shop_moved", message: "The workspace changed before the answer came. Check My team in that workspace to see whether it was done." });
      } finally {
        vi.useRealTimers();
      }
    });

    it("waits for a rename on its way, which names a member of the shop it was made in", async () => {
      const { f, store, slowGate } = await shops({ slow: ["bots.rename"] });
      const renaming = store.actions.teamRename("kami", "Nok");
      await tick();
      const switching = store.actions.switchShop("b");
      await tick();
      expect(f.calls.some((c) => c.op === "shops.switch")).toBe(false);
      slowGate.open();
      await renaming;
      expect(store.getState().bots.find((b) => b.name === "kami")?.display_name).toBe("Nok");
      await switching;
      const order = f.calls.map((c) => c.op);
      expect(order.indexOf("bots.rename")).toBeLessThan(order.indexOf("shops.switch"));
    });

    it("does not let a list asked before the switch was answered end its hold, though it names the switch's shop: the runtime may not show it yet", async () => {
      const { f, store, io, switches } = await shops();
      const a = store.actions;
      // A switch to b, answered from b, whose list is slow: it is on its way with b in it.
      const late = gate();
      io.listGate = late;
      const first = a.switchShop("b");
      await expect.poll(() => io.listWaiting).toBe(true);
      // The person goes back to a, which is answered and listed at once, and presses b again: a switch the runtime has not answered yet.
      await a.switchShop("a");
      expect(store.getState().shops).toMatchObject({ current: "a", switching: null });
      io.holdSwitch = true;
      const again = a.switchShop("b");
      await expect.poll(() => switches.length).toBe(1);
      // The slow list answers now, naming b from before the runtime went back to a. The runtime shows a, so the switch on its way keeps its hold,
      // and the shop on the screen stays a: a newer list already said where the runtime is (CodeRabbit, 5 Dec 2026).
      late.open();
      await first;
      expect(io.shop).toBe("a");
      expect(store.getState().shops.switching).toBe("b");
      expect(store.getState().shops.current).toBe("a");
      await expect(a.teamResume()).rejects.toMatchObject({ code: "shop_switching" });
      expect(teamCalls(f)).toEqual([]);
      // Once that switch is answered and listed, the team ops go, and to the shop the runtime shows.
      switches[0].open();
      await again;
      expect(store.getState().shops).toMatchObject({ current: "b", switching: null });
      expect(await a.teamResume()).toEqual(teamOf("b"));
      expect(teamCalls(f).map((c) => c.op)).toEqual(["team.resume"]);
    });

    it("does not put back a shop named by a list asked before a switch, once a list after the switch has said where the runtime is (CodeRabbit, 5 Dec 2026)", async () => {
      const { f, store, io } = await shops();
      const a = store.actions;
      // A list asked while a is shown (the runtime said its shops changed), which is slow: it will name a.
      const late = gate();
      io.listGate = late;
      f.emit({ event: "shops.update", bot: "buddy" });
      await expect.poll(() => io.listWaiting).toBe(true);
      // The person switches to b, which is answered and listed: b is shown and the hold is gone.
      await a.switchShop("b");
      expect(store.getState().shops).toMatchObject({ current: "b", switching: null });
      // The old list answers now, naming a. It is dropped: b stays on the screen, and a Pause goes to b, the shop the runtime shows.
      late.open();
      await expect.poll(() => io.listWaiting).toBe(false);
      await tick();
      expect(store.getState().shops.current).toBe("b");
      expect(await a.teamPause()).toEqual(teamOf("b"));
    });

    it("keeps the shop on the screen for a list asked before a switch that answers while the switch is still on its way (CodeRabbit, 5 Dec 2026)", async () => {
      const { f, store, io, switches } = await shops();
      const a = store.actions;
      // The runtime moves to b by itself, and the list that says so is slow.
      io.shop = "b";
      const late = gate();
      io.listGate = late;
      f.emit({ event: "shops.update", bot: "buddy" });
      await expect.poll(() => io.listWaiting).toBe(true);
      // The person presses c; the runtime has not answered yet.
      io.holdSwitch = true;
      const going = a.switchShop("c");
      await expect.poll(() => switches.length).toBe(1);
      // The old list answers, naming b: what the runtime showed before the switch. The screen keeps a until the switch's own list says.
      late.open();
      await expect.poll(() => io.listWaiting).toBe(false);
      await tick();
      expect(store.getState().shops).toMatchObject({ current: "a", switching: "c" });
      switches[0].open();
      await going;
      expect(store.getState().shops).toMatchObject({ current: "c", switching: null });
    });

    it("does not rename a member just added once the runtime has shown another shop by itself since the add answered: no hold covers that", async () => {
      const { f, store, io } = await shops();
      const a = store.actions;
      expect(await a.teamAdd("kami")).toEqual(teamOf("a"));
      // the shop in view left, say: the runtime shows b without a press of the switcher, and says so
      io.shop = "b";
      f.emit({ event: "shops.update", bot: "buddy" });
      await expect.poll(() => store.getState().shops.current).toBe("b");
      await expect(a.teamRename("kami", "Nok")).rejects.toMatchObject({ code: "shop_moved" });
      expect(teamCalls(f).map((c) => c.op)).toEqual(["team.add"]);
    });

    it("renames a member just added while the shop shown is the one it was added in", async () => {
      const { f, store } = await shops();
      await store.actions.teamAdd("kami");
      await store.actions.teamRename("kami", "Nok");
      expect(teamCalls(f)).toEqual([
        { op: "team.add", params: { member: "kami", shop: "a" } },
        { op: "bots.rename", params: { bot: "kami", name: "Nok", shop: "a" } },
      ]);
      expect(store.getState().bots.find((b) => b.name === "kami")?.display_name).toBe("Nok");
    });

    it("opens Add a member pre-filled from chat and clears the draft on consumption or shop switch (item 327b)", async () => {
      const { store } = await shops();
      store.actions.openAddMember("nam");
      expect(store.getState().ui.view).toBe("team");
      expect(store.getState().ui.addMemberDraft).toMatchObject({ shop: "a", template: "nam" });
      store.actions.clearAddMemberDraft();
      expect(store.getState().ui.addMemberDraft).toBeNull();
      // Pending draft for shop a is cleared if the owner switches to shop b before consuming it.
      store.actions.openAddMember("pim");
      expect(store.getState().ui.addMemberDraft).toMatchObject({ shop: "a", template: "pim" });
      await store.actions.switchShop("b");
      expect(store.getState().ui.addMemberDraft).toBeNull();
    });

    it("opens My team with Pause everyone's question asked for from Settings, keeps one ask for the shop shown, and drops it on a shop switch (item 359)", async () => {
      const { store } = await shops();
      expect(store.getState().ui.pauseAsk).toBeNull();
      store.actions.openPauseAsk();
      // The page the question lives on opens, over Chat: the window that asked for it is gone, so there is nothing to go back to.
      expect(store.getState().ui).toMatchObject({ view: "team", back: "chat", pauseAsk: { shop: "a", seq: 1 } });
      // A second press before the page has read the first is one more ask for the same page, not a second question: the ask is a single slot.
      store.actions.openPauseAsk();
      expect(store.getState().ui.pauseAsk).toMatchObject({ shop: "a", seq: 2 });
      store.actions.clearPauseAsk();
      expect(store.getState().ui.pauseAsk).toBeNull();
      // Clearing nothing changes nothing: the same state object comes back, so no page draws again for it.
      const before = store.getState();
      store.actions.clearPauseAsk();
      expect(store.getState()).toBe(before);
      // An ask for shop a that My team never read is gone once the owner switches to shop b, so b does not open a question nobody asked for.
      store.actions.openPauseAsk();
      expect(store.getState().ui.pauseAsk).toMatchObject({ shop: "a" });
      await store.actions.switchShop("b");
      expect(store.getState().ui.pauseAsk).toBeNull();
    });

    it("opens My team with a member's own page asked for from the command menu, keeps one ask, and drops it on a shop switch (item 359)", async () => {
      const { store } = await shops();
      expect(store.getState().ui.memberOpen).toBeNull();
      store.actions.openMemberPage("nam");
      // My team opens over whatever the menu was pressed on, with nothing to go back to
      expect(store.getState().ui).toMatchObject({ view: "team", back: "chat", memberOpen: { shop: "a", bot: "nam", seq: 1 } });
      // a second member found before My team has read the first is the one ask: the slot holds the newest, as the draft's does
      store.actions.openMemberPage("pim");
      expect(store.getState().ui.memberOpen).toMatchObject({ shop: "a", bot: "pim", seq: 2 });
      store.actions.clearMemberOpen();
      expect(store.getState().ui.memberOpen).toBeNull();
      // clearing nothing changes nothing: the same state object comes back, so no page draws again for it
      const before = store.getState();
      store.actions.clearMemberOpen();
      expect(store.getState()).toBe(before);
      // an ask for shop a that My team never read is gone once the owner switches to shop b, so b opens no member's page nobody asked for
      store.actions.openMemberPage("nam");
      expect(store.getState().ui.memberOpen).toMatchObject({ shop: "a", bot: "nam" });
      await store.actions.switchShop("b");
      expect(store.getState().ui.memberOpen).toBeNull();
      // the pause ask is its own slot: asking for a member's page neither makes nor takes it
      store.actions.openPauseAsk();
      store.actions.openMemberPage("nam");
      expect(store.getState().ui).toMatchObject({ pauseAsk: { shop: "b" }, memberOpen: { shop: "b", bot: "nam" } });
    });

    it("forwards addId on teamAdd and distinguishes lost-reply replay from another device's race win (item 327b)", async () => {
      const { f, store } = await shops();
      const baseReq = f.bridge.request;
      let calls = 0;
      f.bridge.request = vi.fn(async (op: string, params: Record<string, unknown> = {}) => {
        if (op === "team.add") {
          f.calls.push({ op, params });
          calls += 1;
          if (params.addId === "replay-1234" && calls === 1) throw Object.assign(new Error("dropped"), { code: "unavailable" });
          if (params.addId === "replay-1234") return { ...teamOf("a"), members: ["nam"], alreadyAddedByThisRequest: true };
          if (params.addId === "raced-1234") throw Object.assign(new Error("already on"), { code: "already_on" });
        }
        if (op === "team.state") return { ...teamOf("a"), members: ["nam"] };
        return baseReq(op as never, params as never);
      });
      const replayed = await store.actions.teamAdd("nam", "replay-1234");
      expect(replayed).toMatchObject({ members: ["nam"], alreadyAddedByThisRequest: true });
      const raced = await store.actions.teamAdd("nam", "raced-1234").catch((e) => e);
      expect(raced).toBeInstanceOf(Error);
      expect(raced.name).toBe("AddRaced");
    });

    it("drops a slow reloadBots response from an earlier workspace after switching shops (item 327b)", async () => {
      const { f, store } = await shops();
      const baseReq = f.bridge.request;
      const slow = gate();
      let holdNextBots = true;
      f.bridge.request = vi.fn(async (op: string, params: Record<string, unknown> = {}) => {
        if (op === "bots.list" && holdNextBots) {
          holdNextBots = false;
          await slow.wait;
          return { bots: [{ name: "stale-from-a", display_name: "Stale A", model: "m", provider: "p", status: "online", running: false, reasoning: "" }] };
        }
        if (op === "bots.list") {
          return { bots: [{ name: "fresh-b", display_name: "Fresh B", model: "m", provider: "p", status: "online", running: false, reasoning: "" }] };
        }
        return baseReq(op as never, params as never);
      }) as unknown as typeof f.bridge.request;
      const staleLoad = store.actions.reloadBots();
      await store.actions.switchShop("b");
      expect(store.getState().bots.map((b) => b.name)).toEqual(["fresh-b"]);
      slow.open();
      await staleLoad;
      // The slow response from shop A must never overwrite shop B's roster.
      expect(store.getState().bots.map((b) => b.name)).toEqual(["fresh-b"]);
    });

    it("opens Customize directly on Connections when requested and resets for ordinary Customize opens (item 327b)", async () => {
      const { store } = await shops();
      store.actions.openPage("customize", { tab: "connections" });
      expect(store.getState().ui.view).toBe("customize");
      expect(store.getState().ui.customizeTab).toBe("connections");
      store.actions.openPage("customize");
      expect(store.getState().ui.customizeTab).toBeNull();
    });

    it("carries the allowance offer's one routine to Customize once, and drops it on clear, another open or a workspace switch (item 237p)", async () => {
      const { store } = await shops();
      const night = { shop: "a", routine: "rt-night" };
      store.actions.openPage("customize", { night });
      expect(store.getState().ui.customizeNight).toEqual(night);
      store.actions.clearCustomizeNight();
      expect(store.getState().ui.customizeNight).toBeNull();
      store.actions.openPage("customize", { night });
      store.actions.openPage("customize");
      expect(store.getState().ui.customizeNight).toBeNull();
      store.actions.openPage("customize", { night });
      await store.actions.switchShop("b");
      expect(store.getState().ui.customizeNight).toBeNull();
    });
  });

  it("roster: bots hidden before the roster never enter it", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0, hiddenBots: () => ["kami"] });
    await store.actions.init();
    expect(store.getState().ui.roster).toEqual(["friren"]);
    expect(store.getState().selectedBot).toBe("friren");
  });

  it("send adds the user row and calls chat.send with bot + text only", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    await store.actions.send("  hello  ");
    const send = f.calls.find((c) => c.op === "chat.send")!;
    expect(send.params).toEqual({ bot: "kami", text: "hello" });
    expect(store.getState().chats.kami.messages.at(-1)).toMatchObject({ role: "user", text: "hello" });
  });

  it("send hoists skill tokens to the front on the wire; the row keeps the typed text, also after a re-read", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    await store.actions.send("before the list $plan"); // names not read yet: sent as typed
    expect(await store.actions.skills("kami")).toHaveLength(2);
    await store.actions.skills("kami");
    expect(f.calls.filter((c) => c.op === "skills.list")).toHaveLength(1); // read once per bot
    await store.actions.send(" fix $review this $plan now ");
    const sends = f.calls.filter((c) => c.op === "chat.send").map((c) => c.params.text);
    expect(sends).toEqual(["before the list $plan", "/review /plan fix this now"]);
    const row = () => store.getState().chats.kami.items.filter((i) => i.kind === "user").at(-1)!;
    expect(row()).toMatchObject({ text: "fix $review this $plan now", sent: "/review /plan fix this now", skills: ["review", "plan"] });

    f.setHistory([{ id: "h9", role: "user", text: "/review /plan fix this now", ts: T0 / 1000 }]);
    f.status("closed");
    f.status("open");
    await new Promise((r) => setTimeout(r, 0));
    const users = store.getState().chats.kami.items.filter((i) => i.kind === "user");
    expect(users.filter((i) => "sent" in i && i.sent === "/review /plan fix this now")).toHaveLength(1);
    expect(users.find((i) => i.id === "h9")).toMatchObject({ text: "fix $review this $plan now", skills: ["review", "plan"] });

    // /name anywhere, ./name and Hermes' own commands go out byte for byte, with no pill
    for (const t of ["say ./plan out loud", "fix /plan now", "/plan fix it", "/new"]) {
      await store.actions.send(t);
      expect(row()).not.toHaveProperty("skills");
    }
    expect(f.calls.filter((c) => c.op === "chat.send").map((c) => c.params.text).slice(-4)).toEqual(["say ./plan out loud", "fix /plan now", "/plan fix it", "/new"]);

    // a bridge without the op: an empty list, no error, asked again next time
    expect(await store.actions.skills("friren")).toEqual([]);
    expect(store.getState().lastError).toBeNull();
    await store.actions.skills("friren");
    expect(f.calls.filter((c) => c.op === "skills.list" && c.params.bot === "friren")).toHaveLength(2);
  });

  it("slashCommands reads the bot's `/` menu once, keeps what came, and survives a bridge without the op", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const rows = await store.actions.slashCommands("kami");
    expect(rows.map((r) => r.name)).toEqual(["model", "help"]);
    expect(rows[0]).toMatchObject({ hint: "[model|reset]", kind: "command", prefix: "/" });
    await store.actions.slashCommands("kami");
    expect(f.calls.filter((c) => c.op === "commands.list")).toHaveLength(1); // read once per bot
    // a bridge without the op: an empty list, no error, asked again next time
    expect(await store.actions.slashCommands("friren")).toEqual([]);
    expect(store.getState().lastError).toBeNull();
    await store.actions.slashCommands("friren");
    expect(f.calls.filter((c) => c.op === "commands.list" && c.params.bot === "friren")).toHaveLength(2);
  });

  it("sendWithFiles goes to the chat the box names, not to the member selected by the time it runs", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const other = store.getState().bots.find((b) => b.name !== store.getState().selectedBot)!.name;
    const picked = store.getState().selectedBot;
    await store.actions.sendWithFiles("for them", [{ name: "a.png", size: 3, kind: "file" as const, url: null, attach: "image" as const, read: async () => "QUJD" }], undefined, other);
    expect(f.calls.filter((c) => c.op === "chat.attach" || c.op === "chat.send").map((c) => c.params.bot)).toEqual([other, other]);
    expect(other).not.toBe(picked);
  });

  it("sendWithFiles attaches each file in order, then sends once; a failed attach sends nothing", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const file = (name: string, attach: "image" | "pdf" | "file", read = async () => "QUJD") =>
      ({ name, size: 3, kind: "file" as const, url: null, attach, read });
    await store.actions.sendWithFiles(" look ", [file("a.png", "image"), file("r.pdf", "pdf")]);
    const ops = f.calls.map((c) => c.op).filter((o) => o === "chat.attach" || o === "chat.send");
    expect(ops).toEqual(["chat.attach", "chat.attach", "chat.send"]);
    expect(f.calls.filter((c) => c.op === "chat.attach").map((c) => c.params)).toEqual([
      { bot: "kami", kind: "image", name: "a.png", data_base64: "QUJD" },
      { bot: "kami", kind: "pdf", name: "r.pdf", data_base64: "QUJD" },
    ]);
    const row = store.getState().chats.kami.items.at(-1)!;
    expect(row).toMatchObject({ kind: "user", text: "look", files: [{ name: "a.png" }, { name: "r.pdf" }] });

    const before = f.calls.length;
    const bad = file("b.png", "image", async () => {
      throw new Error("unreadable");
    });
    await expect(store.actions.sendWithFiles("x", [file("ok.png", "image"), bad])).rejects.toThrow("Couldn't attach b.png");
    expect(f.calls.slice(before).map((c) => c.op)).toEqual(["chat.attach"]); // no chat.send
    expect(store.getState().chats.kami.items.at(-1)).toBe(row); // no new bubble
  });

  describe("sendTo with files (Home's Chat send, item 248)", () => {
    const attachable = (name: string, read: () => Promise<string> = async () => "QUJD") =>
      ({ name, size: 3, kind: "file" as const, url: null, attach: "image" as const, read });
    const opsOf = (f: ReturnType<typeof fakeBridge>, from: number) => f.calls.slice(from).map((c) => c.op).filter((o) => o === "chat.attach" || o === "chat.send");

    it("attaches the files while Home still shows, then opens the chat and sends once", async () => {
      const f = fakeBridge();
      const store = createStore(f.bridge, { now: () => T0 });
      await store.actions.init();
      store.actions.openPage("home");
      const before = f.calls.length;
      // where the person is as each file is read, which comes just before it is attached
      const where: string[] = [];
      const file = attachable("a.png", async () => {
        where.push(`${store.getState().ui.view} ${store.getState().selectedBot}`);
        return "QUJD";
      });
      await store.actions.sendTo("friren", " look ", [file]);
      expect(where).toEqual(["home kami"]);
      expect(store.getState()).toMatchObject({ selectedBot: "friren", ui: { view: "chat" } });
      expect(opsOf(f, before)).toEqual(["chat.attach", "chat.send"]);
      expect(store.getState().chats.friren.items.at(-1)).toMatchObject({ kind: "user", text: "look", files: [{ name: "a.png" }] });
    });

    it("a file that cannot be attached opens no chat and sends nothing, so Home keeps the words and the pictures", async () => {
      const f = fakeBridge();
      const store = createStore(f.bridge, { now: () => T0 });
      await store.actions.init();
      store.actions.openPage("home");
      const before = f.calls.length;
      const bad = attachable("b.png", async () => {
        throw new Error("unreadable");
      });
      await expect(store.actions.sendTo("friren", "x", [attachable("ok.png"), bad])).rejects.toThrow("Couldn't attach b.png");
      // still on Home, still on the chat it was on: nothing opened, and nothing of the message went
      expect(store.getState()).toMatchObject({ selectedBot: "kami", ui: { view: "home" } });
      expect(opsOf(f, before)).toEqual(["chat.attach"]);
      // the chat was only read (its history row is all it holds): no bubble of this message
      expect(store.getState().chats.friren.items.map((i) => i.id)).toEqual(["h1"]);
    });

    it("a message that must wait attaches its files when it goes out, not before: nothing is staged for another message", async () => {
      const f = fakeBridge();
      f.setRunning(true);
      const store = createStore(f.bridge, { now: () => T0 });
      await store.actions.init();
      store.actions.openPage("home");
      const before = f.calls.length;
      await store.actions.sendTo("friren", "later", [attachable("a.png")]);
      // an answer is running in that chat: the message waits, with its files, and the bridge has been asked to attach nothing
      expect(opsOf(f, before)).toEqual([]);
      expect(store.getState()).toMatchObject({ selectedBot: "friren", ui: { view: "chat" } });
      expect(store.getState().chats.friren.items.at(-1)).toMatchObject({ kind: "user", text: "later", held: true, files: [{ name: "a.png" }] });
    });

    it("a message that must wait is queued before the chat opens, not after", async () => {
      const f = fakeBridge();
      f.setRunning(true);
      const seen: string[] = [];
      const store = createStore(f.bridge, {
        now: () => T0,
        onAction: (a) => {
          if (a.type === "select") seen.push(`select ${a.bot}`);
          if (a.type === "local.user" && a.held) seen.push(`held ${a.text}`);
        },
      });
      await store.actions.init();
      store.actions.openPage("home");
      seen.length = 0;
      await store.actions.sendTo("friren", "later", [attachable("a.png")]);
      expect(seen).toEqual(["held later", "select friren"]);
    });

    it("a turn that ends while the chat opens cannot have the files attached after Home has gone: the message is already queued, and a file that cannot be attached shows on its row", async () => {
      const f = fakeBridge();
      f.setRunning(true);
      const store = createStore(f.bridge, { now: () => T0 });
      await store.actions.init();
      store.actions.openPage("home");
      // the chat's reads are slow, as on a slow link: opening it waits for this one
      let release!: () => void;
      const slow = new Promise<void>((r) => (release = r));
      let reached!: () => void;
      const opening = new Promise<void>((r) => (reached = r));
      const ask = f.bridge.request as unknown as (op: string, params: Record<string, unknown>) => Promise<unknown>;
      f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
        if (op === "elsewhere.list") {
          reached();
          await slow;
        }
        return ask(op, params);
      }) as BridgeLike["request"];
      const before = f.calls.length;
      const bad = attachable("b.png", async () => {
        throw new Error("unreadable");
      });
      const sending = store.actions.sendTo("friren", "later", [bad]);
      await opening;
      // the answer that was running there ends while the chat opens
      f.emit({ event: "turn.end", bot: "friren", outcome: "done" });
      release();
      // Home, which is gone by now, is not left to fail with no box to show it in: the send is over
      await expect(sending).resolves.toBeNull();
      await new Promise((r) => setTimeout(r, 0));
      expect(opsOf(f, before)).toEqual([]);
      expect(store.getState()).toMatchObject({ selectedBot: "friren", ui: { view: "chat" } });
      expect(store.getState().chats.friren.items.at(-1)).toMatchObject({ kind: "user", text: "later", files: [{ name: "b.png" }], error: "unreadable" });
    });
  });

  it("reconnect keeps state and re-reads the chat without duplicating it", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    f.emit({ event: "message", bot: "kami", id: "m-1", text: "answer" });
    await store.actions.selectBot("friren");
    f.emit({ event: "message", bot: "kami", id: "m-2", text: "while away" });
    expect(store.getState().unread.kami).toBe(1);

    f.status("closed");
    expect(store.getState().conn).toBe("closed");
    expect(store.getState().chats.kami.messages.map((m) => m.id)).toEqual(["h1", "m-1", "m-2"]); // kept while down

    f.setHistory([
      { id: "h1", role: "user", text: "hi", ts: T0 / 1000 - 10 },
      { id: "m-1", role: "assistant" as never, text: "answer", ts: T0 / 1000 },
    ]);
    f.status("open");
    await new Promise((r) => setTimeout(r, 0));
    const s = store.getState();
    expect(s.conn).toBe("open");
    expect(s.selectedBot).toBe("friren");
    expect(s.unread.kami).toBe(1);
    expect(s.chats.kami.messages.map((m) => m.id)).toEqual(["h1", "m-1", "m-2"]);
    expect(s.chats.kami.messages.filter((m) => m.id === "m-1")).toHaveLength(1);
  });

  it("approval response calls the bridge and resolves the card", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    f.emit({ event: "approval.request", bot: "kami", request_id: "ap1", title: "t", command: "c", choices: ["once", "deny"] });
    await store.actions.respondApproval("ap1", "deny");
    expect(f.calls.find((c) => c.op === "approval.respond")!.params).toEqual({ bot: "kami", request_id: "ap1", choice: "deny" });
    expect(store.getState().chats.kami.items.find((i) => i.kind === "approval")).toMatchObject({ resolved: "deny" });
  });

  it("losing the bridge mid-turn ends the turn as interrupted, not done after reconnect", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    f.emit({ event: "turn.start", bot: "kami" });
    f.emit({ event: "tool.start", bot: "kami", tool_id: "t1", name: "terminal", detail: "sleep 30" });
    expect(store.getState().chats.kami.turn).not.toBeNull();
    f.status("closed");
    let s = store.getState();
    expect(s.chats.kami.turn).toBeNull(); // no live activity line / Stop during the outage
    expect(s.chats.kami.lastTurn?.outcome).toBe("interrupted");
    f.setRunning(false);
    f.status("open");
    await new Promise((r) => setTimeout(r, 0));
    s = store.getState();
    expect(s.chats.kami.lastTurn?.outcome).toBe("interrupted"); // reconnect does not rewrite it to "done"
    expect(f.calls.filter((c) => c.op === "chat.send")).toHaveLength(0); // nothing resent
  });

  it("an offline bot's chat stops loading and carries the error", async () => {
    const f = fakeBridge();
    f.setOffline("friren");
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    await store.actions.selectBot("friren");
    const c = store.getState().chats.friren;
    expect(c.loaded).toBe(true);
    expect(c.openError).toMatch(/gateway could not start/);
  });

  it("ui actions", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge);
    store.actions.togglePanel();
    expect(store.getState().ui.panelOpen).toBe(true);
    store.actions.setTheme("light");
    expect(store.getState().ui.theme).toBe("light");
    store.actions.openSettings("providers");
    expect(store.getState().ui).toMatchObject({ view: "settings", settingsPage: "providers" });
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("chat");
    store.actions.openSession("s1");
    expect(store.getState().ui).toMatchObject({ view: "session", session: "s1" });
    await store.actions.selectBot("kami");
    expect(store.getState().ui.view).toBe("chat");
    store.actions.openSession("s1");
    store.actions.openSession(null);
    expect(store.getState().ui).toMatchObject({ view: "chat", session: null });
  });

  it("a page's back returns where it was opened from: a session, through another page, else the chat", () => {
    const f = fakeBridge();
    const store = createStore(f.bridge);
    store.actions.openSession("s1");
    store.actions.openAutomations();
    store.actions.openPlugins("kami");
    store.actions.openSettings();
    store.actions.closeSettings();
    expect(store.getState().ui).toMatchObject({ view: "session", session: "s1" });
    store.actions.openSession(null);
    store.actions.openPlugins("kami");
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("chat");
    // a session closed while the page was open: back lands on the chat
    store.actions.openSession("s1");
    store.actions.openSettings();
    store.actions.openSession(null);
    store.actions.openSettings();
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("chat");
  });

  it("the menu's pages each fill the main column, and choosing a member brings the chat back", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    expect(MENU_PAGES).toEqual(["home", "needs", "team", "code", "artifacts", "customize", "history"]);
    for (const page of MENU_PAGES) {
      store.actions.openPage(page);
      expect(store.getState().ui.view).toBe(page);
    }
    await store.actions.selectBot("kami");
    expect(store.getState().ui).toMatchObject({ view: "chat", thread: null });
  });

  it("starts on Home: on a first run, after a restart that left Home open, and when the member saved is gone", async () => {
    const snap = (over: Partial<ResumeSnap>): ResumeSnap => ({
      v: 1,
      at: T0,
      bot: "kami",
      view: "chat",
      session: null,
      panelOpen: false,
      panelTab: "details",
      runsFull: false,
      runId: null,
      drafts: {},
      sessions: [],
      ...over,
    });
    const startsOn = async (resume: ResumeSnap | null) => {
      const store = createStore(fakeBridge().bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
      await store.actions.init();
      return store.getState();
    };
    // a first run: Home, with the first member chosen behind it
    expect(await startsOn(null)).toMatchObject({ selectedBot: "kami", ui: { view: "home" } });
    expect(await startsOn(snap({ view: "home" }))).toMatchObject({ selectedBot: "kami", ui: { view: "home" } });
    expect(await startsOn(snap({ bot: "gone" }))).toMatchObject({ ui: { view: "home" } });
  });

  it("starts where the person left off instead: the chat they had open, or the terminal session", async () => {
    const f = fakeBridge();
    const resume = { v: 1 as const, at: T0, bot: "friren", view: "chat" as const, session: null, panelOpen: false, panelTab: "details" as const, runsFull: false, runId: null, drafts: {}, sessions: [] };
    const store = createStore(f.bridge, { now: () => T0, resume: () => resume, hiddenBots: () => [] });
    await store.actions.init();
    expect(store.getState()).toMatchObject({ selectedBot: "friren", ui: { view: "chat", thread: null } });
    const inSession = createStore(fakeBridge().bridge, { now: () => T0, resume: () => ({ ...resume, view: "session" as const, session: "s1" }), hiddenBots: () => [] });
    await inSession.actions.init();
    expect(inSession.getState().ui).toMatchObject({ view: "session", session: "s1" });
  });

  it("reopens a chat of its own on restart only when the workspace matches and the runtime still has it; falls back to Home otherwise (item 383c4e)", async () => {
    const baseResume: ResumeSnap = {
      v: 1,
      at: T0,
      bot: "kami",
      view: "chat",
      thread: "cht-1",
      shop: "shop-a",
      session: null,
      panelOpen: false,
      panelTab: "details",
      runsFull: false,
      runId: null,
      drafts: {},
      sessions: [],
    };
    const makeBridge = (opts: {
      currentShop: string | null;
      shopsFail?: boolean;
      threadsFail?: boolean;
      threads: { thread: string; title: string }[];
      openMissing?: boolean;
      holdThreads?: Promise<void>;
      onThreadList?: () => void;
      holdOpen?: Promise<void>;
      onThreadOpen?: () => void;
    }) => {
      const f = fakeBridge();
      const inner = f.bridge.request as unknown as (op: string, params: Record<string, unknown>) => Promise<unknown>;
      f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
        if (op === "shops.list") {
          if (opts.shopsFail) throw { code: "offline", message: "offline" };
          return {
            shops: opts.currentShop ? [{ id: opts.currentShop, name: "Shop", owner: "Fon", role: "owner" }] : [],
            current: opts.currentShop,
            left: [],
          };
        }
        if (op === "thread.list") {
          opts.onThreadList?.();
          if (opts.holdThreads) await opts.holdThreads;
          if (opts.threadsFail) throw { code: "offline", message: "offline" };
          return {
            threads: opts.threads.map((t) => ({ thread: t.thread, title: t.title, cwd: "", started_at: T0 / 1000, running: false, needs: false, message_count: 2, kind: "chat" })),
          };
        }
        if (op === "thread.open") {
          f.calls.push({ op, params });
          opts.onThreadOpen?.();
          if (opts.holdOpen) await opts.holdOpen;
          if (opts.openMissing) throw { code: "thread_not_found", message: "gone" };
          return { thread: params.thread, session_id: params.thread, title: "Saved chat", cwd: "", messages: [{ id: "m1", role: "user", text: "hello", ts: T0 / 1000 }], running: false, model: "", provider: "", reasoning: "" };
        }
        return inner(op, params);
      }) as unknown as typeof f.bridge.request;
      return f;
    };

    // 1. Same workspace + thread exists: reopens the exact chat of its own and loads its messages.
    const same = makeBridge({ currentShop: "shop-a", threads: [{ thread: "cht-1", title: "Saved chat" }] });
    const s1 = createStore(same.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    await s1.actions.init();
    expect(s1.getState()).toMatchObject({ selectedBot: "kami", ui: { view: "chat", thread: "cht-1" } });
    expect(s1.getState().chats["fold:kami:cht-1"]?.loaded).toBe(true);

    // 2. Different workspace: never opens another workspace's thread; opens Home and clears pendingThreadRestore.
    const otherShop = makeBridge({ currentShop: "shop-b", threads: [{ thread: "cht-1", title: "Other" }] });
    const s2 = createStore(otherShop.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    await s2.actions.init();
    expect(s2.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(s2.pendingThreadRestore()).toBeNull();
    expect(otherShop.calls.filter((c) => c.op === "thread.open")).toEqual([]);

    // 3. Practice / deleted chat (not in thread.list after restart): opens Home, never main chat, and clears pendingThreadRestore.
    const gone = makeBridge({ currentShop: "shop-a", threads: [] });
    const s3 = createStore(gone.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    await s3.actions.init();
    expect(s3.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(s3.pendingThreadRestore()).toBeNull();
    expect(gone.calls.filter((c) => c.op === "thread.open")).toEqual([]);

    // 4. shops.list failed transiently: stays on Home in UI, preserves pendingThreadRestore until user navigates or signs out.
    const failedShops = makeBridge({ currentShop: "shop-a", shopsFail: true, threads: [{ thread: "cht-1", title: "Saved chat" }] });
    const { shop: _noShop, ...noShopResume } = baseResume;
    const s4 = createStore(failedShops.bridge, { now: () => T0, resume: () => noShopResume, hiddenBots: () => [] });
    await s4.actions.init();
    expect(s4.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(failedShops.calls.filter((c) => c.op === "thread.open")).toEqual([]);
    expect(s4.pendingThreadRestore()).toEqual({ bot: "kami", thread: "cht-1" });
    // Navigating away clears pendingThreadRestore immediately.
    s4.actions.openPage("needs");
    expect(s4.pendingThreadRestore()).toBeNull();

    // 4b. thread.list failed transiently while workspace matched: stays on Home with pendingThreadRestore active, cleared on sign-out.
    const failedThreads = makeBridge({ currentShop: "shop-a", threadsFail: true, threads: [] });
    const s4b = createStore(failedThreads.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    await s4b.actions.init();
    expect(s4b.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(s4b.pendingThreadRestore()).toEqual({ bot: "kami", shop: "shop-a", thread: "cht-1" });
    s4b.dispatch({ type: "drafts.cleared" });
    expect(s4b.pendingThreadRestore()).toBeNull();

    // 5. Thread vanished between thread.list and thread.open (thread_not_found): falls back to Home with no pendingThreadRestore.
    const vanished = makeBridge({ currentShop: "shop-a", threads: [{ thread: "cht-1", title: "Saved chat" }], openMissing: true });
    const s5 = createStore(vanished.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    await s5.actions.init();
    expect(s5.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(s5.pendingThreadRestore()).toBeNull();

    // 6. Person clicks another page while boot is waiting on threads: never yanked back into cht-1 and never calls thread.open.
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const threadsStarted = new Promise<void>((r) => (started = r));
    const navigating = makeBridge({
      currentShop: "shop-a",
      threads: [{ thread: "cht-1", title: "Saved chat" }],
      holdThreads: hold,
      onThreadList: () => started(),
    });
    const s6 = createStore(navigating.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    const booting = s6.actions.init();
    await threadsStarted;
    s6.actions.openPage("needs");
    release();
    await booting;
    expect(s6.getState().ui).toMatchObject({ view: "needs", thread: null });
    expect(navigating.calls.filter((c) => c.op === "thread.open")).toEqual([]);

    // 7. Thread is removed while startup thread.open is in flight: late response neither selects nor caches the removed chat.
    let releaseOpen!: () => void;
    const holdOpen = new Promise<void>((r) => (releaseOpen = r));
    let openStarted!: () => void;
    const openBegan = new Promise<void>((r) => (openStarted = r));
    const removedDuringOpen = makeBridge({
      currentShop: "shop-a",
      threads: [{ thread: "cht-1", title: "Saved chat" }],
      holdOpen,
      onThreadOpen: () => openStarted(),
    });
    const s7 = createStore(removedDuringOpen.bridge, { now: () => T0, resume: () => baseResume, hiddenBots: () => [] });
    const booting7 = s7.actions.init();
    await openBegan;
    removedDuringOpen.emit({ event: "thread.removed", bot: "kami", thread: "cht-1" } as unknown as BridgeEvent);
    releaseOpen();
    await booting7;
    expect(s7.getState().ui).toMatchObject({ view: "home", thread: null });
    expect(s7.getState().chats["fold:kami:cht-1"]).toBeUndefined();

    // 8. thread.added with link synchronously patches row.link and records durableThreadId before thread.list finishes.
    resetDurableThreads();
    const s8Bridge = makeBridge({ currentShop: "shop-a", threads: [{ thread: "chat-new-sync-1", title: "Fresh" }] });
    const s8 = createStore(s8Bridge.bridge, { now: () => T0, hiddenBots: () => [] });
    await s8.actions.init();
    s8Bridge.emit({
      event: "thread.added",
      bot: "kami",
      session: "chat-new-sync-1",
      thread: "chat-new-sync-1",
      title: "Fresh",
      link: { workspace: "shop-a", chat: "cht-sync-1" },
    } as unknown as BridgeEvent);
    expect(s8.getState().threads.kami?.find((r) => r.thread === "chat-new-sync-1")?.link).toEqual({
      workspace: "shop-a",
      chat: "cht-sync-1",
    });
    expect(durableThreadId("shop-a", "kami", "chat-new-sync-1")).toBe("cht-sync-1");
    resetDurableThreads();
  });

  it("Home is a menu page: Settings opened from it returns to it", () => {
    const store = createStore(fakeBridge().bridge);
    store.actions.openPage("home");
    store.actions.openSettings();
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("home");
  });

  it("a page opened from a menu page returns to that menu page: Settings, Automations, Plugins and Tasks", () => {
    const store = createStore(fakeBridge().bridge);
    store.actions.openPage("history");
    store.actions.openSettings();
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("history");
    // page to page, the first page's way back holds
    store.actions.openPage("customize");
    store.actions.openAutomations();
    store.actions.openPlugins("kami");
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("customize");
    store.actions.openPage("code");
    store.actions.openTasks();
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("code");
  });

  it("leaving a menu page the way the chat's shortcuts do (closeSettings) lands on the chat, never on another page", () => {
    const store = createStore(fakeBridge().bridge);
    store.actions.openPage("history");
    store.actions.openSettings();
    store.actions.openPage("team");
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe("chat");
  });

  it("Search opens History and asks its box for the focus on every press; the History row does not", () => {
    const store = createStore(fakeBridge().bridge);
    const seq = store.getState().ui.findSeq;
    store.actions.openPage("history", { find: true });
    expect(store.getState().ui).toMatchObject({ view: "history", findSeq: seq + 1 });
    store.actions.openPage("history", { find: true });
    expect(store.getState().ui.findSeq).toBe(seq + 2);
    store.actions.openPage("history");
    expect(store.getState().ui.findSeq).toBe(seq + 2);
  });

  it("the palette's Search History for ... carries its words, and a plain press carries none", () => {
    const store = createStore(fakeBridge().bridge);
    store.actions.openPage("history", { find: true, query: "refund" });
    expect(store.getState().ui.findQuery).toBe("refund");
    store.actions.openPage("history", { find: true });
    expect(store.getState().ui.findQuery).toBe("");
  });

  it("a draft put in from Settings opened on a menu page lands in the chat, where its composer is", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    store.actions.openPage("history");
    store.actions.openSettings("agents");
    store.actions.prefill("set up an agent");
    expect(store.getState().ui.view).toBe("chat");
    expect(store.getState().ui.draft).toMatchObject({ bot: "kami", text: "set up an agent" });
  });

  it("Reply there: the chip goes along as reply_to once, then clears; a turn end re-reads the places", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const a = away("e1", T0 / 1000 - 5, { place: "#og-dev", reply_target: "slack:C1:1794.5" });
    const chip = replyChipFor(a)!;
    expect(chip).toEqual({ session_id: "e1", source: "slack", place: "#og-dev", kind: "thread" });
    expect(replyChipFor(away("c1", 1, { source: "cron" }))).toBeNull();
    expect(replyChipFor(away("d1", 1, { source: "discord", reply_target: "discord:42" }))!.kind).toBe("channel");

    store.actions.setReplyTo(chip);
    expect(f.calls.filter((c) => c.op === "chat.send")).toHaveLength(0); // the chip alone sends nothing
    await store.actions.send("결과 요약해서 남겨줘");
    const sends = f.calls.filter((c) => c.op === "chat.send");
    expect(sends.map((c) => c.params)).toEqual([{ bot: "kami", text: "결과 요약해서 남겨줘", reply_to: "e1" }]);
    expect(store.getState().replyTo.kami).toBeNull();
    expect(store.getState().chats.kami.items.at(-1)).toMatchObject({ kind: "user", reply: { source: "slack", label: "#og-dev" } });

    const lists = () => f.calls.filter((c) => c.op === "elsewhere.list").length;
    const before = lists();
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    expect(lists()).toBe(before + 1);

    // the next message, without a chip, is plain
    await store.actions.send("there");
    expect(f.calls.filter((c) => c.op === "chat.send").at(-1)!.params).toEqual({ bot: "kami", text: "there" });
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    expect(lists()).toBe(before + 1);
  });

  it("a send from Home neither carries nor clears the chat box's Reply there chip, which it cannot show", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const chip = replyChipFor(away("e1", T0 / 1000 - 5, { place: "#og-dev", reply_target: "slack:C1:1794.5" }))!;
    store.actions.setReplyTo(chip, "kami");
    const sent = () => f.calls.filter((c) => c.op === "chat.send").map((c) => c.params);
    // Home's Cmd+Enter (stays on Home) and Enter (opens the chat)
    await store.actions.sendAway("kami", "from Home, staying");
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    await store.actions.sendTo("kami", "from Home, opening");
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    expect(sent()).toEqual([
      { bot: "kami", text: "from Home, staying" },
      { bot: "kami", text: "from Home, opening" },
    ]);
    expect(store.getState().chats.kami.items.filter((i) => i.kind === "user" && i.reply)).toEqual([]);
    // the chip is still the chat box's, for the person's own next message there
    expect(store.getState().replyTo.kami).toEqual(chip);
    await store.actions.send("from the chat box");
    expect(sent().at(-1)).toEqual({ bot: "kami", text: "from the chat box", reply_to: "e1" });
    expect(store.getState().replyTo.kami).toBeNull();
  });

  it("a replay, Regenerate or a turn's Try again, carries no reply target and leaves the Reply there chip for the next message typed in the box (item 324)", async () => {
    const f = fakeBridge();
    // a question and its answer: the words Regenerate sends again are the question's
    f.setHistory([
      { id: "h1", role: "user", text: "what is the total?", ts: T0 / 1000 - 20 },
      { id: "h2", role: "assistant" as never, text: "It is 120 baht.", ts: T0 / 1000 - 10 },
    ]);
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const chip = replyChipFor(away("e1", T0 / 1000 - 5, { place: "#og-dev", reply_target: "slack:C1:1794.5" }))!;
    // the person pointed their next message at a thread elsewhere, and has not typed it yet
    store.actions.setReplyTo(chip, "kami");
    const sent = () => f.calls.filter((c) => c.op === "chat.send").map((c) => c.params);
    // the chat hands these words to `sendAway` (chat/Chat.tsx), for the answer row's Regenerate and a failed turn's Try again alike
    const again = replayTarget(selectTimeline(store.getState(), "kami"));
    expect(again).toEqual({ answer: "h2", text: "what is the total?" });
    await store.actions.sendAway("kami", again!.text);
    // the words went as they were, with no reply target on them, so the bubble shows no thread either
    expect(sent()).toEqual([{ bot: "kami", text: "what is the total?" }]);
    expect(store.getState().chats.kami.items.filter((i) => i.kind === "user" && i.reply)).toEqual([]);
    // and the chip is still there: the replay did not use it up
    expect(store.getState().replyTo.kami).toEqual(chip);
    f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
    // it is the person's own next message that takes it, once
    await store.actions.send("and the tax?");
    expect(sent().at(-1)).toEqual({ bot: "kami", text: "and the tax?", reply_to: "e1" });
    expect(store.getState().replyTo.kami).toBeNull();
  });

  it("sendTo sends to the member it was given, even when another is pressed while that chat loads", async () => {
    const f = fakeBridge();
    // Once the app is up, opening Friren's chat waits until the test lets it (its places, which every selection
    // loads), so the person can press Kami in between. init's own look at each member's asks is not held.
    let letOpen!: () => void;
    const opening = new Promise<void>((resolve) => (letOpen = resolve));
    let held = false;
    const inner = f.bridge.request;
    f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
      if (held && op === "elsewhere.list" && params.bot === "friren") await opening;
      return (inner as (op: string, params: Record<string, unknown>) => Promise<unknown>)(op, params);
    }) as BridgeLike["request"];
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    held = true;
    const sending = store.actions.sendTo("friren", "for Friren only");
    // the person presses Kami while Friren's chat loads: the selection moves at once, its own loads follow
    const pressed = store.actions.selectBot("kami");
    expect(store.getState().selectedBot).toBe("kami");
    letOpen();
    await Promise.all([sending, pressed]);
    expect(f.calls.filter((c) => c.op === "chat.send").map((c) => c.params)).toEqual([{ bot: "friren", text: "for Friren only" }]);
    expect(store.getState().chats.kami?.items.some((i) => i.kind === "user" && i.text === "for Friren only") ?? false).toBe(false);
  });

  // Item 382b: Home says where a message went, so it has to know when the runtime did not take one. The chat is there all the same, with the
  // words in it.
  describe("telling the one who sent a message what became of it", () => {
    /** A runtime that makes chats and, while `refuses`, takes no message. */
    async function opened() {
      const f = fakeBridge();
      const at: { refuses: boolean; why: unknown } = { refuses: true, why: new Error("Kami is paused") };
      const inner = f.bridge.request as (op: string, params: Record<string, unknown>) => Promise<unknown>;
      f.bridge.request = (async (op: string, params: Record<string, unknown>) => {
        if (op === "thread.create") return { thread: "t1", title: "", last: T0 / 1000 };
        if (op === "chat.send" && at.refuses) throw at.why;
        return inner(op, params);
      }) as BridgeLike["request"];
      const store = createStore(f.bridge, { now: () => T0 });
      await store.actions.init();
      /** What the person sent from here to chat `key`, each with what went wrong and, when nobody knows whether it went, that. */
      const said = (key: string) =>
        (store.getState().chats[key]?.items ?? []).flatMap((i) => (i.kind === "user" && i.id.startsWith("local-") ? [[i.text, i.error ?? null, ...(i.unsure ? ["not known"] : [])]] : []));
      return { f, at, store, said };
    }
    const NEW = folderKey("kami", "t1");
    const picture = { name: "a.png", size: 3, kind: "file" as const, url: null, attach: "image" as const, read: async () => "QUJD" };
    const sends = [
      ["a new chat, left closed", NEW, (a: Actions) => a.newThreadWith("kami", "price this shelf", true), "t1"],
      ["a new chat, opened", NEW, (a: Actions) => a.newThreadWith("kami", "price this shelf"), "t1"],
      ["a new chat, with a file", NEW, (a: Actions) => a.newThreadWith("kami", "price this shelf", true, { files: [picture] }), "t1"],
      ["a main chat, left closed", "kami", (a: Actions) => a.sendAway("kami", "price this shelf"), null],
      ["a main chat, left closed, with a file", "kami", (a: Actions) => a.sendAway("kami", "price this shelf", [picture]), null],
      ["a main chat, opened", "kami", (a: Actions) => a.sendTo("kami", "price this shelf"), null],
      ["a main chat, opened, with a file", "kami", (a: Actions) => a.sendTo("kami", "price this shelf", [picture]), null],
    ] as const;

    it.each(sends)("says why the runtime did not take it, for %s, and keeps the words there marked as not sent", async (_where, key, send, thread) => {
      const { store, said } = await opened();
      expect(await send(store.actions)).toEqual(thread === null ? { error: "Kami is paused" } : { thread, refused: { error: "Kami is paused" } });
      expect(said(key)).toEqual([["price this shelf", "Kami is paused"]]);
    });

    it.each(sends)("says that nobody knows, for %s, when its answer was lost, and marks the words so in the chat (item 383c3b)", async (_where, key, send, thread) => {
      const { at, store, said } = await opened();
      at.why = { code: "unconfirmed", message: "No answer came back" };
      const why = { error: "No answer came back", unsure: true };
      expect(await send(store.actions)).toEqual(thread === null ? why : { thread, refused: why });
      expect(said(key)).toEqual([["price this shelf", "No answer came back", "not known"]]);
    });

    it("marks one that waited its turn the same way, and a refusal of one never as not known (item 383c3b)", async () => {
      const { f, at, store, said } = await opened();
      at.why = { code: "unconfirmed", message: "No answer came back" };
      f.emit({ event: "turn.start", bot: "kami" });
      await store.actions.sendAway("kami", "price this shelf");
      f.emit({ event: "turn.end", bot: "kami", outcome: "done" });
      await vi.waitFor(() => expect(said("kami")).toEqual([["price this shelf", "No answer came back", "not known"]]));
      at.why = { code: "rate_limited", message: "Kami takes 60 an hour" };
      expect(await store.actions.sendAway("kami", "and this one")).toEqual({ error: "Kami takes 60 an hour" });
      expect(said("kami").at(-1)).toEqual(["and this one", "Kami takes 60 an hour"]);
    });

    it.each(sends)("says nothing is wrong when it was taken, for %s", async (_where, key, send, thread) => {
      const { at, store, said } = await opened();
      at.refuses = false;
      expect(await send(store.actions)).toEqual(thread === null ? null : { thread, refused: null });
      expect(said(key)).toEqual([["price this shelf", null]]);
    });

    it("says nothing is wrong of one that waits its turn in the chat", async () => {
      const { f, store, said } = await opened();
      f.emit({ event: "turn.start", bot: "kami" });
      expect(await store.actions.sendAway("kami", "price this shelf")).toBeNull();
      expect(await store.actions.sendTo("kami", "and this one", [picture])).toBeNull();
      expect(said("kami")).toEqual([["price this shelf", null], ["and this one", null]]);
    });
  });
});

describe("SESSIONS chats in the same reducer", () => {
  it("a folder chat's events (tagged session) land under their own key and never move the bot's chat", () => {
    let s = reduce(initialState(), { type: "chat.opened", bot: "kami", res: opened(), now: T0 });
    const key = folderKey("kami", "f1");
    s = run(s, realTurn("kami").map((e) => ({ ...e, session: "f1" })));
    s = reduce(s, { type: "event", ev: { event: "bot.status", bot: "kami", session: "f1", status: "online", running: true }, now: T0 });
    expect(s.chats[key].messages.map((m) => m.text)).toEqual(["`echo manut-probe` 결과 `manut-probe`가 출력됐고 exit code는 0입니다."]);
    expect(s.chats[key].lastTurn?.steps.map((x) => x.detail)).toEqual(["echo manut-probe"]);
    expect(s.chats.kami.items.filter((i) => i.kind !== "user")).toEqual([]); // the bot's own chat is untouched
    expect(s.chats.kami.turn).toBeNull();
  });

  it("answers on a session chat go to its route, not to the bridge's main chat", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    const got: string[] = [];
    setChatRoute("agent:s9", {
      label: "Claude Code · app",
      open: () => undefined,
      send: async () => undefined,
      interrupt: async () => undefined,
      approve: async (id, choice) => void got.push(`${id}:${choice}`),
      clarify: async (id, a) => void got.push(`${id}=${a}`),
    });
    store.dispatch({ type: "event", ev: { event: "approval.request", bot: "agent:s9", request_id: "r1", title: "Run this command?", command: "rm -rf build", choices: ["deny", "once", "session"] }, now: T0 });
    await store.actions.respondApproval("r1", "session", "agent:s9");
    expect(got).toEqual(["r1:session"]);
    expect(f.calls.some((c) => c.op === "approval.respond")).toBe(false);
    expect(store.getState().chats["agent:s9"].items.find((i) => i.kind === "approval")).toMatchObject({ resolved: "session" });
    // a closed session refuses instead of answering the bot's main chat
    setChatRoute("agent:s9", null);
    expect(chatRoute("agent:s9")).toBeUndefined();
    store.dispatch({ type: "event", ev: { event: "approval.request", bot: "agent:s9", request_id: "r2", title: "t", command: "c", choices: ["once"] }, now: T0 });
    await store.actions.respondApproval("r2", "once", "agent:s9");
    expect(f.calls.some((c) => c.op === "approval.respond")).toBe(false);
    expect(store.getState().lastError).toMatch(/ended/);
  });

  it("losing the bridge ends Hermes chats' turns but not a shell agent chat's", async () => {
    const f = fakeBridge();
    const store = createStore(f.bridge, { now: () => T0 });
    await store.actions.init();
    store.dispatch({ type: "event", ev: { event: "turn.start", bot: "agent:s1" }, now: T0 });
    f.emit({ event: "turn.start", bot: "kami", session: "f1" });
    f.status("closed");
    const s = store.getState();
    expect(s.chats["agent:s1"].turn).not.toBeNull();
    expect(s.chats[folderKey("kami", "f1")].turn).toBeNull();
  });
});

// The real fan-out turn on kami (bridge/tests/fixtures/real-subagent-turn.json), as the bridge's subagent events:
// the parent's turn ends before the two children report back.
describe("subagent events: one fan-out per delegate_task, one row per subagent", () => {
  const bot = "kami";
  const g0 = "Run the shell command `date +%F` in the terminal exactly once and return its exact stdout";
  const g1 = "Run the shell command `uname -s` in the terminal exactly once and return its exact stdout";
  const sub = (id: string, index: number, goal: string, state: string, extra: Record<string, unknown> = {}) =>
    ({ event: "subagent", bot, id, index, count: 2, goal, model: "claude-fable-5-2", state, ...extra }) as BridgeEvent;
  const d = { delegation: "deleg_40dc82e8" };
  const turn: BridgeEvent[] = [
    { event: "turn.start", bot },
    { event: "tool.start", bot, tool_id: "t1", name: "delegate_task", detail: "2 tasks" },
    sub("sa-0", 0, g0, "queued"),
    sub("sa-1", 1, g1, "queued"),
    sub("sa-0", 0, g0, "running", d),
    sub("sa-1", 1, g1, "running", d),
    { event: "tool.end", bot, tool_id: "t1", name: "delegate_task", ok: true, ms: 98 },
    sub("sa-1", 1, g1, "thinking", d),
    sub("sa-1", 1, g1, "running", { ...d, tool: "terminal", step: "uname -s" }),
    { event: "message", bot, id: "m1", text: "Both are on it." },
    { event: "turn.end", bot, outcome: "done" },
    sub("sa-1", 1, g1, "done", { ...d, summary: "Darwin", seconds: 6.1 }),
    sub("sa-0", 0, g0, "done", { ...d, summary: "2026-11-11", seconds: 8.8 }),
  ];
  const fanouts = (s: AppState) => s.chats[bot].items.flatMap((i) => (i.kind === "activity" ? i.turn.fanouts ?? [] : []));

  it("groups the children into one fan-out of the turn that started them, also after that turn ended", () => {
    const s = run(initialState(), turn);
    const f = fanouts(s);
    expect(f).toHaveLength(1);
    expect(f[0].delegation).toBe("deleg_40dc82e8");
    expect(f[0].subs.map((x) => [x.id, x.state, x.summary, x.seconds])).toEqual([
      ["sa-0", "done", "2026-11-11", 8.8],
      ["sa-1", "done", "Darwin", 6.1],
    ]);
    // the late events open no second turn and touch no new activity row
    expect(s.chats[bot].items.filter((i) => i.kind === "activity")).toHaveLength(1);
    expect(s.chats[bot].turn).toBeNull();
  });

  it("keeps the current step while running and drops it for the result line when done", () => {
    const mid = run(initialState(), turn.slice(0, 9));
    const row = fanouts(mid)[0].subs[1];
    expect([row.state, row.tool, row.step]).toEqual(["running", "terminal", "uname -s"]);
    const end = fanouts(run(initialState(), turn))[0].subs[1];
    expect([end.step, end.tool, end.summary]).toEqual([undefined, undefined, "Darwin"]);
  });

  it("two delegate_task calls in one turn are two fan-outs; a late running event never revives a finished child", () => {
    const second = [
      sub("sb-0", 0, "Second wave A", "queued"),
      sub("sb-1", 1, "Second wave B", "queued"),
      sub("sb-0", 0, "Second wave A", "running", { delegation: "deleg_2" }),
    ];
    const s = run(initialState(), [...turn.slice(0, 9), ...second, sub("sa-1", 1, g1, "done", d), sub("sa-1", 1, g1, "running", d)]);
    const f = fanouts(s);
    expect(f.map((x) => x.subs.map((r) => r.id))).toEqual([["sa-0", "sa-1"], ["sb-0", "sb-1"]]);
    expect(f[0].subs[1].state).toBe("done");
  });

  it("a second turn's fan-out with the same subagent ids lands in that turn, by its delegation id", () => {
    const again: BridgeEvent[] = [
      { event: "turn.start", bot },
      { event: "tool.start", bot, tool_id: "t2", name: "delegate_task", detail: "2 tasks" },
      sub("sa-0", 0, g0, "queued"),
      sub("sa-1", 1, g1, "queued"),
      sub("sa-0", 0, g0, "running", { delegation: "deleg_second" }),
      sub("sa-1", 1, g1, "running", { delegation: "deleg_second" }),
      { event: "turn.end", bot, outcome: "done" },
      sub("sa-0", 0, g0, "done", { delegation: "deleg_second", summary: "again", seconds: 1 }),
    ];
    const s = run(initialState(), [...turn, ...again]);
    const turns = s.chats[bot].items.flatMap((i) => (i.kind === "activity" ? [i.turn] : []));
    expect(turns.map((t) => t.fanouts?.map((f) => [f.delegation, f.subs.map((r) => r.state).join(",")]))).toEqual([
      [["deleg_40dc82e8", "done,done"]],
      [["deleg_second", "done,running"]],
    ]);
  });

  it("a subagent event with no turn to take it (chat opened afterwards) changes nothing", () => {
    const s0 = run(initialState(), [{ event: "message", bot, id: "m0", text: "hi" }]);
    expect(run(s0, [sub("sa-9", 0, "x", "running", d)])).toBe(s0);
  });

  it("a subagent's file edit keeps its change per file; said again when it ran, it takes the final change", () => {
    const file = (lines: string[]) => ({ path: "calc.py", kind: "update" as const, lines, added: lines.filter((l) => l[0] === "+").length, removed: 0 });
    const asked = file(["@@ -6 +6,3 @@", "     return a - b", "+def mul(a, b):"]);
    const ran = file(["@@ -6 +6,5 @@", "     return a - b", "+", "+", "+def mul(a, b):", "+    return a * b"]);
    const s = run(initialState(), [
      ...turn.slice(0, 9),
      sub("sa-1", 1, g1, "running", { ...d, tool: "patch", step: "calc.py +4", diff: [asked] }),
      sub("sa-1", 1, g1, "running", { ...d, tool: "patch", step: "calc.py +4", diff: [ran] }),
    ]);
    const steps = fanouts(s)[0].subs[1].steps ?? [];
    expect(steps.map((x) => [x.text, x.diff?.[0]?.lines.length])).toEqual([
      ["uname -s", undefined],
      ["calc.py +4", 6],
    ]);
  });
});

describe("clarify keeps the words written before the question", () => {
  const bot = "default";
  const asked = (): BridgeEvent[] => [
    { event: "turn.start", bot },
    { event: "delta", bot, text: "적용 전에 이렇게 바뀝니다.\n\n1) 별칭 6개 추가" },
    { event: "tool.start", bot, tool_id: "t-ask", name: "clarify", detail: "적용할까요?" },
    { event: "clarify.request", bot, request_id: "c-1", question: "적용할까요?" },
  ];

  it("shows that commentary as its own row above the card", () => {
    const s = run(initialState(), asked());
    expect(s.chats[bot].items.map((i) => i.kind)).toEqual(["activity", "assistant", "clarify"]);
    const note = s.chats[bot].items[1];
    expect(note.kind === "assistant" && note.text).toBe("적용 전에 이렇게 바뀝니다.\n\n1) 별칭 6개 추가");
  });

  it("keeps it out of the answer once the turn resumes and ends", () => {
    const s = run(initialState(), [
      ...asked(),
      { event: "delta", bot, text: "고맙습니다." },
      { event: "message", bot, id: "m-2", text: "고맙습니다." },
      { event: "turn.end", bot, outcome: "done" },
    ]);
    const texts = s.chats[bot].items.flatMap((i) => (i.kind === "assistant" ? [i.text] : []));
    expect(texts).toEqual(["적용 전에 이렇게 바뀝니다.\n\n1) 별칭 6개 추가", "고맙습니다."]);
  });
});

describe("a reopened chat keeps the words before a question once", () => {
  it("drops the live copy when the history carries the same row, and keeps it while the history lacks it", () => {
    const note = "적용 전에 이렇게 바뀝니다.\n\n1) 별칭 6개 추가";
    let s = reduce(initialState(), { type: "chat.opened", bot: "kami", res: opened(), now: T0 - 1000 });
    s = run(s, [
      { event: "turn.start", bot: "kami" },
      { event: "delta", bot: "kami", text: note },
      { event: "tool.start", bot: "kami", tool_id: "t-ask", name: "clarify", detail: "적용할까요?" },
      { event: "clarify.request", bot: "kami", request_id: "c-1", question: "적용할까요?" },
    ]);
    const said = (x: AppState) => x.chats.kami.items.flatMap((i) => (i.kind === "assistant" ? [i.text] : []));
    expect(said(s)).toEqual([note]);
    // an older bridge: the history has no such row, the live copy stays
    const old = reduce(s, { type: "chat.opened", bot: "kami", res: opened({ running: true }), now: T0 + 5000 });
    expect(said(old)).toEqual([note]);
    // this bridge: the history carries the row, shown once
    const msgs = [...opened().messages, { id: "a1", role: "assistant" as const, text: note, ts: T0 / 1000 + 0.5 }];
    const again = reduce(s, { type: "chat.opened", bot: "kami", res: opened({ running: true, messages: msgs }), now: T0 + 5000 });
    expect(said(again)).toEqual([note]);
  });
});

describe("a turn that says when its work began (`since`, Connected's chat)", () => {
  const turnOf = (s: AppState) => selectTimeline(s, "buddy").flatMap((i) => (i.kind === "activity" ? [i.turn] : []))[0];
  const answered = (since: number | undefined) =>
    run(initialState(), [
      { event: "turn.start", bot: "buddy", ...(since === undefined ? {} : { since }) },
      { event: "message", bot: "buddy", id: "c1/m2", text: "Sales were fine." },
      { event: "turn.end", bot: "buddy", outcome: "done" },
    ]);

  it("counts from then, so an answer the API took six seconds over says so, not 0s", () => {
    const t = turnOf(answered(T0 - 6_000));
    expect(t.startedAt).toBe(T0 - 6_000);
    // the three events came half a second apart (run): the turn ended a second after it was said
    expect(t.endedAt! - t.startedAt).toBe(7_000);
  });

  it("counts from when it was said when no time is given, as every other runtime's turn does", () => {
    expect(turnOf(answered(undefined)).startedAt).toBe(T0);
  });

  it("takes no time ahead of this one, and none from long ago: a wrong clock never shows a turn of a day or one that ends before it began", () => {
    expect(turnOf(answered(T0 + 5_000)).startedAt).toBe(T0);
    expect(turnOf(answered(T0 - 11 * 60_000)).startedAt).toBe(T0);
    expect(turnOf(answered(Number.NaN)).startedAt).toBe(T0);
  });
});
