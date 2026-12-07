// What main publishes of one lane to a second window (item 163d): words only. These tests read the finished snapshot, since the
// protocol's own decoder is what the shell and the view both apply to it.
import { describe, expect, it } from "vitest";
import { computerWords } from "../chat/cards/computerCard";
import { t } from "../i18n";
import { showCommand } from "../lib/secrets";
import type { ApprovalItem, ChatItem, ClarifyItem, Turn } from "../state/types";
import { draftHidden, LanePresentation, projectLane } from "./laneProjection";
import { byteLength, LIMITS, PROTOCOL_VERSION, type Result, type Side, type Snapshot, type SnapshotIdentity } from "./protocol";

const identity = (over: Partial<SnapshotIdentity> = {}): SnapshotIdentity => ({ version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: { kind: "lane", laneId: "lane-1" }, sequence: 1, ...over });
// made-up secrets, never real ones
const KEY = `ghp_${"X".repeat(36)}`;

let n = 0;
const id = () => `row-${++n}`;
const user = (text: string): ChatItem => ({ kind: "user", id: id(), ts: 1, text });
const assistant = (text: string): ChatItem => ({ kind: "assistant", id: id(), ts: 2, text });
const turn = (streaming: string, over: Partial<Turn> = {}): Turn => ({ id: id(), startedAt: 1, status: "", steps: [], skills: [], streaming, ...over });
const activity = (t: Turn): ChatItem => ({ kind: "activity", id: t.id, ts: 3, turn: t });
const approval = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({ kind: "approval", id: id(), ts: 4, request_id: "req-1", title: "Run this command", command: "pnpm test", choices: ["once", "deny"], ...over });
const lane = (items: ChatItem[], over: Partial<LanePresentation> = {}): LanePresentation => ({ title: "Fix the totals", draft: "", shop: null, items, ...over });

function value<T>(result: Result<T>): T {
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}
const view = (s: Snapshot) => {
  if (s.view.kind !== "lane") throw new Error("not a lane view");
  return s.view;
};
const texts = (s: Snapshot) => view(s).items.map((i) => (i.kind === "text" ? i.text : `[ask:${i.exactAction}]`));
/** Every function, symbol or non-JSON value anywhere in `v`: none may be on the wire. */
function liveThings(v: unknown, path = "$", out: string[] = []): string[] {
  if (typeof v === "function" || typeof v === "symbol" || typeof v === "bigint") out.push(path);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) liveThings(x, `${path}.${k}`, out);
  return out;
}

describe("what a lane shows a second window", () => {
  it("is the lane's words as text rows, in order, with its title and unsent draft", () => {
    const s = value(projectLane(identity(), lane([user("Add a QR"), assistant("Done."), { kind: "system", id: id(), ts: 5, text: "Kit works on kit/qr" }], { draft: "and tests" })));
    expect(s.identity).toEqual(identity());
    expect(view(s)).toMatchObject({ kind: "lane", title: "Fix the totals", draft: "and tests", offset: 0, hasMore: false });
    expect(texts(s)).toEqual(["Add a QR", "Done.", "Kit works on kit/qr"]);
  });

  it("holds no function and no other target, and is plain frozen JSON the protocol accepts", () => {
    const s = value(projectLane(identity(), lane([user("hi"), approval()])));
    expect(liveThings(s)).toEqual([]);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    expect(s.identity.target).toEqual({ kind: "lane", laneId: "lane-1" });
    expect(Object.isFrozen(s)).toBe(true);
    // a terminal's identity is not a lane's: nothing is built for it
    expect(projectLane(identity({ target: { kind: "session-terminal", sessionId: "s" } }), lane([]))).toEqual({ ok: false, reason: "wrong_target" });
    expect(projectLane(identity({ target: { kind: "panel-pane", tabId: 1, paneId: 2 } }), lane([]))).toEqual({ ok: false, reason: "wrong_target" });
  });

  it("carries no credential: a key in a message, the title, the draft or an ask's command is masked, and a tool's raw data is not carried", () => {
    const risky = approval({
      command: `curl -H "Authorization: Bearer ${KEY}" https://example.com`,
      tool: { kind: "command", name: "Bash", line: `echo ${KEY}`, paths: [`/w/${KEY}`] },
    });
    const s = value(projectLane(identity(), lane([user(`my key is ${KEY}`), assistant(`token=${KEY}`), risky], { title: `lane ${KEY}`, draft: `password=${KEY}` })));
    const wire = JSON.stringify(s);
    expect(wire).not.toContain(KEY);
    expect(wire).not.toContain("Bash");
    expect(wire).not.toContain('"tool"');
    expect(view(s).title).toContain("\u2022\u2022\u2022\u2022");
    expect(texts(s)[2]).toContain("Authorization: Bearer \u2022\u2022\u2022\u2022");
  });

  // item 163o: the view's copy of a draft is for reading, so main must be able to say when its own draft is not what the copy shows
  it("says when main's draft holds words its copy hides, which is when the copy must never be written back", () => {
    const shown = (draft: string) => view(value(projectLane(identity(), lane([], { draft })))).draft;
    expect(draftHidden("plain words")).toBe(false);
    expect(draftHidden("")).toBe(false);
    expect(draftHidden(`my key is ${KEY}`)).toBe(true);
    expect(shown(`my key is ${KEY}`)).not.toBe(`my key is ${KEY}`);
    // the mask's own characters, typed by a person, hide nothing: the copy is the draft
    expect(draftHidden("dots \u2022\u2022\u2022\u2022")).toBe(false);
    expect(shown("dots \u2022\u2022\u2022\u2022")).toBe("dots \u2022\u2022\u2022\u2022");
    // and the copy and the draft agree on every draft that hides nothing
    for (const draft of ["", "one", "two\nlines", "token = not one"]) expect(shown(draft)).toBe(draft);
  });

  it("shows a command the shell sent only in its step's line, whole, between the sentence and the buttons (CodeRabbit, #466)", () => {
    const long = `pnpm test ${"--filter pkg ".repeat(400)}`.trim();
    const tool = { kind: "command" as const, shownLine: long };
    const [text] = texts(value(projectLane(identity(), lane([approval({ command: "", tool })]))));
    expect(text).toBe(`${t("card.plain.run")}\n${long}\n${t("card.askedAs", { title: "Run this command" })}`);
  });

  it("shows an ask as its card does: the title, the command with its keys masked as the card masks them, the plan and the folder, whole", () => {
    const command = "pnpm test && git push origin feat/qr";
    expect(texts(value(projectLane(identity(), lane([approval({ command })]))))).toEqual([`${t("card.plain.run")}\n${command}\n${t("card.askedAs", { title: "Run this command" })}`]);
    // plan mode's ask is worded as the card words it, and says where it runs
    const planned = approval({ command, plan: "1. test\n2. push", cwd: "/w/lane" });
    expect(texts(value(projectLane(identity(), lane([planned]))))).toEqual([`${t("card.startPlan")}\n${command}\n1. test\n2. push\n${t("card.inCwd", { cwd: "/w/lane" })}`]);
    // a browser write's sentence is read whole, as the API wrote it, with nothing masked or cut
    const sentence = `Post to the shop's page: Open 9 to 5, call ${KEY.slice(0, 8)}`;
    expect(texts(value(projectLane(identity(), lane([approval({ command: sentence, whole: true })]))))).toEqual([`Run this command\n${sentence}`]);
    // an ask with nothing to say is worded as the card words it
    expect(texts(value(projectLane(identity(), lane([approval({ title: "", command: "" })]))))).toEqual([t("card.approvalNeeded")]);
  });

  it("keeps the notes the card puts with a command, and shows what does not show as a mark", () => {
    // a character that does not show is a visible mark, with the card's note that the command holds hidden characters
    const hidden = value(projectLane(identity(), lane([approval({ command: "rm -rf build\u202esrc" })])));
    expect(texts(hidden)).toEqual([`${t("card.plain.run")}\nrm -rf build\u27e8U+202E\u27e9src\n${t("card.cmdHidden")}\n${t("card.askedAs", { title: "Run this command" })}`]);
    // a command that masking could change is shown as it is, with the card's note that it may hold a key
    const held = "echo \u2022\u2022\u2022\u2022 && API_KEY=abc123 pnpm test";
    expect(showCommand(held)).toMatchObject({ text: held, unmasked: true });
    expect(texts(value(projectLane(identity(), lane([approval({ command: held })]))))).toEqual([`${t("card.plain.run")}\n${held}\n${t("card.cmdMayHoldKey")}\n${t("card.askedAs", { title: "Run this command" })}`]);
    // a browser write's sentence with a hidden character carries the same note
    const sentence = "Post this\u202e";
    expect(texts(value(projectLane(identity(), lane([approval({ command: sentence, whole: true })]))))).toEqual([`Run this command\nPost this\u27e8U+202E\u27e9\n${t("card.cmdHidden")}`]);
  });

  it("words a computer use ask from what the shell named, and never from the command it also carries", () => {
    const computer = { act: "click", app: "Notes", control: "New note" } as const;
    const words = computerWords(computer);
    const asked = approval({ command: "osascript secret-looking raw command", tool: { kind: "other", computer } });
    const s = value(projectLane(identity(), lane([asked])));
    expect(texts(s)).toEqual([`${words.title}\n${words.lines}`]);
    expect(JSON.stringify(s)).not.toContain("osascript");
    // a tool that names no usable computer ask is only raw data: the card's own words apply
    expect(texts(value(projectLane(identity(), lane([approval({ tool: { kind: "other", computer: { act: "nope" } as never } })]))))).toEqual(["Run this command\npnpm test"]);
  });

  it("shows a question with its choices, and an interview's questions with theirs", () => {
    const ask: ClarifyItem = { kind: "clarify", id: id(), ts: 1, request_id: "q", question: "Which branch?", choices: ["main", "dev"] };
    const interview: ClarifyItem = { kind: "clarify", id: id(), ts: 2, request_id: "q2", question: "A few questions", questions: [{ qid: "a", question: "Name?", choices: ["Kit"] }, { qid: "b", question: "Age?" }] };
    expect(texts(value(projectLane(identity(), lane([ask, interview]))))).toEqual(["Which branch?\nmain\ndev", "A few questions\nName?\nKit\nAge?"]);
  });

  it("shows only what the chat shows of an answer being written: its whole lines after the latest tool call", () => {
    // `cut` is where the text after the latest tool call starts; the line being typed is not shown yet
    const t = turn("Now I'll run the tests\nAll green.\nStill typ", { cut: "Now I'll run the tests\n".length });
    expect(texts(value(projectLane(identity(), lane([activity(t)]))))).toEqual(["All green."]);
    // a turn that has said nothing yet adds no row, and a finished turn's cleared answer none either
    expect(texts(value(projectLane(identity(), lane([activity(turn("")), activity(turn("no newline yet"))]))))).toEqual([]);
  });

  it("says what an ended turn did in one line, the words the lane's owner-view line says, and nothing for a turn still working (item 251q)", () => {
    const steps = [{ id: "a", name: "bash" }, { id: "b", name: "edit" }] as Turn["steps"];
    const worked = turn("", { startedAt: 1_000, endedAt: 1_000 + 161_000, outcome: "done", steps });
    const stopped = turn("", { startedAt: 1_000, endedAt: 1_000 + 5_000, outcome: "interrupted" });
    const failed = turn("", { startedAt: 1_000, endedAt: 1_000 + 5_000, outcome: "error", error: `bad key ${KEY}` });
    const live = turn("", { startedAt: 1_000, steps });
    const rows = texts(value(projectLane(identity(), lane([activity(worked), activity(stopped), activity(failed), activity(live)]))));
    expect(rows[0]).toBe(t("act.worked", { t: "2m 41s", n: 2 }));
    expect(rows[1]).toBe(t("act.stopped", { t: "5s" }));
    // the failure's reason is masked as every row's words are
    expect(rows[2]).toContain(t("act.failedAfter", { t: "5s" }));
    expect(rows[2]).not.toContain(KEY);
    // a working turn has no line: the window cannot tick
    expect(rows).toHaveLength(3);
  });

  it("puts the line before an ended turn's own answer, in one row", () => {
    const t1 = turn("Done.\n", { startedAt: 1_000, endedAt: 3_000, outcome: "done" });
    const [row] = texts(value(projectLane(identity(), lane([activity(t1)]))));
    expect(row).toBe(`${t("act.worked0", { t: "2s" })}\nDone.`);
  });

  it("leaves out an ask of another shop, and every kind of row it has no words for", () => {
    const here = approval({ shop: { id: "shop-a", name: "A", owner: "x", role: "owner" }, title: "Here" });
    const there = approval({ shop: { id: "shop-b", name: "B", owner: "y", role: "owner" }, title: "There", command: "rm -rf /" });
    const noShop = approval({ title: "Single shop" });
    const items: ChatItem[] = [here, there, noShop, { kind: "routine", id: id(), ts: 1, routine_id: "r", name: "Nightly", status: "ok" }, { kind: "helpersRestart", id: id(), ts: 1, lead: "l" }];
    expect(texts(value(projectLane(identity(), lane(items, { shop: "shop-a" }))))).toEqual(["Here\npnpm test", "Single shop\npnpm test"]);
    // read for no shop, an ask that names one is not shown: it is closed by default
    expect(texts(value(projectLane(identity(), lane(items, { shop: null }))))).toEqual(["Single shop\npnpm test"]);
    // and the same row is read again for another shop, not remembered from the first
    expect(texts(value(projectLane(identity(), lane(items, { shop: "shop-b" }))))).toEqual(["There\nrm -rf /", "Single shop\npnpm test"]);
  });

  it("refuses an ask over the cap and never cuts it, while a long answer is cut and the view still shows", () => {
    const longAsk = approval({ command: "x".repeat(LIMITS.textBytes + 1) });
    expect(projectLane(identity(), lane([user("hi"), longAsk]))).toEqual({ ok: false, reason: "too_large" });
    const long = assistant("é".repeat(LIMITS.textBytes));
    const s = value(projectLane(identity(), lane([user("hi"), long])));
    const [, cut] = view(s).items;
    expect(cut.kind === "text" && byteLength(cut.text)).toBeLessThanOrEqual(LIMITS.textBytes);
    expect(cut.kind === "text" && cut.text.endsWith("…")).toBe(true);
    // an ask that fits exactly is kept whole
    const fits = "T\n" + "y".repeat(LIMITS.textBytes - 2);
    expect(value(projectLane(identity(), lane([approval({ title: "T", command: fits.slice(2) })]))).view).toMatchObject({ items: [{ text: fits }] });
    // an over-cap ask older than the page that fits is not read at all
    const old = approval({ command: "z".repeat(LIMITS.textBytes + 1) });
    const filler = Array.from({ length: LIMITS.items }, (_, i) => user(`row ${i}`));
    expect(projectLane(identity(), lane([old, ...filler])).ok).toBe(true);
  });

  it("cuts a long answer on a whole character, and replaces a lone surrogate, which the protocol and the shell refuse", () => {
    const emoji = "\u{1F600}".repeat(LIMITS.textBytes);
    const s = value(projectLane(identity(), lane([assistant(emoji), assistant(`broken \ud83d half`), assistant(`broken \ude00 half`)])));
    const [cut, high, low] = texts(s);
    expect(byteLength(cut)).toBeLessThanOrEqual(LIMITS.textBytes);
    expect([...cut.slice(0, -1)].every((c) => c === "\u{1F600}")).toBe(true);
    expect(high).toBe("broken � half");
    expect(low).toBe("broken � half");
  });

  it("keeps the newest unbroken run that fits one snapshot, and says older rows exist", () => {
    const rows = Array.from({ length: 40 }, (_, i) => assistant(`${i}:`.padEnd(LIMITS.textBytes, "a")));
    const s = value(projectLane(identity(), lane(rows)));
    expect(byteLength(JSON.stringify(s))).toBeLessThanOrEqual(LIMITS.snapshotBytes);
    const shown = view(s).items.length;
    expect(shown).toBeLessThan(40);
    expect(shown).toBeGreaterThan(0);
    // the newest row is last, the page is the tail with nothing skipped, and what was left out is counted
    expect(texts(s).at(-1)!.startsWith("39:")).toBe(true);
    expect(texts(s).map((t) => Number(t.split(":")[0]))).toEqual(Array.from({ length: shown }, (_, i) => 40 - shown + i));
    expect(view(s)).toMatchObject({ offset: 40 - shown, hasMore: true });
  });

  it("keeps at most the protocol's row count, the newest, and counts the rest", () => {
    const rows = Array.from({ length: LIMITS.items + 25 }, (_, i) => user(`m${i}`));
    const s = value(projectLane(identity(), lane(rows)));
    expect(view(s).items).toHaveLength(LIMITS.items);
    expect(texts(s)[0]).toBe("m25");
    expect(texts(s).at(-1)).toBe(`m${LIMITS.items + 24}`);
    expect(view(s)).toMatchObject({ offset: 25, hasMore: true });
  });

  it("shows one row for two with one id, and none for an id the protocol cannot carry", () => {
    const dup = { ...assistant("older"), id: "same" };
    const items: ChatItem[] = [dup, { ...assistant("newer"), id: "same" }, { ...assistant("no id"), id: "" }, { ...assistant("long id"), id: "i".repeat(LIMITS.idBytes + 1) }, assistant("fine")];
    expect(texts(value(projectLane(identity(), lane(items))))).toEqual(["newer", "fine"]);
  });

  it("is a pure read: the lane it was given is left as it was", () => {
    const items = [user("hi"), approval({ command: `echo ${KEY}` })];
    const before = JSON.stringify(items);
    value(projectLane(identity(), lane(items)));
    expect(JSON.stringify(items)).toBe(before);
  });

  describe("the pane beside the lane (item 163h)", () => {
    const side = (text: string): Side => ({ kind: "pane", pane: "diff", resourceId: "diff:00000001", offset: 0, hasMore: false, text, frame: null, entries: [] });
    const longRows = (n: number) => Array.from({ length: n }, (_, i) => assistant(`row ${i} ${"w".repeat(LIMITS.textBytes - 100)}`));

    it("is carried with the conversation, and nothing of the conversation is lost for a small page", () => {
      const s = value(projectLane(identity(), lane([user("hi"), assistant("hello")]), undefined, side("src/a.ts (+1 -1)")));
      expect(view(s).side).toEqual(side("src/a.ts (+1 -1)"));
      expect(texts(s)).toEqual(["hi", "hello"]);
    });

    it("takes its room out of the rows first: a page as large as the wire allows still leaves a whole snapshot, with the newest rows and the page", () => {
      const page = side("x".repeat(LIMITS.textBytes));
      const without = value(projectLane(identity(), lane(longRows(12))));
      const withPage = value(projectLane(identity(), lane(longRows(12)), undefined, page));
      expect(byteLength(JSON.stringify(withPage))).toBeLessThanOrEqual(LIMITS.snapshotBytes);
      expect(view(withPage).side).toEqual(page);
      // the page's room came out of the older rows, never out of the newest
      expect(view(withPage).items.length).toBeLessThan(view(without).items.length);
      expect(texts(withPage).at(-1)).toBe(texts(without).at(-1));
    });

    it("is left out, and the conversation and its asks are published, when the wire cannot take it", () => {
      const bad = { ...side("x"), pane: "nothing" } as unknown as Side;
      const s = value(projectLane(identity(), lane([user("hi"), approval({ command: "pnpm test" })]), undefined, bad));
      expect(view(s)).not.toHaveProperty("side");
      expect(texts(s)[0]).toBe("hi");
      expect(view(s).items).toHaveLength(2);
    });

    it("never makes room for a page by cutting an ask: an ask over the cap still refuses the whole view", () => {
      const huge = approval({ command: "x".repeat(LIMITS.textBytes + 1), whole: true });
      expect(projectLane(identity(), lane([huge]), undefined, side("x"))).toEqual({ ok: false, reason: "too_large" });
    });
  });
});
