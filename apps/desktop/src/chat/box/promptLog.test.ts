// One prompt history across chats (item 248, chat/box/promptLog.ts): what is kept (words only, masked, capped), what it
// learns from (a message once it is sent, never one still held, never a replay), what the walk is made of, that it lasts
// a restart, and that it stays on this computer.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initialState, reduce, type Action, type AppState } from "../../state/store";
import { promptsOf } from "../parts/promptHistory";
import { HISTORY_KEY, HISTORY_MAX, PROMPT_MAX, keepable, learnPrompt, parsePromptLog, promptLog, recordPrompt, reloadPromptLog, walkable } from "./promptLog";

// a made-up token in the shape the app's masker takes for a GitHub one (`ghp_` and 36 letters and digits); never a real one
const FAKE = `ghp_${"aB3".repeat(12)}`;

function withStorage(): Map<string, string> {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  reloadPromptLog();
  return m;
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  reloadPromptLog();
});

const texts = () => promptLog().map((l) => l.text);

describe("what is kept", () => {
  it("keeps the words sent, oldest first, and a prompt sent twice in a row once", () => {
    withStorage();
    expect(recordPrompt("first", 1)).toEqual({ text: "first", at: 1 });
    expect(recordPrompt("second", 2)).toEqual({ text: "second", at: 2 });
    expect(recordPrompt("second", 3)).toBeNull();
    expect(recordPrompt("first", 4)).toEqual({ text: "first", at: 4 });
    expect(promptLog()).toEqual([
      { text: "first", at: 1 },
      { text: "second", at: 2 },
      { text: "first", at: 4 },
    ]);
  });

  it("keeps nothing for empty words, a prompt too long to recall whole, or a hidden secret on its own", () => {
    withStorage();
    expect(recordPrompt("   \n")).toBeNull();
    expect(recordPrompt("x".repeat(PROMPT_MAX + 1))).toBeNull();
    expect(recordPrompt(FAKE)).toBeNull();
    expect(promptLog()).toEqual([]);
    // the limit itself is inside it
    expect(recordPrompt("x".repeat(PROMPT_MAX))).not.toBeNull();
  });

  it("never passes the cap: the oldest prompts go first, in memory and in what is saved", () => {
    const store = withStorage();
    for (let n = 0; n < HISTORY_MAX + 5; n++) recordPrompt(`prompt ${n}`, n);
    expect(promptLog()).toHaveLength(HISTORY_MAX);
    expect(promptLog()[0].text).toBe("prompt 5");
    expect(promptLog().at(-1)?.text).toBe(`prompt ${HISTORY_MAX + 4}`);
    expect(JSON.parse(store.get(HISTORY_KEY) ?? "[]")).toHaveLength(HISTORY_MAX);
  });

  it("holds a secret masked, in memory and in what is saved", () => {
    const store = withStorage();
    expect(recordPrompt(`deploy with token ${FAKE} to staging`)).not.toBeNull();
    const [kept] = texts();
    expect(kept).toContain("deploy with token");
    expect(kept).toContain("to staging");
    expect(kept).not.toContain(FAKE);
    expect(store.get(HISTORY_KEY)).not.toContain(FAKE);
  });
});

describe("a restart", () => {
  it("brings the saved prompts back, in order", () => {
    withStorage();
    recordPrompt("one", 1);
    recordPrompt("two", 2);
    reloadPromptLog();
    expect(promptLog()).toEqual([
      { text: "one", at: 1 },
      { text: "two", at: 2 },
    ]);
  });

  it("masks again what it reads, so a list written raw by another version or by hand holds no secret", () => {
    const store = withStorage();
    store.set(HISTORY_KEY, JSON.stringify([{ text: `use ${FAKE} please`, at: 1 }]));
    reloadPromptLog();
    expect(texts()[0]).not.toContain(FAKE);
    expect(texts()[0]).toContain("please");
  });

  it("cuts a saved list longer than the cap, and leaves out what cannot be read", () => {
    const rows = Array.from({ length: HISTORY_MAX + 3 }, (_, n) => ({ text: `old ${n}`, at: n }));
    const list = parsePromptLog(JSON.stringify([...rows, null, { text: 5, at: 1 }, { text: "no time" }, { text: "x", at: "late" }, { text: "  ", at: 9 }]));
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list[0].text).toBe("old 3");
    expect(parsePromptLog("{not json")).toEqual([]);
    expect(parsePromptLog('{"text":"an object, not a list","at":1}')).toEqual([]);
    expect(parsePromptLog(null)).toEqual([]);
  });

  it("works with no storage at all, for this run", () => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
    reloadPromptLog();
    expect(recordPrompt("still here", 1)).not.toBeNull();
    expect(texts()).toEqual(["still here"]);
  });

  it("works when storage refuses to write (full, or blocked)", () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => undefined,
    };
    reloadPromptLog();
    expect(recordPrompt("kept in memory", 1)).not.toBeNull();
    expect(texts()).toEqual(["kept in memory"]);
  });
});

describe("what the box walks", () => {
  const logged = (...t: string[]) => t.map((text, n) => ({ text, at: n }));

  it("is the log, oldest first, so the newest prompt of any chat is the first ArrowUp", () => {
    expect(walkable([], logged("a", "b", "c"))).toEqual(["a", "b", "c"]);
  });

  it("puts this chat's own prompts the log does not hold before it, and does not repeat the ones it holds", () => {
    expect(walkable(["old of this chat", "b"], logged("a", "b", "c"))).toEqual(["old of this chat", "a", "b", "c"]);
  });

  it("masks this chat's own prompts as the log's are: a secret typed there is never walked raw", () => {
    const walked = walkable([`token ${FAKE} here`], []);
    expect(walked).toHaveLength(1);
    expect(walked[0]).not.toContain(FAKE);
    expect(walked[0]).toContain("here");
  });

  it("keeps a long prompt of this chat recallable in it, which the log does not keep", () => {
    const long = "w".repeat(PROMPT_MAX + 50);
    expect(walkable([long], [])).toEqual([long]);
  });

  it("is one entry for a prompt twice in a row, and never longer than the cap", () => {
    expect(walkable(["a", "a"], logged("a", "a", "b"))).toEqual(["a", "b"]);
    const many = Array.from({ length: HISTORY_MAX + 20 }, (_, n) => `own ${n}`);
    const walked = walkable(many, logged("newest"));
    expect(walked).toHaveLength(HISTORY_MAX);
    expect(walked.at(-1)).toBe("newest");
  });

  it("is empty with nothing sent anywhere", () => {
    expect(walkable(undefined, [])).toEqual([]);
  });
});

describe("what it learns from the store", () => {
  const sent = (s: AppState, bot: string, id: string, text: string, over: Partial<Extract<Action, { type: "local.user" }>> = {}) => {
    const a: Action = { type: "local.user", bot, id, text, now: 1_000, ...over };
    const next = reduce(s, a);
    learnPrompt(a, next, s, 5_000);
    return next;
  };
  const act = (s: AppState, a: Action) => {
    const next = reduce(s, a);
    learnPrompt(a, next, s, 6_000);
    return next;
  };

  it("keeps a message at the moment it is sent, whichever chat it is in", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "how were sales today?");
    s = sent(s, "fon", "local-2", "and the week?");
    expect(promptLog()).toEqual([
      { text: "how were sales today?", at: 5_000 },
      { text: "and the week?", at: 5_000 },
    ]);
  });

  it("keeps a message held while an answer runs only once it goes out", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "then email it", { held: true });
    expect(texts()).toEqual(["start the report"]);
    s = act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 3_000 });
    expect(texts()).toEqual(["start the report", "then email it"]);
    // a second look at the same row never keeps it twice, even after another prompt came between
    s = sent(s, "fon", "local-3", "other chat");
    act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 3_500 });
    expect(texts()).toEqual(["start the report", "then email it", "other chat"]);
  });

  it("keeps a held message the person deletes never, and one typed to steer into the running turn at once", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "never mind this", { held: true });
    s = act(s, { type: "queue.drop", bot: "kami", id: "local-2" });
    expect(texts()).toEqual(["start the report"]);
    // typed to steer: it joins the running turn, so it is history at once
    sent(s, "kami", "local-3", "also add Fridays", { held: true, steer: true });
    expect(texts()).toEqual(["start the report", "also add Fridays"]);
  });

  // CodeRabbit on #1180, its third round (item 377): words a deliberate sign-out kept from going leave the history, as they left the chat.
  it("takes back a message a sign-out stopped on its way out, as it never went", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "my private words", { held: true });
    s = act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 3_000 });
    expect(texts()).toEqual(["start the report", "my private words"]);
    act(s, { type: "queue.unsent", bot: "kami", id: "local-2" });
    expect(texts()).toEqual(["start the report"]);
  });

  it("takes back the steers and the messages on their way out a sign-out took, and keeps words a message that went stands for", () => {
    withStorage();
    let s = initialState();
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "fon" }, now: 1_500 });
    s = sent(s, "kami", "local-1", "start the report");
    // typed to steer into fon's running turn: the same words as kami's message, which went, so both stand for one entry
    s = sent(s, "fon", "local-2", "start the report", { held: true, steer: true });
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    // a message on its way out, not handed over yet, and a steer whose answer never came: both history, as their chat shows them
    s = sent(s, "kami", "local-3", "my notes", { held: true });
    s = act(s, { type: "queue.take", bot: "kami", id: "local-3", now: 3_000, leaving: true });
    s = sent(s, "kami", "local-4", "maybe taken", { held: true, steer: true });
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-4", ok: false, unknown: true, now: 3_500 });
    expect(texts()).toEqual(["start the report", "my notes", "maybe taken"]);
    s = act(s, { type: "drafts.cleared" });
    expect(s.chats.fon.items.filter((i) => i.kind === "user")).toEqual([]);
    expect(texts()).toEqual(["start the report"]);
    // and kami's message that went still stands for its words: a sign-out after it keeps them
    act(s, { type: "drafts.cleared" });
    expect(texts()).toEqual(["start the report"]);
  });

  it("keeps the words of a message its chat stopped showing when it was read again, when a sign-out comes after", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    // the chat read again: the runtime's history stands in for the rows this run put down
    const reread: AppState = { ...s, chats: { ...s.chats, kami: { ...s.chats.kami, items: [] } } };
    act(reread, { type: "drafts.cleared" });
    expect(texts()).toEqual(["start the report"]);
  });

  it("takes a steer back out when the agent refuses it, and keeps it again once it goes out", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "steer me", { held: true, steer: true });
    expect(texts()).toEqual(["start the report", "steer me"]);
    // refused, it waits among the held ones, and its own chat stops walking it: so does the log
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
    // sent after the turn, it is history again, as the newest
    s = sent(s, "fon", "local-3", "in between");
    act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 4_000 });
    expect(texts()).toEqual(["start the report", "in between", "steer me"]);
  });

  it("takes back every steer a refusal sends back to waiting, not only the one refused: the ones queued behind it stop steering on their own", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "first steer", { held: true, steer: true });
    s = sent(s, "kami", "local-3", "second steer", { held: true, steer: true });
    expect(texts()).toEqual(["start the report", "first steer", "second steer"]);
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
    // each goes out in its turn, and is history again then
    s = act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 4_000 });
    s = act(s, { type: "queue.take", bot: "kami", id: "local-3", now: 5_000 });
    expect(texts()).toEqual(["start the report", "first steer", "second steer"]);
  });

  it("takes the steers behind one whose answer never came back out too, though that one stays, as its own chat's history keeps it", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "maybe taken", { held: true, steer: true });
    s = sent(s, "kami", "local-3", "behind it", { held: true, steer: true });
    act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, unknown: true, now: 3_000 });
    expect(texts()).toEqual(["start the report", "maybe taken"]);
  });

  it("takes a steer whose answer never came out again when the person sends it again, and keeps it once it goes out", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "maybe taken", { held: true, steer: true });
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, unknown: true, now: 3_000 });
    expect(texts()).toEqual(["start the report", "maybe taken"]);
    // Send on it: it goes out next as a normal message, so it waits among the held ones until it does
    s = act(s, { type: "queue.resend", bot: "kami", id: "local-2" });
    expect(texts()).toEqual(["start the report"]);
    act(s, { type: "queue.take", bot: "kami", id: "local-2", now: 4_000 });
    expect(texts()).toEqual(["start the report", "maybe taken"]);
  });

  it("leaves alone a sent row the chat no longer lists (it was read again) when a refusal reconciles the others", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = sent(s, "kami", "local-2", "an older message");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-3", "steer me", { held: true, steer: true });
    // the chat is read again and its rows come back under other ids: local-2 is no longer in the list, and it was sent
    const kami = s.chats.kami;
    s = { ...s, chats: { ...s.chats, kami: { ...kami, items: kami.items.filter((i) => !(i.kind === "user" && i.id === "local-2")) } } };
    act(s, { type: "queue.steered", bot: "kami", id: "local-3", ok: false, now: 3_000 });
    expect(texts()).toEqual(["start the report", "an older message"]);
  });

  it("takes a steer out when the person deletes it before the agent answered", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "steer me", { held: true, steer: true });
    expect(texts()).toEqual(["start the report", "steer me"]);
    act(s, { type: "queue.drop", bot: "kami", id: "local-2" });
    expect(texts()).toEqual(["start the report"]);
  });

  it("keeps words another chat sent the same while a refused steer of the first chat stood for them: the log holds them once", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "add Fridays", { held: true, steer: true });
    // the same words go in another chat: one entry, not two, and now two rows stand for it
    s = sent(s, "fon", "local-3", "add Fridays");
    expect(texts()).toEqual(["start the report", "add Fridays"]);
    // the first chat's steer is refused: the other chat really sent those words
    act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, now: 3_000 });
    expect(texts()).toEqual(["start the report", "add Fridays"]);
  });

  it("takes shared words back out only when every steer that stood for them is refused", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "fon", "local-2", "and the week?");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "fon" }, now: 2_100 });
    s = sent(s, "kami", "local-3", "add Fridays", { held: true, steer: true });
    s = sent(s, "fon", "local-4", "add Fridays", { held: true, steer: true });
    expect(texts()).toEqual(["start the report", "and the week?", "add Fridays"]);
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-3", ok: false, now: 3_000 });
    expect(texts()).toEqual(["start the report", "and the week?", "add Fridays"]);
    act(s, { type: "queue.steered", bot: "fon", id: "local-4", ok: false, now: 3_100 });
    expect(texts()).toEqual(["start the report", "and the week?"]);
  });

  it("never takes back an entry from an earlier run when a repeat of it is refused: that entry is nobody's of this run", () => {
    const store = withStorage();
    store.set(HISTORY_KEY, JSON.stringify([{ text: "add Fridays", at: 1 }]));
    reloadPromptLog();
    expect(texts()).toEqual(["add Fridays"]);
    let s = initialState();
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-1", "add Fridays", { held: true, steer: true });
    expect(texts()).toEqual(["add Fridays"]);
    act(s, { type: "queue.steered", bot: "kami", id: "local-1", ok: false, now: 3_000 });
    expect(texts()).toEqual(["add Fridays"]);
  });

  it("keeps a held message the running turn took by a steer, and not one it refused", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "refused steer", { held: true });
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, now: 3_000 });
    // refused, it waits like any held row: not history
    expect(texts()).toEqual(["start the report"]);
    s = sent(s, "kami", "local-3", "taken steer", { held: true });
    s = act(s, { type: "queue.steered", bot: "kami", id: "local-3", ok: true, now: 3_100 });
    expect(texts()).toEqual(["start the report", "taken steer"]);
  });

  it("keeps a steer whose answer never came, as its own chat's history does", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami" }, now: 2_000 });
    s = sent(s, "kami", "local-2", "maybe taken", { held: true });
    act(s, { type: "queue.steered", bot: "kami", id: "local-2", ok: false, unknown: true, now: 3_000 });
    expect(texts()).toEqual(["start the report", "maybe taken"]);
  });

  it("takes a message back out when Stop throws it away unread: a coding agent's queue lets the row go, and only then does its chat say it was dropped", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "agent:s1", "local-s1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "agent:s1" }, now: 2_000 });
    s = sent(s, "agent:s1", "local-s2", "then email it", { held: true });
    s = sent(s, "agent:s1", "local-s3", "and print it", { held: true });
    s = act(s, { type: "event", ev: { event: "message.queued", bot: "agent:s1", id: "local-s2" }, now: 2_100 });
    s = act(s, { type: "event", ev: { event: "message.queued", bot: "agent:s1", id: "local-s3" }, now: 2_100 });
    expect(texts()).toEqual(["start the report"]);
    // Stop: each row leaves the queue first (it reads as sent for an instant), then the chat says it never reached the agent
    s = act(s, { type: "queue.take", bot: "agent:s1", id: "local-s2", now: 3_000 });
    s = act(s, { type: "event", ev: { event: "message.dropped", bot: "agent:s1", id: "local-s2" }, now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
    s = act(s, { type: "queue.take", bot: "agent:s1", id: "local-s3", now: 3_000 });
    s = act(s, { type: "event", ev: { event: "message.dropped", bot: "agent:s1", id: "local-s3" }, now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
    // a message sent after Stop is history as any other
    sent(s, "agent:s1", "local-s4", "start again");
    expect(texts()).toEqual(["start the report", "start again"]);
  });

  it("takes a dropped message out in a folder chat too, which the bridge's events name by its session", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "fold:kami:s9", "local-1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "kami", session: "s9" }, now: 2_000 });
    s = sent(s, "fold:kami:s9", "local-2", "then email it", { held: true });
    s = act(s, { type: "queue.take", bot: "fold:kami:s9", id: "local-2", now: 3_000 });
    expect(texts()).toEqual(["start the report", "then email it"]);
    s = act(s, { type: "event", ev: { event: "message.dropped", bot: "kami", session: "s9", id: "local-2" }, now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
  });

  it("leaves the history as it is for a queued or taken event, and for a dropped one of a row it never held", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "agent:s1", "local-s1", "start the report");
    s = act(s, { type: "event", ev: { event: "message.queued", bot: "agent:s1", id: "local-s1" }, now: 2_000 });
    s = act(s, { type: "event", ev: { event: "message.taken", bot: "agent:s1", id: "local-s1" }, now: 2_100 });
    s = act(s, { type: "event", ev: { event: "message.dropped", bot: "agent:s1", id: "not-a-row" }, now: 2_200 });
    expect(texts()).toEqual(["start the report"]);
  });

  it("does not keep a message a restored chat shows again, nor a files-only send", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-f12", "an older message with a picture", { replay: true });
    s = sent(s, "kami", "local-1", "   ", { files: [] });
    expect(texts()).toEqual([]);
    sent(s, "kami", "local-2", "a real one");
    expect(texts()).toEqual(["a real one"]);
  });

  it("never keeps the words a card posted: another chat's content, or an agent's message sent on, whether the chat took them at once or held them", () => {
    withStorage();
    let s = initialState();
    s = sent(s, "kami", "local-1", "what the other chat said: the whole of it", { posted: true });
    expect(texts()).toEqual([]);
    s = sent(s, "agent:s1", "local-s1", "start the report");
    s = act(s, { type: "event", ev: { event: "turn.start", bot: "agent:s1" }, now: 2_000 });
    // sent on to a chat that is busy: held, and let go when its turn ends
    s = sent(s, "agent:s1", "local-s2", "Buddy's note to this chat", { held: true, posted: true });
    s = act(s, { type: "queue.take", bot: "agent:s1", id: "local-s2", now: 3_000 });
    expect(texts()).toEqual(["start the report"]);
    // taken by a steer, or let go again: the row still holds the card's words
    s = sent(s, "agent:s1", "local-s3", "a second note", { held: true, posted: true });
    s = act(s, { type: "queue.steered", bot: "agent:s1", id: "local-s3", ok: true, now: 3_100 });
    expect(texts()).toEqual(["start the report"]);
    // the person's own typing after them is kept as always
    sent(s, "kami", "local-2", "and what I typed");
    expect(texts()).toEqual(["start the report", "and what I typed"]);
  });

  it("keeps the posted row in its own chat: it is drawn as any other, and its chat can still walk it", () => {
    withStorage();
    const s = sent(initialState(), "kami", "local-1", "the content a card read", { posted: true });
    expect(s.chats.kami.items.find((i) => i.kind === "user")).toMatchObject({ kind: "user", text: "the content a card read", posted: true });
    // the chat's own walk reads its rows, as it did before the log, so the receiving chat still recalls them; the log has none
    expect(promptsOf(s.chats.kami.items)).toEqual(["the content a card read"]);
    expect(texts()).toEqual([]);
  });

  it("keeps a secret in a sent message masked", () => {
    const store = withStorage();
    sent(initialState(), "kami", "local-1", `my token is ${FAKE} ok`);
    expect(texts()[0]).not.toContain(FAKE);
    expect(store.get(HISTORY_KEY)).not.toContain(FAKE);
  });
});

describe("it stays on this computer", () => {
  const SRC = join(__dirname, "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
    });

  it("is read only by the chat box and the store's tap", () => {
    const users = files(SRC)
      .filter((f) => !f.endsWith(join("chat", "box", "promptLog.ts")) && /from "[^"]*promptLog"/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(SRC.length + 1).split("\\").join("/"))
      .sort();
    expect(users).toEqual(["chat/parts/Composer.tsx", "state/store.ts"]);
  });

  it("reaches for no network, shell or other window", () => {
    const code = readFileSync(join(SRC, "chat", "box", "promptLog.ts"), "utf8").replace(/\/\/.*$/gm, "");
    for (const word of ["fetch(", "XMLHttpRequest", "WebSocket", "sendBeacon", "postMessage", "invoke(", "@tauri-apps", "../../runtime", "../../remote"]) {
      expect(code, word).not.toContain(word);
    }
  });
});

describe("keepable", () => {
  it("is the one rule for what a prompt may leave behind", () => {
    expect(keepable("plain words")).toBe("plain words");
    expect(keepable(`  ${FAKE}  `)).toBeNull();
    expect(keepable("x".repeat(10), 5)).toBeNull();
    expect(keepable("x".repeat(10), Infinity)).toBe("x".repeat(10));
  });
});
