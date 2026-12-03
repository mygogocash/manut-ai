// The files a coding session changed, for the Diff beside its lane (src/code/changes.ts): each file once, with the total of its changes
// (item 249), from the `tool.diff` events the chat keeps on the steps of its turns. The last tests drive the chat's own reducer, so what
// the pane lists is what a session's events and a rewind leave in the chat.
import { describe, expect, it } from "vitest";
import type { BridgeEvent, DiffFile } from "../lib/protocol";
import { initialState, reduce, type Action, type ActivityItem, type AppState, type ChatItem, type Step } from "../state/store";
import { changedFiles, diffsOf, newestFirst, sameDiffs, TOTAL_LINES } from "./changes";

const file = (path: string, added: number, removed = 0, kind: DiffFile["kind"] = "update"): DiffFile => ({
  path,
  kind,
  lines: ["@@ -1,2 +1,2 @@", ...Array.from({ length: added }, (_, i) => `+line ${i}`), ...Array.from({ length: removed }, (_, i) => `-line ${i}`)],
  added,
  removed,
});
const step = (id: string, diff?: DiffFile[]): Step => ({ id, name: "patch", detail: "", startedAt: 1, ...(diff ? { diff } : {}) });
const turn = (id: string, ...steps: Step[]): ActivityItem => ({ kind: "activity", id, ts: 1, turn: { id, startedAt: 1, status: "", steps, skills: [], streaming: "" } });
const user = (id: string): ChatItem => ({ kind: "user", id, ts: 1, text: "Add a PromptPay QR to the checkout." });

describe("the files a session changed", () => {
  it("lists none for a chat that does not exist, an empty one, or one whose steps changed no file", () => {
    expect(changedFiles(undefined)).toEqual([]);
    expect(changedFiles({ items: [] })).toEqual([]);
    expect(changedFiles({ items: [user("u1"), turn("t1", step("s1"), step("s2", []))] })).toEqual([]);
  });

  it("lists each file a step changed, in the order the step gave them, with its counts", () => {
    const a = file("src/checkout.tsx", 6, 1);
    const b = file("src/promptpay.ts", 38);
    const files = changedFiles({ items: [user("u1"), turn("t1", step("s1", [a, b]))] });
    expect(files).toEqual([a, b]);
    expect(files[0]).toMatchObject({ added: 6, removed: 1 });
    expect(files[1]).toMatchObject({ added: 38, removed: 0 });
  });

  it("totals a file's several changes, not only the newest, and lists the file that changed last first", () => {
    const a1 = file("src/a.ts", 2);
    const b1 = file("src/b.ts", 3);
    const a2 = file("src/a.ts", 5, 4);
    const a3 = file("src/a.ts", 1);
    const files = changedFiles({ items: [user("u1"), turn("t1", step("s1", [a1]), step("s2", [b1])), user("u2"), turn("t2", step("s3", [a2]), step("s4", [a3]))] });
    // a changed again after b: it leads, and it is all three of its changes, so its counts are their sums and not the last one's
    expect(files.map((f) => `${f.path}:${f.added}:${f.removed}`)).toEqual(["src/a.ts:8:4", "src/b.ts:3:0"]);
    // the lines it draws are the three changes' lines, oldest first, so the counts say what is drawn
    expect(files[0].lines).toEqual([...a1.lines, ...a2.lines, ...a3.lines]);
    expect(files[0].lines.filter((l) => l.startsWith("+")).length).toBe(files[0].added);
    expect(files[0].kind).toBe("update");
    // a file changed once is that very change
    expect(files[1]).toBe(b1);
  });

  it("totals two changes to a file in one step, in the place of the file's first", () => {
    const first = file("src/a.ts", 1);
    const second = file("src/a.ts", 9);
    expect(changedFiles({ items: [turn("t1", step("s1", [first, file("src/b.ts", 1), second]))] }).map((f) => `${f.path}:${f.added}`)).toEqual(["src/a.ts:10", "src/b.ts:1"]);
  });

  it("sets a change with no hunk header of its own off with a bare one, so its lines take no number from the change before it", () => {
    const first: DiffFile = { path: "src/a.ts", kind: "update", lines: ["@@ -3,1 +3,2 @@", "+one", " two"], added: 1, removed: 0 };
    const bare: DiffFile = { path: "src/a.ts", kind: "update", lines: ["+three", "-four"], added: 1, removed: 1 };
    const [total] = changedFiles({ items: [turn("t1", step("s1", [first]), step("s2", [bare]))] });
    expect(total.lines).toEqual([...first.lines, "@@", ...bare.lines]);
    expect(total).toMatchObject({ added: 2, removed: 1 });
  });

  it("keeps a file the session made as new, with every line written to it and taken out of it", () => {
    const made = file("src/new.ts", 4, 0, "add");
    const edited = file("src/new.ts", 2, 1);
    const [total] = changedFiles({ items: [turn("t1", step("s1", [made]), step("s2", [edited]))] });
    expect(total).toMatchObject({ path: "src/new.ts", kind: "add", added: 6, removed: 1 });
  });

  it("leaves out a file the session made and took out again, and lists a file made again after that as that making alone", () => {
    const made = file("src/new.ts", 4, 0, "add");
    const gone = file("src/new.ts", 0, 4, "delete");
    const again = file("src/new.ts", 2, 0, "add");
    const more = file("src/new.ts", 1);
    // it is no change to the folder, so no file is listed
    expect(changedFiles({ items: [turn("t1", step("s1", [made]), step("s2", [gone]))] })).toEqual([]);
    expect(changedFiles({ items: [turn("t1", step("s1", [made]), step("s2", [gone]), step("s3", [again]))] })).toEqual([again]);
    // and what was done to it after is its total, from its making
    expect(changedFiles({ items: [turn("t1", step("s1", [made]), step("s2", [gone]), step("s3", [again]), step("s4", [more]))] }).map((f) => `${f.kind}:${f.added}`)).toEqual(["add:3"]);
  });

  it("lists a file that was there and is taken out as its removal alone, and one taken out and put back as changed", () => {
    const edited = file("src/old.ts", 3, 1);
    const gone = file("src/old.ts", 0, 7, "delete");
    const back = file("src/old.ts", 5, 0, "add");
    expect(changedFiles({ items: [turn("t1", step("s1", [edited]), step("s2", [gone]))] })).toEqual([gone]);
    // it was there before the session, so it is changed (replaced), not new, and the counts are what was taken out and put in
    const [replaced] = changedFiles({ items: [turn("t1", step("s1", [gone]), step("s2", [back]))] });
    expect(replaced).toMatchObject({ kind: "update", added: 5, removed: 7 });
  });

  it("keeps a file's total to a bounded number of lines and counts the rest", () => {
    const big = (n: number) => file("src/big.ts", n);
    const [total] = changedFiles({ items: [turn("t1", step("s1", [big(300)]), step("s2", [big(300)]), step("s3", [big(300)]))] });
    expect(total.lines).toHaveLength(TOTAL_LINES);
    expect(total.added).toBe(900);
    // three changes of 301 lines (a header and 300) are 903 lines, and 903 less what is kept is what is counted
    expect(total.more).toBe(903 - TOTAL_LINES);
  });

  it("leaves out an item that is no turn", () => {
    const a = file("src/a.ts", 1);
    expect(changedFiles({ items: [user("u1"), { kind: "system", id: "x", ts: 1, text: "note" }, turn("t1", step("s1", [a]))] })).toEqual([a]);
  });

  it("is as short as the steps' own lists, whatever turns the chat holds", () => {
    expect(diffsOf({ items: [user("u1"), turn("t1", step("s1"), step("s0", []), step("s2", [file("src/a.ts", 1)])), turn("t2", step("s3", [file("src/b.ts", 1)]))] })).toHaveLength(2);
    expect(newestFirst([])).toEqual([]);
  });

  it("gives the same lists again when the chat's diffs are the same ones, whatever else in it changed", () => {
    const a = file("src/a.ts", 1);
    const s1 = step("s1", [a]);
    const first = diffsOf({ items: [user("u1"), turn("t1", s1)] });
    // a streamed word makes a new turn object, with the same steps and the same diffs in them
    const streaming = turn("t1", s1);
    const second = diffsOf({ items: [user("u1"), { ...streaming, turn: { ...streaming.turn, streaming: "Now I will" } }] });
    expect(sameDiffs(first, second)).toBe(true);
    // another step's change is another list
    expect(sameDiffs(first, diffsOf({ items: [user("u1"), turn("t1", s1, step("s2", [file("src/b.ts", 1)]))] }))).toBe(false);
    // and so is a list of other objects with the same words in them
    expect(sameDiffs(first, [[{ ...a }]])).toBe(false);
    expect(sameDiffs([], [])).toBe(true);
  });
});

describe("the files a session's events and a rewind leave in its chat", () => {
  const bot = "agent:s1";
  const T0 = 1_800_000_000_000;
  const run = (s: AppState, evs: BridgeEvent[], at = T0): AppState => evs.reduce((state, ev, i) => reduce(state, { type: "event", ev, now: at + i * 100 } as Action), s);
  const send = (s: AppState, id: string) => reduce(s, { type: "local.user", bot, id, text: "Add a PromptPay QR.", now: T0 } as Action);
  const edit = (id: string, f: DiffFile[]): BridgeEvent[] => [
    { event: "tool.start", bot, tool_id: id, name: "patch", detail: "src/a.ts" },
    { event: "tool.diff", bot, tool_id: id, files: f },
    { event: "tool.end", bot, tool_id: id, name: "", ok: true, ms: 5 },
  ];
  const turn1 = (s: AppState, f: DiffFile[]) => run(send(s, "u1"), [{ event: "turn.start", bot }, ...edit("e1", f), { event: "turn.end", bot, outcome: "done" }]);

  it("lists what each turn changed, and what a Rewind to before a turn puts back is no longer listed", () => {
    const a1 = file("src/a.ts", 2);
    const b1 = file("src/b.ts", 3);
    const a2 = file("src/a.ts", 6, 1);
    let s = turn1(initialState(), [a1, b1]);
    s = run(send(s, "u2"), [{ event: "turn.start", bot }, ...edit("e2", [a2]), { event: "turn.end", bot, outcome: "done" }], T0 + 10_000);
    // a changed in both turns, so it is both its changes
    expect(changedFiles(s.chats[bot]).map((f) => `${f.path}:${f.added}:${f.removed}`)).toEqual(["src/a.ts:8:1", "src/b.ts:3:0"]);
    // Rewind to before the second message: its turn and its change leave the chat, and the first turn's stay
    s = run(s, [{ event: "rewound", bot, id: "u2" } as BridgeEvent], T0 + 20_000);
    expect(changedFiles(s.chats[bot])).toEqual([a1, b1]);
    // and to before the first: nothing is left
    s = run(s, [{ event: "rewound", bot, id: "u1" } as BridgeEvent], T0 + 30_000);
    expect(changedFiles(s.chats[bot])).toEqual([]);
  });

  it("lists the change of the turn that is still running", () => {
    const a = file("src/a.ts", 2);
    const s = run(send(initialState(), "u1"), [{ event: "turn.start", bot }, ...edit("e1", [a])]);
    expect(s.chats[bot].turn).not.toBeNull();
    expect(changedFiles(s.chats[bot])).toEqual([a]);
  });

  it("lists no change that arrived for a step the chat has not got, as the timeline shows none either", () => {
    const s = run(send(initialState(), "u1"), [{ event: "turn.start", bot }, { event: "tool.diff", bot, tool_id: "never-started", files: [file("src/a.ts", 2)] }, { event: "turn.end", bot, outcome: "done" }]);
    expect(changedFiles(s.chats[bot])).toEqual([]);
  });

  it("keeps the same step diffs while the turn's words stream in, so a pane drawn from them need not be drawn again", () => {
    const a = file("src/a.ts", 2);
    const running = run(send(initialState(), "u1"), [{ event: "turn.start", bot }, ...edit("e1", [a])]);
    const before = diffsOf(running.chats[bot]);
    const streamed = run(running, [{ event: "delta", bot, text: "Now " }, { event: "delta", bot, text: "I will" }], T0 + 5_000);
    // every word made a new chat and a new turn in it, and left the steps and what they changed as they were
    expect(streamed.chats[bot]).not.toBe(running.chats[bot]);
    expect(sameDiffs(before, diffsOf(streamed.chats[bot]))).toBe(true);
    // and the next change is another list
    const more = run(streamed, edit("e2", [file("src/b.ts", 1)]), T0 + 6_000);
    expect(sameDiffs(before, diffsOf(more.chats[bot]))).toBe(false);
  });
});
