// Needs you: open asks across bots, expiry, interview answers, ⌘J order, the roster and pinned sidebar order.
import { describe, expect, it } from "vitest";
import { askFrom, askOpen, askText, asksIn, folderKey, initialState, reduce, seedRoster, selectAsks, selectSidebarBots, selectUnlisted, setChatRoute, type Action, type AppState, type ApprovalItem, type ChatItem } from "./store";
import type { Bot, BridgeEvent } from "../lib/protocol";
import { answerOf } from "../chat/cards/answers";
import { nextAsk, shortcutFor } from "../app/shortcuts";

const T0 = 1_800_000_000_000;
const bot = (name: string): Bot => ({
  name,
  display_name: name[0].toUpperCase() + name.slice(1),
  is_default: false,
  model: "m",
  provider: "p",
  description: "",
  status: "online",
  running: false,
});

function run(state: AppState, evs: BridgeEvent[], t = T0): AppState {
  let s = state;
  evs.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev, now: t + i * 1000 } as Action);
  });
  return s;
}

const approval = (b: string, id: string): BridgeEvent => ({
  event: "approval.request",
  bot: b,
  request_id: id,
  title: "Run shell command",
  command: "rm -rf build/",
  choices: ["once", "session", "deny"],
});

describe("selectAsks", () => {
  it("lists open approvals and questions across bots, oldest first, and drops answered or expired ones", () => {
    let s = run(initialState(), [
      { event: "turn.start", bot: "friren" },
      approval("friren", "a1"),
      { event: "turn.start", bot: "default" },
      { event: "clarify.request", bot: "default", request_id: "c1", question: "Which env?", choices: ["a", "b"] },
    ]);
    expect(selectAsks(s).map((a) => [a.bot, a.item.request_id])).toEqual([
      ["friren", "a1"],
      ["default", "c1"],
    ]);
    expect(selectAsks(s)).toBe(selectAsks(s)); // memoised for render
    s = reduce(s, { type: "approval.resolved", bot: "friren", request_id: "a1", choice: "deny" });
    expect(selectAsks(s).map((a) => a.item.request_id)).toEqual(["c1"]);
    s = run(s, [{ event: "prompt.expired", bot: "default", request_id: "c1", reason: "timeout" }]);
    expect(selectAsks(s)).toEqual([]);
    const c1 = s.chats.default.items.find((i) => i.kind === "clarify");
    expect(c1 && c1.kind === "clarify" && c1.expired).toBe("timeout");
  });

  it("one chat's asks: the same list while its items are unchanged, read again only for the chat that changed, in the same order", () => {
    let s = run(initialState(), [
      { event: "turn.start", bot: "friren" },
      approval("friren", "a1"),
      approval("friren", "a2"),
      { event: "turn.start", bot: "default" },
      { event: "clarify.request", bot: "default", request_id: "c1", question: "Which env?", choices: ["a", "b"] },
    ]);
    const friren = asksIn(s, "friren");
    expect(friren.map((a) => a.item.request_id)).toEqual(["a1", "a2"]);
    expect(asksIn(s, "nobody")).toEqual([]);
    // an event in another chat leaves this chat's list as it was, the very same array
    s = run(s, [{ event: "delta", bot: "default", text: "thinking" }], T0 + 20_000);
    expect(asksIn(s, "friren")).toBe(friren);
    // the whole list is the chats' lists in time order, as before
    expect(selectAsks(s).map((a) => a.item.request_id)).toEqual(["a1", "a2", "c1"]);
    s = reduce(s, { type: "approval.resolved", bot: "friren", request_id: "a1", choice: "deny" });
    expect(asksIn(s, "friren").map((a) => a.item.request_id)).toEqual(["a2"]);
  });

  it("an ask whose turn ended unanswered is no longer open; a replayed ask is not added twice", () => {
    let s = run(initialState(), [{ event: "turn.start", bot: "kami" }, approval("kami", "a1"), approval("kami", "a1")]);
    expect(s.chats.kami.items.filter((i) => i.kind === "approval")).toHaveLength(1);
    expect(selectAsks(s)).toHaveLength(1);
    s = run(s, [{ event: "turn.end", bot: "kami", outcome: "interrupted" }], T0 + 10_000);
    expect(selectAsks(s)).toEqual([]);
  });

  it("an interview keeps every question; the sidebar line says how many", () => {
    const s = run(initialState(), [
      {
        event: "clarify.request",
        bot: "friren",
        request_id: "iv",
        question: "Who is it for?",
        questions: [
          { qid: "q1", question: "Who is it for?", choices: ["Users", "Devs"] },
          { qid: "q2", question: "Sections?", choices: ["Fixes", "Thanks"], multi_select: true },
          { qid: "q3", question: "Leave out?" },
        ],
      },
    ]);
    const [a] = selectAsks(s);
    expect(a.item.kind === "clarify" && a.item.questions?.map((q) => q.qid)).toEqual(["q1", "q2", "q3"]);
    expect(askText(a.item)).toBe("3 questions: Who is it for?");
    expect(askText(run(initialState(), [approval("kami", "x")]).chats.kami.items[0] as never)).toBe("Allow `rm -rf build/`?");
    // a character that does not show, or that reorders what does, is a visible mark in the one line too (item 121)
    expect(askText({ kind: "approval", id: "h", request_id: "h", title: "", command: "rm -rf build\u202e/", choices: [] } as never)).toBe("Allow `rm -rf build⟨U+202E⟩/`?");
    expect(askText({ kind: "clarify", id: "c", request_id: "c", question: "Ship \u2066it\u2069?" } as never)).toBe("Ship ⟨U+2066⟩it⟨U+2069⟩?");
  });

  it("an interview answered in one go keeps the per-question answers", () => {
    let s = run(initialState(), [{ event: "clarify.request", bot: "kami", request_id: "iv", question: "q", questions: [{ qid: "a", question: "A" }, { qid: "b", question: "B" }] }]);
    s = reduce(s, { type: "clarify.resolved", bot: "kami", request_id: "iv", answer: "1 of 2", answers: { a: "x", b: null } });
    const it = s.chats.kami.items[0];
    expect(it.kind === "clarify" && [it.answer, it.answers]).toEqual(["1 of 2", { a: "x", b: null }]);
  });

  it("a question that comes again in other words is read so by its open card, never by one answered or over, nor an interview", () => {
    const again = (id: string, question: string): BridgeEvent => ({ event: "clarify.request", bot: "buddy", request_id: id, question });
    let s = run(initialState(), [
      again("a", "When are you open?"),
      again("b", "What do you sell?"),
      again("c", "Do you ship?"),
      { event: "clarify.request", bot: "buddy", request_id: "iv", question: "Who?", questions: [{ qid: "q1", question: "Who?" }, { qid: "q2", question: "When?" }] },
    ]);
    s = reduce(s, { type: "clarify.resolved", bot: "buddy", request_id: "b", answer: "Candles." });
    s = run(s, [{ event: "prompt.expired", bot: "buddy", request_id: "c", reason: "timeout" }], T0 + 10_000);
    s = run(s, [again("a", "For Northlight Studio: When are you open?"), again("b", "For Northlight Studio: What do you sell?"), again("c", "For Northlight Studio: Do you ship?"), again("iv", "For Northlight Studio: Who?")], T0 + 20_000);
    const words = (id: string) => {
      const item = s.chats.buddy.items.find((i) => i.kind === "clarify" && i.request_id === id);
      return item?.kind === "clarify" ? item.question : null;
    };
    expect(["a", "b", "c", "iv"].map(words)).toEqual(["For Northlight Studio: When are you open?", "What do you sell?", "Do you ship?", "Who?"]);
    expect(s.chats.buddy.items.filter((i) => i.kind === "clarify")).toHaveLength(4);
    // the same words again, and words with nothing in them, change nothing
    s = run(s, [again("a", "For Northlight Studio: When are you open?"), again("a", "   ")], T0 + 30_000);
    expect(words("a")).toBe("For Northlight Studio: When are you open?");
  });
});

describe("SESSIONS chats in the one ask model", () => {
  it("a session chat's ask (agent or Hermes folder chat) is listed with the bots', named by its route, and leaves with the chat", () => {
    const fold = folderKey("kami", "f1");
    let s = run(initialState(), [
      { event: "turn.start", bot: "friren" },
      approval("friren", "a1"),
      { event: "turn.start", bot: "agent:s1" },
      approval("agent:s1", "req-1"),
      // a folder chat's events arrive tagged with `session` and land under the folder key
      { event: "turn.start", bot: "kami", session: "f1" },
      { event: "clarify.request", bot: "kami", session: "f1", request_id: "iv", question: "Who?", questions: [{ qid: "q1", question: "Who?" }, { qid: "q2", question: "When?" }], timeout_s: 60 },
    ]);
    expect(selectAsks(s).map((a) => [a.bot, a.item.request_id])).toEqual([
      ["friren", "a1"],
      ["agent:s1", "req-1"],
      [fold, "iv"],
    ]);
    expect(s.chats.kami?.items ?? []).toEqual([]); // the bot's own chat never gets a folder chat's ask
    setChatRoute("agent:s1", {
      label: "web-app · Claude Code",
      open: () => undefined,
      send: async () => undefined,
      interrupt: async () => undefined,
      approve: async () => undefined,
      clarify: async () => undefined,
    });
    expect(askFrom(s, "agent:s1")).toBe("web-app · Claude Code");
    expect(askFrom(s, "agent:gone")).toBe("agent:gone");
    // Manut's id is an identifier, so where the team list does not hold the lead the ask is from Manut, not from `buddy` (item 320)
    expect(askFrom({ ...s, bots: [] }, "buddy")).toBe("Manut");
    expect(askFrom({ ...s, bots: [{ ...bot("buddy"), display_name: "Manut" }, bot("kit")] }, "buddy")).toBe("Manut");
    expect(askFrom({ ...s, bots: [{ ...bot("buddy"), display_name: "Manut" }, bot("kit")] }, "kit")).toBe("Kit");
    expect(askFrom({ ...s, bots: [] }, "kit")).toBe("kit");
    setChatRoute("agent:s1", null);
    // expiry of a folder chat's ask (prompt.expired tagged with `session`) closes it like a bot's
    s = run(s, [{ event: "prompt.expired", bot: "kami", session: "f1", request_id: "iv", reason: "timeout" }]);
    expect(selectAsks(s).map((a) => a.bot)).toEqual(["friren", "agent:s1"]);
    // a closed session takes its open asks with it
    s = reduce(s, { type: "chat.forget", bot: "agent:s1" });
    expect(selectAsks(s).map((a) => a.bot)).toEqual(["friren"]);
    expect(s.chats["agent:s1"]).toBeUndefined();
  });

  // Claude Code 2.1.322 runs a subagent in the background: the turn ends (`result`), then the subagent asks
  // (claude-13-late-ask.jsonl), or asks during the turn and the turn ends with the ask open (…-inside.jsonl). Claude
  // Code waits for both answers; the subagent's row is still running.
  const sub = (state: string, extra: Record<string, unknown> = {}): BridgeEvent =>
    ({ event: "subagent", bot: "agent:s1", id: "toolu_1", agent: "claude", name: "general-purpose", goal: "Write gamma to c.txt", delegation: "claude-msg_1", index: 0, count: 1, state, ...extra }) as BridgeEvent;
  const subAsk = (id: string): BridgeEvent => ({ ...approval("agent:s1", id), subagent: { id: "toolu_1", name: "Write gamma to c.txt" } }) as BridgeEvent;
  const started = (): AppState =>
    run(initialState(), [
      { event: "turn.start", bot: "agent:s1" },
      { event: "tool.start", bot: "agent:s1", tool_id: "toolu_1", name: "delegate_task", detail: "Write gamma to c.txt" },
      sub("running"),
      { event: "tool.end", bot: "agent:s1", tool_id: "toolu_1", name: "", ok: true, ms: 0 },
    ]);
  const open = (s: AppState) => selectAsks(s).filter((a) => a.bot === "agent:s1").map((a) => a.item.request_id);

  it("a background subagent's ask that comes after its turn ended is open, in Needs you, until answered", () => {
    let s = run(started(), [{ event: "turn.end", bot: "agent:s1", outcome: "done" }, subAsk("late")], T0 + 10_000);
    expect(s.chats["agent:s1"].turn).toBeNull();
    expect(open(s)).toEqual(["late"]);
    const it = s.chats["agent:s1"].items.find((i) => i.kind === "approval")!;
    expect(askOpen(s.chats["agent:s1"].items, it as never)).toBe(true);
    s = reduce(s, { type: "approval.resolved", bot: "agent:s1", request_id: "late", choice: "once" });
    expect(open(s)).toEqual([]);
  });

  it("a background subagent's ask left open at its turn's end stays open while the subagent runs", () => {
    const s = run(started(), [subAsk("in"), { event: "turn.end", bot: "agent:s1", outcome: "done" }], T0 + 10_000);
    expect(open(s)).toEqual(["in"]);
    // the subagent ended (its notification): what it asked is no longer waited for
    expect(open(run(s, [sub("done", { summary: "WROTE" })], T0 + 20_000))).toEqual([]);
  });

  it("an ask with no subagent still closes with its turn; a late one closes when the agent withdraws it", () => {
    expect(open(run(initialState(), [{ event: "turn.start", bot: "agent:s1" }, approval("agent:s1", "a"), { event: "turn.end", bot: "agent:s1", outcome: "done" }]))).toEqual([]);
    let s = run(started(), [{ event: "turn.end", bot: "agent:s1", outcome: "done" }, approval("agent:s1", "b")], T0 + 10_000);
    expect(open(s)).toEqual(["b"]);
    s = run(s, [{ event: "prompt.expired", bot: "agent:s1", request_id: "b", reason: "cancelled" }], T0 + 20_000);
    expect(open(s)).toEqual([]);
  });

  it("the bot chat keeps its rule: an ask inside a turn closes with it, also after another turn", () => {
    const s = run(initialState(), [{ event: "turn.start", bot: "kami" }, approval("kami", "k1"), { event: "turn.end", bot: "kami", outcome: "done" }, { event: "turn.start", bot: "kami" }]);
    expect(selectAsks(s)).toEqual([]);
  });

  it("⌘J walks bot and session asks in one age order", () => {
    const s = run(initialState(), [approval("friren", "a1"), approval("agent:s1", "req-1")]);
    const asks = selectAsks(s);
    expect(nextAsk(asks, { bot: "friren", id: "approval-a1", seq: 1 })).toMatchObject({ bot: "agent:s1" });
    expect(nextAsk(asks, { bot: "agent:s1", id: "approval-req-1", seq: 2 })).toMatchObject({ bot: "friren" });
  });
});

describe("answerOf", () => {
  it("single choice, Other text, multi-select as a JSON array, and skipped", () => {
    expect(answerOf({ chosen: ["Users"], other: "" }, false)).toBe("Users");
    expect(answerOf({ chosen: [], other: "  the beta " }, false)).toBe("the beta");
    expect(answerOf({ chosen: ["Fixes", "Thanks"], other: "Docs" }, true)).toBe('["Fixes","Thanks","Docs"]');
    expect(answerOf({ chosen: [], other: " " }, true)).toBeNull();
    expect(answerOf({ chosen: [], other: "" }, false)).toBeNull();
  });
});

describe("⌘J", () => {
  it("is a shortcut, and walks the open asks oldest first, wrapping", () => {
    expect(shortcutFor({ key: "j", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toEqual({ kind: "next-ask" });
    expect(shortcutFor({ key: "1", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBeNull();
    const s = run(initialState(), [approval("friren", "a1"), approval("default", "a2")]);
    const asks = selectAsks(s);
    expect(nextAsk([], null)).toBeNull();
    expect(nextAsk(asks, null)?.item.request_id).toBe("a1");
    expect(nextAsk(asks, { bot: "friren", id: "approval-a1", seq: 1 })?.item.request_id).toBe("a2");
    expect(nextAsk(asks, { bot: "default", id: "approval-a2", seq: 2 })?.item.request_id).toBe("a1");
  });
});

describe("sidebar order", () => {
  it("lists only roster bots Hermes still reports, pinned first in pin order, then in the order they joined", () => {
    let s = reduce(initialState(), { type: "bots", bots: ["kami", "friren", "default", "omh-tui"].map(bot) });
    // no roster yet: nothing listed, everything offered under +
    expect(selectSidebarBots(s)).toEqual([]);
    expect(selectUnlisted(s).map((b) => b.name)).toEqual(["kami", "friren", "default", "omh-tui"]);
    s = reduce(s, { type: "ui.roster", roster: ["default", "kami", "gone"] });
    expect(selectSidebarBots(s).map((b) => b.name)).toEqual(["default", "kami"]);
    expect(selectUnlisted(s).map((b) => b.name)).toEqual(["friren", "omh-tui"]);
    s = reduce(s, { type: "ui.roster", roster: ["default", "kami", "gone", "friren"] });
    s = reduce(s, { type: "ui.pin", bot: "friren", on: true });
    s = reduce(s, { type: "ui.pin", bot: "omh-tui", on: true }); // pinned but not listed: not shown
    expect(selectSidebarBots(s).map((b) => b.name)).toEqual(["friren", "default", "kami"]);
    s = reduce(s, { type: "ui.roster", roster: ["default", "kami"] });
    expect(selectSidebarBots(s).map((b) => b.name)).toEqual(["default", "kami"]);
  });
});

describe("the first roster", () => {
  const bots = ["kami", "friren", "default", "omh-tui"].map(bot).map((b) => (b.name === "default" ? { ...b, is_default: true } : b));
  it("fresh install: the default profile alone (else the first bot)", () => {
    expect(seedRoster(bots, null, [], [])).toEqual(["default"]);
    expect(seedRoster(bots.filter((b) => b.name !== "default"), null, [], [])).toEqual(["kami"]);
    expect(seedRoster([], null, [], [])).toEqual([]);
  });
  it("a person who used manut: the bot saved for resume, then pinned bots that still exist; hidden ones never", () => {
    expect(seedRoster(bots, "kami", [], [])).toEqual(["kami"]);
    expect(seedRoster(bots, "kami", ["friren", "gone", "kami"], [])).toEqual(["kami", "friren"]);
    expect(seedRoster(bots, "gone", ["omh-tui"], [])).toEqual(["omh-tui"]);
    expect(seedRoster(bots, "kami", ["friren"], ["kami"])).toEqual(["friren"]);
    // everything saved is hidden or gone: one bot, the default, as on a fresh install
    expect(seedRoster(bots, "gone", [], [])).toEqual(["default"]);
    expect(seedRoster(bots, "kami", [], ["kami", "default"])).toEqual(["friren"]);
  });
  it("with `all` (what the app asks for): a fresh install lists every bot, the default first; saved choices still win", () => {
    expect(seedRoster(bots, null, [], [], true)).toEqual(["default", "kami", "friren", "omh-tui"]);
    expect(seedRoster(bots, null, [], ["friren"], true)).toEqual(["default", "kami", "omh-tui"]);
    expect(seedRoster(bots, "kami", ["friren"], [], true)).toEqual(["kami", "friren"]);
    expect(seedRoster([], null, [], [], true)).toEqual([]);
  });
});

describe("indexed askOpen and sidebar selectors", () => {
  it("handles non-monotonic and NaN activity timestamps identically to reverse scan", () => {
    const askAt = (id: string, tsSec: number): ApprovalItem => ({
      kind: "approval",
      id,
      request_id: id,
      ts: tsSec,
      title: "Run",
      command: "echo ok",
      choices: ["once", "deny"],
    });
    const act = (id: string, startedAt: number, endedAt?: number): ChatItem =>
      ({
        kind: "activity",
        id,
        ts: Number.isFinite(startedAt) ? startedAt / 1000 : 0,
        turn: { id, startedAt, endedAt, steps: [], streaming: "" },
      }) as unknown as ChatItem;

    // Out-of-order startedAt: the last activity with startedAt <= ask.ts * 1000 + 1 is the open turn at 5000.
    const outOfOrder: ChatItem[] = [act("a1", 10_000, 12_000), act("a2", 5_000, undefined), act("a3", Number.NaN, 9_000)];
    expect(askOpen(outOfOrder, askAt("r1", 11))).toBe(true);
    // When the later matching turn ended, the ask is closed even if an earlier turn had a larger timestamp.
    const endedLater: ChatItem[] = [act("a1", 10_000, undefined), act("a2", 5_000, 6_000)];
    expect(askOpen(endedLater, askAt("r2", 11))).toBe(false);
    // An ask before every turn stays open.
    expect(askOpen(endedLater, askAt("r3", 4))).toBe(true);
  });

  it("matches first subagent within a fanout and last fanout across activities", () => {
    const subAsk = (subId: string): ApprovalItem => ({
      kind: "approval",
      id: `app-${subId}`,
      request_id: `req-${subId}`,
      ts: 100,
      title: "Sub",
      command: "echo sub",
      choices: ["once", "deny"],
      subagent: { id: subId, name: subId },
    });
    const items: ChatItem[] = [
      {
        kind: "activity",
        id: "act-1",
        ts: 10,
        turn: {
          id: "t1",
          startedAt: 10_000,
          endedAt: 12_000,
          steps: [],
          streaming: "",
          fanouts: [
            {
              id: "f1",
              subs: [
                // Duplicate id in the same fanout: the first entry ("running") must win, matching Array.find.
                { id: "same-fanout", index: 0, goal: "a", state: "running", startedAt: 10_000 },
                { id: "same-fanout", index: 1, goal: "b", state: "done", startedAt: 10_000, endedAt: 11_000 },
                { id: "cross-fanout", index: 2, goal: "c", state: "running", startedAt: 10_000 },
              ],
            },
            {
              id: "f2",
              subs: [
                // Later fanout with the same id overrides earlier fanout.
                { id: "cross-fanout", index: 0, goal: "c", state: "done", startedAt: 10_500, endedAt: 11_500 },
              ],
            },
          ],
        },
      } as unknown as ChatItem,
    ];
    expect(askOpen(items, subAsk("same-fanout"))).toBe(true);
    expect(askOpen(items, subAsk("cross-fanout"))).toBe(false);
  });

  it("preserves first-seen duplicate bot entries and pin order on large rosters", () => {
    const firstKami = { ...bot("kami"), description: "first" };
    const dupKami = { ...bot("kami"), description: "second" };
    const many = Array.from({ length: 80 }, (_, i) => bot(`bot-${i}`));
    const roster = ["kami", ...many.slice(0, 60).map((b) => b.name)];
    const s = reduce(
      reduce(
        reduce(initialState(), { type: "bots", bots: [firstKami, dupKami, ...many] }),
        { type: "ui.roster", roster },
      ),
      { type: "ui.pin", bot: "bot-59", on: true },
    );
    const listed = selectSidebarBots(s);
    expect(listed).toHaveLength(61);
    expect(listed[0]!.name).toBe("bot-59");
    expect(listed[1]).toBe(firstKami);
    expect(selectUnlisted(s).map((b) => b.name)).toEqual(many.slice(60).map((b) => b.name));
  });
});
