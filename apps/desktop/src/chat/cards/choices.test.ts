import { afterEach, describe, expect, it } from "vitest";
import { answerOf as canonicalAnswerOf } from "./answers";
import {
  answerOf,
  choiceIndexForKey,
  clearAllQuestionDrafts,
  clearQuestionDraft,
  clearQuestionDraftsForBot,
  MAX_QUESTION_DRAFTS,
  parseChoice,
  pruneQuestionDrafts,
  questionDraftBots,
  questionDraftKey,
  readQuestionDraft,
  saveQuestionDraft,
} from "./choices";

afterEach(clearAllQuestionDrafts);

describe("parseChoice", () => {
  it("leaves a plain choice as one line", () => {
    expect(parseChoice("staging")).toEqual({ title: "staging", desc: "", recommended: false });
  });
  it("splits at the first ' — ' into title and description", () => {
    expect(parseChoice("Retry — run it again — with logs")).toEqual({ title: "Retry", desc: "run it again — with logs", recommended: false });
  });
  it("does not split on a dash without spaces around it", () => {
    expect(parseChoice("a—b and c - d").title).toBe("a—b and c - d");
  });
  it("drops a dash at the end", () => {
    expect(parseChoice("Retry — ")).toEqual({ title: "Retry", desc: "", recommended: false });
    expect(parseChoice("Retry —")).toEqual({ title: "Retry", desc: "", recommended: false });
  });
  it("keeps one line when nothing is before the dash", () => {
    expect(parseChoice(" — only a note").desc).toBe("");
  });
  it("lifts a trailing (Recommended) into the badge", () => {
    expect(parseChoice("production (Recommended)")).toEqual({ title: "production", desc: "", recommended: true });
  });
  it("lifts a trailing (권장) into the badge", () => {
    expect(parseChoice("스테이징에 먼저 배포 (권장)")).toEqual({ title: "스테이징에 먼저 배포", desc: "", recommended: true });
  });
  it("handles badge and description together", () => {
    expect(
      parseChoice("Slack 실패 스레드에 남기기 — 원인 요약(11-19부터 같은 모델 실패, #1188 무관)을 #deploy-common 스레드에 카미가 답글로 (Recommended)"),
    ).toEqual({
      title: "Slack 실패 스레드에 남기기",
      desc: "원인 요약(11-19부터 같은 모델 실패, #1188 무관)을 #deploy-common 스레드에 카미가 답글로",
      recommended: true,
    });
  });
  it("leaves a badge in the middle alone", () => {
    expect(parseChoice("(Recommended) first")).toEqual({ title: "(Recommended) first", desc: "", recommended: false });
  });
  it("keeps a lone badge as the text instead of an empty row", () => {
    expect(parseChoice("(권장)")).toEqual({ title: "(권장)", desc: "", recommended: false });
  });
});

const key = (k: string, over: Record<string, unknown> = {}) => ({ key: k, target: { tagName: "BUTTON" }, ...over });

describe("choiceIndexForKey", () => {
  it("maps 1..n to 0-based rows, Other included", () => {
    expect(choiceIndexForKey(key("1"), 3)).toBe(0);
    expect(choiceIndexForKey(key("3"), 3)).toBe(2);
  });
  it("ignores digits past the last row, 0, and non-digits", () => {
    expect(choiceIndexForKey(key("4"), 3)).toBe(-1);
    expect(choiceIndexForKey(key("0"), 3)).toBe(-1);
    expect(choiceIndexForKey(key("a"), 3)).toBe(-1);
    expect(choiceIndexForKey(key("10"), 12)).toBe(-1);
  });
  it("ignores keys with a modifier", () => {
    for (const m of ["metaKey", "ctrlKey", "altKey", "shiftKey"]) expect(choiceIndexForKey(key("1", { [m]: true }), 3)).toBe(-1);
  });
  it("ignores auto-repeat, which would toggle a multi-select back and forth", () => {
    expect(choiceIndexForKey(key("1", { repeat: true }), 3)).toBe(-1);
  });
  it("does not fire while typing in a field", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) expect(choiceIndexForKey(key("1", { target: { tagName } }), 3)).toBe(-1);
    expect(choiceIndexForKey(key("1", { target: { tagName: "DIV", isContentEditable: true } }), 3)).toBe(-1);
  });
  it("does not fire while an input method composes", () => {
    expect(choiceIndexForKey(key("1", { nativeEvent: { isComposing: true } }), 3)).toBe(-1);
    expect(choiceIndexForKey(key("1", { isComposing: true }), 3)).toBe(-1);
    expect(choiceIndexForKey(key("1", { keyCode: 229 }), 3)).toBe(-1);
  });
  it("fires from the card itself", () => {
    expect(choiceIndexForKey(key("2", { target: { tagName: "DIV" } }), 3)).toBe(1);
  });
});

describe("answerOf", () => {
  it("shares one canonical implementation between answers.ts and choices.ts", () => {
    expect(answerOf).toBe(canonicalAnswerOf);
  });

  it("preserves both the selected option and typed Other note on single-select questions", () => {
    expect(answerOf({ chosen: ["Users"], other: "" }, false)).toBe("Users");
    expect(answerOf({ chosen: [], other: "  custom note  " }, false)).toBe("custom note");
    expect(answerOf({ chosen: ["Users"], other: "  include migration guide  " }, false)).toBe("Users\ninclude migration guide");
    expect(answerOf({ chosen: ["Users"], other: "   " }, false)).toBe("Users");
    expect(answerOf({ chosen: [], other: "   " }, false)).toBeNull();
  });

  it("formats multi-select choices plus Other note as a JSON array, or null when empty", () => {
    expect(answerOf({ chosen: ["Fixes", "Thanks"], other: "  Docs " }, true)).toBe('["Fixes","Thanks","Docs"]');
    expect(answerOf({ chosen: ["Fixes"], other: "" }, true)).toBe('["Fixes"]');
    expect(answerOf({ chosen: [], other: " " }, true)).toBeNull();
  });
});

describe("RAM-only question draft store", () => {
  it("isolates drafts by collision-free (bot, requestId, askGen) keys, deep-clones picks, skips whitespace-only drafts, and enforces bounded LRU eviction", () => {
    expect(questionDraftKey("fold:buddy:t1", "q1", 2)).toBe(JSON.stringify(["fold:buddy:t1", "q1", 2]));
    expect(questionDraftKey("buddy", "q1", 0)).not.toBe(questionDraftKey("buddy", "q1", undefined));
    expect(questionDraftKey("a:b", "c", 1)).not.toBe(questionDraftKey("a", "b:c", 1));

    // Distinct keys with colons in bot/requestId never collide.
    expect(saveQuestionDraft("a:b", "c", 1, { text: "first" })).toBe(true);
    expect(saveQuestionDraft("a", "b:c", 1, { text: "second" })).toBe(true);
    expect(readQuestionDraft("a:b", "c", 1)).toEqual({ text: "first" });
    expect(readQuestionDraft("a", "b:c", 1)).toEqual({ text: "second" });

    // Whitespace-only text/other drafts are treated as empty and never stored.
    expect(saveQuestionDraft("buddy", "ws-1", 1, { text: "   \t  " })).toBe(false);
    expect(readQuestionDraft("buddy", "ws-1", 1)).toBeNull();
    expect(saveQuestionDraft("buddy", "ws-2", 1, { pick: { chosen: [], other: "   " } })).toBe(false);
    expect(readQuestionDraft("buddy", "ws-2", 1)).toBeNull();

    // Mutating returned draft does not corrupt stored state.
    expect(saveQuestionDraft("buddy", "iv1", 1, { picks: { q1: { chosen: ["Users"], other: "extra" } } })).toBe(true);
    const copy = readQuestionDraft("buddy", "iv1", 1)!;
    copy.picks!.q1.chosen.push("Mutated");
    expect(readQuestionDraft("buddy", "iv1", 1)!.picks!.q1.chosen).toEqual(["Users"]);

    // Saving empty or whitespace-only draft deletes entry and returns false.
    expect(saveQuestionDraft("buddy", "iv1", 1, { picks: { q1: { chosen: [], other: "   " } } })).toBe(false);
    expect(readQuestionDraft("buddy", "iv1", 1)).toBeNull();

    // Bounded LRU: reading an older entry refreshes it so the least-recently-used entry is evicted.
    clearAllQuestionDrafts();
    for (let i = 0; i < MAX_QUESTION_DRAFTS; i += 1) {
      saveQuestionDraft("buddy", `r-${i}`, 1, { text: `v-${i}` });
    }
    expect(readQuestionDraft("buddy", "r-0", 1)).toEqual({ text: "v-0" });
    saveQuestionDraft("buddy", "r-overflow", 1, { text: "new" });
    expect(readQuestionDraft("buddy", "r-0", 1)).toEqual({ text: "v-0" });
    expect(readQuestionDraft("buddy", "r-1", 1)).toBeNull();
  });

  it("clears drafts by key, by bot (without prefix collision), and via targeted store lifecycle pruning", () => {
    saveQuestionDraft("a", "q1", 1, { text: "bot-a" }, { chat: true, item: true });
    saveQuestionDraft("a:b", "q1", 1, { text: "bot-ab" }, { chat: true, item: true });
    expect(questionDraftBots().sort()).toEqual(["a", "a:b"]);
    clearQuestionDraftsForBot("a");
    expect(readQuestionDraft("a", "q1", 1)).toBeNull();
    expect(readQuestionDraft("a:b", "q1", 1)).toEqual({ text: "bot-ab" });

    clearQuestionDraft("a:b", "q1", 1);
    expect(readQuestionDraft("a:b", "q1", 1)).toBeNull();

    saveQuestionDraft("buddy", "open-1", 1, { text: "keep" }, { chat: true, item: true });
    saveQuestionDraft("buddy", "closed-1", 1, { text: "drop-closed" }, { chat: true, item: true });
    saveQuestionDraft("buddy", "gone-item", 1, { text: "drop-missing" }, { chat: true, item: true });
    saveQuestionDraft("gone-bot", "q1", 1, { text: "drop-chat" }, { chat: true, item: true });
    saveQuestionDraft("isolated", "q1", 1, { text: "keep-isolated" }, { chat: false, item: false });

    // `onlyBots` skips untouched chats without scanning them.
    const seenBots = new Set<string>();
    pruneQuestionDrafts(
      (bot, req) => {
        seenBots.add(bot);
        if (bot === "gone-bot" || bot === "isolated") return "missing_chat";
        if (req === "open-1") return "open";
        if (req === "closed-1") return "closed";
        return "missing_item";
      },
      new Set(["buddy"]),
    );
    expect([...seenBots]).toEqual(["buddy"]);
    expect(readQuestionDraft("buddy", "open-1", 1)).toEqual({ text: "keep" });
    expect(readQuestionDraft("buddy", "closed-1", 1)).toBeNull();
    expect(readQuestionDraft("buddy", "gone-item", 1)).toBeNull();
    expect(readQuestionDraft("gone-bot", "q1", 1)).toEqual({ text: "drop-chat" });

    pruneQuestionDrafts((bot) => (bot === "gone-bot" || bot === "isolated" ? "missing_chat" : "open"));
    expect(readQuestionDraft("gone-bot", "q1", 1)).toBeNull();
    expect(readQuestionDraft("isolated", "q1", 1)).toEqual({ text: "keep-isolated" });
  });
});
