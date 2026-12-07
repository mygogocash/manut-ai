import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../../state/store";
import { MAX_CHATS_REMEMBERED, MAX_REGENS, drawnItems, flipTo, forgetAllChats, handoverTo, lastUserShown, noteRegen, previousShown, recallChat, rememberChat, sentMark, shownVersion, versionsOf, withSentMark, jumpTarget } from "./answerVersions";

const user = (id: string, text: string) => ({ kind: "user", id, text }) as unknown as TimelineItem;
const bot = (id: string, text = id) => ({ kind: "assistant", id, text }) as unknown as TimelineItem;

describe("versionsOf", () => {
  it("is nothing before the new answer has come: the old answer and the message sent again stay", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }]);
    expect(v.hidden.size).toBe(0);
    expect(v.byAnswer.size).toBe(0);
  });

  it("folds the two turns into the newest answer, hiding the replaced answer and the repeated message", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }]);
    expect([...v.hidden].sort()).toEqual(["a1", "u2"]);
    expect(v.byAnswer.get("a2")).toEqual(["a1", "a2"]);
  });

  it("never takes a clarification's context row for the new answer", () => {
    const note = bot("clarify-note-r1", "context");
    const asked = [user("u1", "hi"), bot("a1"), user("u2", "hi"), note];
    expect(versionsOf(asked, [{ from: "a1", text: "hi" }]).hidden.size).toBe(0);
    const answered = [...asked, bot("a2")];
    const v = versionsOf(answered, [{ from: "a1", text: "hi" }]);
    expect(v.byAnswer.get("a2")).toEqual(["a1", "a2"]);
    expect(v.hidden.has("clarify-note-r1")).toBe(false);
  });

  it("puts the flip on the final answer of a turn that said commentary first, and keeps the commentary drawn", () => {
    const marks = [{ from: "a1", text: "hi" }];
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("commentary")];
    // while the turn runs nothing folds, so no flip exists on the commentary to lose focus when the final answer comes
    expect(versionsOf(items, marks, true).byAnswer.size).toBe(0);
    expect(versionsOf(items, marks, true).hidden.size).toBe(0);
    const v = versionsOf([...items, bot("a2")], marks);
    expect(v.byAnswer.get("a2")).toEqual(["a1", "a2"]);
    expect(v.byAnswer.has("commentary")).toBe(false);
    expect(v.hidden.has("commentary")).toBe(false);
  });

  it("does not reach past the next message the person sent for the answer", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), user("u3", "other"), bot("a3")];
    expect(versionsOf(items, [{ from: "a1", text: "hi" }]).hidden.size).toBe(0);
  });

  it("gathers every version of an answer regenerated twice under the newest", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2"), user("u3", "hi"), bot("a3")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }, { from: "a2", text: "hi" }]);
    expect(v.byAnswer.get("a3")).toEqual(["a1", "a2", "a3"]);
    expect(v.byAnswer.has("a2")).toBe(false);
    expect([...v.hidden].sort()).toEqual(["a1", "a2", "u2", "u3"]);
  });

  it("a person's own later message of other words, or a mark for an answer that is gone, changes nothing", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "something else"), bot("a2")];
    expect(versionsOf(items, [{ from: "a1", text: "hi" }]).hidden.size).toBe(0);
    expect(versionsOf(items, [{ from: "gone", text: "hi" }]).hidden.size).toBe(0);
  });

  it("matches the words as the person sent them, without the space around them", () => {
    const items = [user("u1", " hi "), bot("a1"), user("u2", "hi"), bot("a2")];
    expect(versionsOf(items, [{ from: "a1", text: " hi " }]).byAnswer.get("a2")).toEqual(["a1", "a2"]);
  });

  it("a stopped new answer still counts as the answer, as it is the one the column shows", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), ({ kind: "assistant", id: "a2", text: "half", partial: true }) as unknown as TimelineItem];
    expect(versionsOf(items, [{ from: "a1", text: "hi" }]).byAnswer.get("a2")).toEqual(["a1", "a2"]);
  });
});

describe("noteRegen", () => {
  it("never marks one answer twice, and keeps the newest MAX_REGENS", () => {
    const one = noteRegen([], { from: "a1", text: "x" });
    expect(noteRegen(one, { from: "a1", text: "x" })).toEqual(one);
    let marks = one;
    for (let i = 0; i < MAX_REGENS + 1; i++) marks = noteRegen(marks, { from: `b${i}`, text: "x" });
    expect(marks).toHaveLength(MAX_REGENS);
    expect(marks[0]!.from).toBe("b1");
  });
});

describe("the flip", () => {
  it("shows the newest until a flip, and keeps a pick inside what there is", () => {
    expect(shownVersion(3, undefined)).toBe(2);
    expect(shownVersion(3, 0)).toBe(0);
    expect(shownVersion(3, 9)).toBe(2);
    expect(shownVersion(3, -4)).toBe(0);
  });

  it("stops at either end and does not wrap", () => {
    expect(flipTo(2, 0, -1)).toBe(0);
    expect(flipTo(2, 0, 1)).toBe(1);
    expect(flipTo(2, 1, 1)).toBe(1);
    expect(flipTo(2, 1, -1)).toBe(0);
  });
});

describe("previousShown", () => {
  it("skips the rows the column does not draw, so a divider is measured from what is drawn", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2")];
    const hidden = new Set(["a1", "u2"]);
    expect(previousShown(items, 3, hidden)?.id).toBe("u1");
    expect(previousShown(items, 3, new Set())?.id).toBe("u2");
    expect(previousShown(items, 0, hidden)).toBeUndefined();
    expect(previousShown(items, 2, new Set(["u1", "a1"]))).toBeUndefined();
  });
});

describe("review fixes (item 324b, #710)", () => {
  it("never takes a clarification note as the answer a press replaced", () => {
    const note = bot("clarify-note-r1", "context");
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), note, user("u3", "hi"), bot("a3")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }, { from: "clarify-note-r1", text: "hi" }]);
    expect(v.byAnswer.get("a3")).toEqual(["a1", "a3"]);
    expect(v.hidden.has("clarify-note-r1")).toBe(false);
  });

  it("does not match a resend that failed, so an unrelated answer is not folded in", () => {
    const failed = { kind: "user", id: "u2", text: "hi", error: "offline" } as unknown as TimelineItem;
    const v = versionsOf([user("u1", "hi"), bot("a1"), failed, user("u3", "other"), bot("a3")], [{ from: "a1", text: "hi" }]);
    expect(v.hidden.size).toBe(0);
    expect(v.byAnswer.size).toBe(0);
  });

  it("says which answer takes the focus of a row that is no longer drawn", () => {
    const v = versionsOf([user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2")], [{ from: "a1", text: "hi" }]);
    expect(handoverTo(v, "a1")).toBe("a2");
    expect(handoverTo(v, "a2")).toBeNull();
    expect(handoverTo(v, "zzz")).toBeNull();
    // the repeated message is hidden too, and focus on its Copy goes to the answer that replaced it
    expect(handoverTo(v, "u2")).toBe("a2");
    expect(handoverTo(v, "u1")).toBeNull();
  });

  it("hands a repeated message of a twice-regenerated answer to the final drawn answer", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2"), user("u3", "hi"), bot("a3")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }, { from: "a2", text: "hi" }]);
    expect(v.hidden.has("a2")).toBe(true);
    expect(handoverTo(v, "u2")).toBe("a3");
    expect(handoverTo(v, "u3")).toBe("a3");
    expect(handoverTo(v, "a1")).toBe("a3");
  });

  it("hides every message sent again by a double press, and hands each to the answer", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), user("u3", "hi"), bot("a2")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }]);
    expect(v.hidden.has("u2")).toBe(true);
    expect(v.hidden.has("u3")).toBe(true);
    expect(handoverTo(v, "u3")).toBe("a2");
  });

  it("keeps the group on the regenerated answer when an automation answer follows it", () => {
    const watch = { ...bot("w1"), watch: { name: "daily", ts: 1 } } as unknown as TimelineItem;
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2"), watch];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }]);
    expect(v.byAnswer.get("a2")).toEqual(["a1", "a2"]);
    expect(v.hidden.has("a1")).toBe(true);
  });
});

describe("after a regeneration the last drawn message keeps Edit and the Read mark", () => {
  const sentUser = (id: string, text: string, readAt?: number) => ({ kind: "user", id, text, readAt }) as unknown as TimelineItem;
  const items = [sentUser("u1", "hi", 0), bot("a1"), sentUser("u2", "hi", 5000), bot("a2")];
  const { hidden } = versionsOf(items, [{ from: "a1", text: "hi" }]);

  it("takes the last message still drawn, never the hidden resent one", () => {
    expect(lastUserShown(items, hidden)?.id).toBe("u1");
    expect(lastUserShown(items, new Set())?.id).toBe("u2");
  });

  it("puts the Read mark on the drawn message, with the read time of the resent one", () => {
    expect(sentMark(items, hidden)).toEqual({ id: "u1", readAt: 5000 });
    expect(sentMark(items, new Set())).toEqual({ id: "u2", readAt: 5000 });
  });

  it("clears the drawn message's Read when the resent copy is not read yet", () => {
    const unread = [sentUser("u1", "hi", 0), bot("a1"), sentUser("u2", "hi", undefined), bot("a2")];
    const hid = versionsOf(unread, [{ from: "a1", text: "hi" }]).hidden;
    const mark = sentMark(unread, hid);
    expect(mark).toEqual({ id: "u1", readAt: undefined });
    expect((withSentMark(unread[0]!, mark) as { readAt?: number }).readAt).toBeUndefined();
    expect(withSentMark(unread[1]!, mark)).toBe(unread[1]);
  });
});

describe("jumpTarget", () => {
  const items = [{ kind: "user", id: "u1", text: "hi" } as unknown as TimelineItem, bot("a1"), { kind: "user", id: "u2", text: "hi" } as unknown as TimelineItem, bot("a2")];
  const v = versionsOf(items, [{ from: "a1", text: "hi" }]);

  it("sends a replaced answer to the drawn answer, opened on that version", () => {
    expect(jumpTarget(v, "a1")).toEqual({ row: "a2", version: 0 });
    expect(jumpTarget(v, "u2")).toEqual({ row: "a2" });
  });

  it("leaves an id that is drawn unchanged", () => {
    expect(jumpTarget(v, "u1")).toEqual({ row: "u1" });
  });

  it("opens the newest answer's own version, so an older pick does not hide the match", () => {
    expect(jumpTarget(v, "a2")).toEqual({ row: "a2", version: 1 });
  });
});

describe("the chat memory outlives one chat's column", () => {
  it("keeps each chat's marks and flips while another chat is regenerated, and forgets all on a reload", () => {
    forgetAllChats();
    rememberChat("a", { marks: [{ from: "a1", text: "hi" }], picks: { a2: 0 } });
    rememberChat("b", { marks: [{ from: "b1", text: "yo" }], picks: {} });
    expect(recallChat("a").marks).toEqual([{ from: "a1", text: "hi" }]);
    expect(recallChat("a").picks).toEqual({ a2: 0 });
    forgetAllChats();
    expect(recallChat("a").marks).toEqual([]);
  });

  it("forgets the chat least recently written past its limit, and no other", () => {
    forgetAllChats();
    for (let i = 0; i <= MAX_CHATS_REMEMBERED; i++) rememberChat(`c${i}`, { marks: [{ from: `x${i}`, text: "t" }], picks: {} });
    expect(recallChat("c0").marks).toEqual([]);
    expect(recallChat("c1").marks).toHaveLength(1);
    expect(recallChat(`c${MAX_CHATS_REMEMBERED}`).marks).toHaveLength(1);
    forgetAllChats();
  });
});

describe("drawnItems", () => {
  it("leaves out the replaced answer and the resent message, so the pinned prompt is the drawn one", () => {
    const items = [user("u1", "hi"), bot("a1"), user("u2", "hi"), bot("a2")];
    const v = versionsOf(items, [{ from: "a1", text: "hi" }]);
    const drawn = drawnItems(items, v.hidden);
    expect(drawn.map((i) => i.id)).not.toContain("u2");
    expect(lastUserShown(drawn, new Set())?.id).toBe("u1");
    // the request history keeps every item
    expect(items).toHaveLength(4);
  });
});
